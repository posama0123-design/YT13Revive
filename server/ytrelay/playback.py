"""動画の情報とストリーム。URLの取り出しはyt-dlp、配信はHLSの無変換中継。

YouTubeのHLSは MPEG-TS(H.264) + AAC なので、iOS 9のAVPlayerがそのまま再生できる。
セグメントのURLは長く期限もあるため、アプリには /seg/動画ID/形式/番号 という短いURLだけを見せる。
"""
import base64
import logging
import re
import shutil
import struct
import threading
import time
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin, urlsplit

import yt_dlp

from . import net

TTL = 4 * 3600
log = logging.getLogger("ytrelay")


class Unplayable(Exception):
    pass


def _quality(f):
    """縦長動画でも「360p」などと比べられるよう、短い辺を使う。"""
    sides = [s for s in (f.get("width"), f.get("height")) if s]
    return min(sides) if sides else 0


def is_media_host(url):
    parts = urlsplit(url)
    return parts.scheme == "https" and (parts.hostname or "").endswith(".googlevideo.com")


def itag(fid):
    """吹き替えのある動画では形式名が "140-1" のようになる。"""
    return int(fid.split("-")[0])


def mp4_ranges(head):
    """分割MP4の先頭から、初期化部分と索引(sidx)の位置を求める。"""
    pos, init_end = 0, None
    while pos + 8 <= len(head):
        size, kind = struct.unpack(">I4s", head[pos:pos + 8])
        if kind == b"moov":
            init_end = pos + size - 1
        elif kind == b"sidx" and init_end is not None:
            return (0, init_end), (pos, pos + size - 1)
        if size < 8:
            break
        pos += size
    raise ValueError("分割MP4の索引が見つかりません")


class Playback:
    def __init__(self, cfg):
        self.cfg = cfg
        self._videos, self._segments, self._locks = {}, {}, {}
        self._guard = threading.Lock()
        self._pool = ThreadPoolExecutor(8)

    def _lock_for(self, key):
        with self._guard:
            if len(self._locks) > 500:
                self._locks = {k: v for k, v in self._locks.items() if v.locked()}
            return self._locks.setdefault(key, threading.Lock())

    # ------------------------------------------------------------ 情報の取得

    def info(self, vid, refresh_older_than=None):
        """refresh_older_than: この時刻以前に取得した情報なら取り直す（URLの期限切れ対策）。"""
        with self._lock_for(vid):
            hit = self._videos.get(vid)
            if hit and time.time() - hit[0] < TTL and \
                    (refresh_older_than is None or hit[0] > refresh_older_than):
                return hit[1]
            data = self._extract(vid)
            with self._guard:
                self._videos[vid] = (time.time(), data)
                self._segments = {k: v for k, v in self._segments.items() if k[0] != vid}
                while len(self._videos) > 40:
                    old = next(iter(self._videos))
                    del self._videos[old]
                    self._segments = {k: v for k, v in self._segments.items() if k[0] != old}
            return data

    def _extract(self, vid):
        opts = {"quiet": True, "no_warnings": True, "skip_download": True, "noplaylist": True,
                "socket_timeout": 15, "source_address": "0.0.0.0", "cachedir": False,
                "extractor_args": {"youtube": {"lang": [self.cfg["hl"]]}},
                "logger": logging.getLogger("yt_dlp")}
        if shutil.which("node"):
            opts["js_runtimes"] = {"node": {}}
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info("https://www.youtube.com/watch?v=" + vid, download=False)
        except yt_dlp.utils.DownloadError as e:
            text = str(e.msg if hasattr(e, "msg") else e)
            raise Unplayable(text.split(": ", 2)[-1].splitlines()[0][:200]) from e

    # ------------------------------------------------------------ 形式の選択

    def video_formats(self, info):
        """4sで再生できるH.264のHLS。開始画質を先頭に、残りは画質の低い順。"""
        best = {}
        for f in info.get("formats") or []:
            q = _quality(f)
            if not str(f.get("protocol", "")).startswith("m3u8") or not self._fits(f):
                continue
            if q not in best or (f.get("tbr") or 0) > (best[q].get("tbr") or 0):
                best[q] = f
        order = sorted(best)
        if order:
            start = max([q for q in order if q <= self.cfg["start_height"]], default=order[0])
            order.remove(start)
            order.insert(0, start)
        return [best[q] for q in order]

    def menu_formats(self, info):
        """アプリの画質の一覧に出すH.264のHLS。低い順。

        _fitsと違い、4sには重いものも含める。選ぶかどうかは見る人が決める。
        """
        best = {}
        for f in info.get("formats") or []:
            q = _quality(f)
            if str(f.get("protocol", "")).startswith("m3u8") and str(f.get("vcodec")).startswith("avc1") \
                    and 0 < q <= self.cfg["menu_height"] \
                    and (q not in best or (f.get("tbr") or 0) > (best[q].get("tbr") or 0)):
                best[q] = f
        return [best[q] for q in sorted(best)]

    def _fits(self, f):
        q = _quality(f)
        if not str(f.get("vcodec")).startswith("avc1") or not 0 < q <= self.cfg["max_height"]:
            return False
        return (f.get("fps") or 0) <= 31 or q <= 480   # A5は720p60を処理しきれない

    def split_formats(self, vid):
        """映像だけ・音声だけのMP4。2018年当時のYouTubeがアプリに渡していた形。"""
        info = self.info(vid)
        if "_split" in info:
            return info["_split"]
        files = [f for f in info.get("formats") or []
                 if str(f.get("container")).endswith("_dash") and f.get("filesize")
                 and "drc" not in f["format_id"]]
        videos = {}
        for f in files:
            if self._fits(f) and f.get("acodec") == "none":
                videos.setdefault(_quality(f), f)
        audio = max((f for f in files if f.get("vcodec") == "none" and itag(f["format_id"]) == 140),
                    default=None, key=lambda f: f.get("language_preference") or -1)
        out = []
        if videos and audio:
            chosen = [videos[q] for q in sorted(videos)] + [audio]
            heads = [self._pool.submit(self._head, vid, f["format_id"]) for f in chosen]
            for f, head in zip(chosen, heads):
                try:
                    init, index = mp4_ranges(head.result())
                except (ValueError, OSError) as e:
                    log.warning("%s の形式 %s は使えません: %s", vid, f["format_id"], e)
                    continue
                stamp = re.search(r"[?&]lmt=(\d+)", f["url"])
                out.append(dict(f, init=init, index=index, modified=int(stamp.group(1)) if stamp else None))
            if not out or out[-1]["format_id"] != audio["format_id"] or len(out) < 2:
                out = []   # 映像と音声が揃わなければ使えない
        info["_split"] = out
        return out

    def _head(self, vid, fid):
        with self.file(vid, fid, "bytes=0-2047") as r:
            return r.read()

    def audio_format(self, info):
        """音声だけのHLS。吹き替えがある動画では元の言語を選ぶ。"""
        found = [f for f in info.get("formats") or []
                 if str(f.get("protocol", "")).startswith("m3u8") and f.get("vcodec") == "none"]
        return max(found, default=None, key=lambda f: (
            f.get("language_preference") or -1, f["format_id"].startswith("234"),
            "drc" not in f["format_id"]))

    def mp4_format(self, info):
        return next((f for f in info.get("formats") or [] if f["format_id"] == "18"), None)

    # ------------------------------------------------------------ HLS

    def master(self, vid, only=None):
        """only: 画質の一覧から選ばれた形式。その1つだけを載せ、ほかの画質に切り替わらないようにする。"""
        info = self.info(vid)
        videos = [f for f in self.menu_formats(info) if f["format_id"] == only] if only \
            else self.video_formats(info)
        if not videos:
            raise Unplayable("この動画には再生できるHLSがありません")
        lines, audio = ["#EXTM3U"], None
        if videos[0].get("acodec") in (None, "none"):
            audio = self.audio_format(info)
            if audio:
                lines.append('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="default",DEFAULT=YES,'
                             'AUTOSELECT=YES,URI="%s.m3u8"' % audio["format_id"])
        for f in videos:
            attrs = "BANDWIDTH=%d" % (int((f.get("tbr") or 500) * 1000) + (140000 if audio else 0))
            if not only:   # 書くと、4sは「対応していない」と判断して試しもしないことがある
                attrs += ',CODECS="%s,mp4a.40.2"' % f["vcodec"]
            if f.get("width") and f.get("height"):
                attrs += ",RESOLUTION=%dx%d" % (f["width"], f["height"])
            if audio:
                attrs += ',AUDIO="audio"'
            lines += ["#EXT-X-STREAM-INF:" + attrs, "%s.m3u8" % f["format_id"]]
        return "\n".join(lines) + "\n"

    def _format_url(self, vid, fid, refresh_older_than=None):
        for f in self.info(vid, refresh_older_than).get("formats") or []:
            if f["format_id"] == fid:
                return f["url"]
        raise Unplayable("形式 %s がありません" % fid)

    def _playlist(self, vid, fid):
        """YouTubeの再生リストを (行, セグメントURL一覧) で返す。"""
        asked = time.time()
        url = self._format_url(vid, fid)
        try:
            text = net.fetch(url).decode("utf-8")
        except urllib.error.HTTPError as e:
            if e.code not in (403, 404, 410):
                raise
            url = self._format_url(vid, fid, asked)
            text = net.fetch(url).decode("utf-8")
        lines = text.splitlines()
        return lines, [urljoin(url, x) for x in lines if x and not x.startswith("#")]

    def media(self, vid, fid):
        live = bool(self.info(vid).get("is_live"))
        lines, urls = self._playlist(vid, fid)
        ext = "aac" if fid.startswith(("233", "234")) else "ts"
        if not live:
            with self._guard:
                self._segments[vid, fid] = (time.time(), urls)
        out, n = [], 0
        for line in lines:
            if line and not line.startswith("#"):
                if live:   # ライブは番号が流れていくので、URLそのものを符号化して渡す
                    code = base64.urlsafe_b64encode(urls[n].encode()).decode().rstrip("=")
                    line = "/live/%s.%s" % (code, ext)
                else:
                    line = "/seg/%s/%s/%d.%s" % (vid, fid, n, ext)
                n += 1
            out.append(line)
        return "\n".join(out) + "\n"

    def segment(self, vid, fid, n):
        """n番目のセグメントを開く。期限切れなら1回だけ取り直す。"""
        for attempt in (0, 1):
            hit = self._segments.get((vid, fid))
            if not hit:
                self.media(vid, fid)
                hit = self._segments[vid, fid]
            loaded, urls = hit
            if n >= len(urls):
                raise Unplayable("セグメント番号が範囲外です")
            try:
                return net.open_url(urls[n])
            except urllib.error.HTTPError as e:
                if attempt or e.code not in (403, 404, 410):
                    raise
                self.info(vid, refresh_older_than=loaded)

    def live_segment(self, code):
        url = base64.urlsafe_b64decode(code + "=" * (-len(code) % 4)).decode()
        if not is_media_host(url):
            raise Unplayable("許可されていない宛先です")
        return net.open_url(url)

    def file(self, vid, fid, byte_range):
        """MP4ファイル。このURLは発行から数秒間は403になるので、少し待って試し直す。"""
        headers = {"Range": byte_range} if byte_range else {}
        started = time.time()
        for wait in (0.5, 1, 1.5, 3, None):
            # 最後の1回は、期限切れとみなしてURLを取り直す
            url = self._format_url(vid, fid, started if wait is None else None)
            try:
                return net.open_url(url, headers=headers)
            except urllib.error.HTTPError as e:
                if wait is None or e.code not in (403, 404, 410):
                    raise
                time.sleep(wait)
    # ------------------------------------------------------------ 字幕

    def captions(self, info):
        """手動の字幕すべてと、元の言語の自動字幕。"""
        out = []
        for lang, tracks in (info.get("subtitles") or {}).items():
            if lang != "live_chat":
                out.append((lang, "", tracks))
        auto = info.get("automatic_captions") or {}
        for lang in sorted(auto):
            if lang.endswith("-orig"):
                out.append((lang[:-5], "asr", auto[lang]))
        return out

    def caption_text(self, vid, lang, kind, ext):
        for l, k, tracks in self.captions(self.info(vid)):
            if l == lang and k == kind:
                for t in tracks:
                    if t.get("ext") == ext:
                        return net.fetch(t["url"])
        raise Unplayable("字幕がありません")
