"""HTTPサーバー本体。

TweakはアプリのHTTPS通信を http://PC:8013/relay/元のホスト/元のパス に転送してくる。
/youtubei/v1/* はここで応答を作り、画像などは元のサーバーから取ってきて渡す。
"""
import base64
import gzip
import ipaddress
import json
import logging
import mimetypes
import os
import re
import shutil
import socket
import threading
import time
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlencode, urljoin, urlsplit

from . import net, pb, render, screen
from .config import PROJECT_DIR, SERVER_DIR
from .home import HomeFeed, Taste
from .innertube import CHANNEL_ID, VIDEO_ID, Innertube, MixedFeed
from .playback import Playback, Unplayable, _quality, itag

log = logging.getLogger("ytrelay")
PROTOBUF = "application/x-protobuf"
HLS = "application/vnd.apple.mpegurl"
DISCOVERY_ASK, DISCOVERY_ANSWER, REMOTE_LOG = b"YT13REVIVE?", b"YT13REVIVE!", b"YT13LOG "
IMAGE_HOSTS = (".ytimg.com", ".ggpht.com", ".googleusercontent.com")
MAX_BODY = 4 * 1024 * 1024
# 分離形式のURLに使う架空のホスト。アプリ内の通信なのでTweakがここへ転送し、ATSの影響を受けない
FILE_HOST = "r1---yt13revive.googlevideo.com"
VARIANTS = ("all", "split", "mp4", "hls")
QUALITY = {144: "tiny", 240: "small", 360: "medium", 480: "large", 720: "hd720", 1080: "hd1080"}
# アプリの画質の一覧に出すときの番号。昔のYouTubeが、映像と音声が一緒のファイルに使っていたもの
MENU_ITAG = {144: 17, 240: 36, 360: 18, 480: 59, 720: 22, 1080: 37}
FEED_NAMES = {"FEwhat_to_watch": "home", "FEtrending": "trending"}


class Service:
    """アプリの要求1種類につきメソッド1つ。protobufのbytesを受け取り、bytesを返す。"""

    def __init__(self, cfg, history=None):
        """history: 見た動画の記録を残すファイル。無ければメモリの中だけに置く。"""
        self.cfg = cfg
        self.yt = Innertube(cfg)
        self.play = Playback(cfg)
        self.screen = screen.Screen()
        self.feeds = {"home": HomeFeed(self.yt, cfg["home_queries"], Taste(history)),
                      "trending": MixedFeed(self.yt, cfg["trending_queries"])}
        self.choice, self.offered, self.choice_lock = 0, None, threading.Lock()

    def variant(self, vid):
        """今回アプリに渡す形式の組み合わせ。

        前回の答えを受け取ったのに映像を取りに来ないまま同じ動画を開き直したら、
        アプリがその組み合わせを使えなかったとみなして次を試す。
        """
        if self.cfg["playback"] != "auto":
            return self.cfg["playback"]
        with self.choice_lock:
            now = time.time()
            if self.offered and self.offered[0] == vid and now - self.offered[1] > 3:
                self.choice = (self.choice + 1) % len(VARIANTS)
                log.info("映像を取りに来なかったため、渡し方を %s に変えます", VARIANTS[self.choice])
            if not self.offered or self.offered[0] != vid or now - self.offered[1] > 3:
                self.offered = (vid, now)
            return VARIANTS[self.choice]

    def media_requested(self, kind):
        with self.choice_lock:
            if self.offered:
                log.info("アプリが映像を取りに来ました: %s（渡し方 %s）", kind, self.cfg["playback"]
                         if self.cfg["playback"] != "auto" else VARIANTS[self.choice])
            self.offered = None

    # 続きを読むトークンは「種類|引数|YouTubeのトークン」。サーバー側に状態を持たない。
    @staticmethod
    def token(kind, arg, value):
        return "%s|%s|%s" % (kind, arg, value) if value else ""

    def browse(self, req):
        token = pb.text(req, 7)
        if token:
            return self.browse_more(token)
        bid, v = pb.text(req, 2), self.yt.visitor
        if bid in FEED_NAMES or not bid:
            name = FEED_NAMES.get(bid, "home")
            title = "急上昇" if name == "trending" else "ホーム"
            return render.browse(self.yt.visitor, [render.tab(
                title, bid or "FEwhat_to_watch", self.feed_page(name), True, bid)])
        if bid == "FEsubscriptions":
            return self.subscriptions()
        if bid.startswith("VL"):
            return self.playlist(bid[2:])
        if bid.startswith(("UC", "@")):
            return self.channel(self.yt.resolve_channel(bid))
        text = "この画面はログインが必要なため、中継サーバーでは使えません"
        return render.browse(v, [render.tab("", bid, render.section_list(
            [render.section(render.message(text))]), True, bid)])

    def feed_page(self, name, key=""):
        items, more = self.feeds[name].get(key)
        return render.section_list(render.sections_of(items, self.cfg["feed_card"]),
                                   self.token("feed", name, more))

    def browse_more(self, token):
        kind, arg, value = (token.split("|", 2) + ["", ""])[:3]
        if kind == "feed" and arg in self.feeds and re.match(r"^\d{1,9}(\.\d{1,9})?$", value):
            content = self.feed_page(arg, value)
        elif kind == "uploads":
            _, items, more = self.yt.playlist("", value)
            content = render.section_list(render.sections_of(items, "compact"),
                                          self.token("uploads", arg, more))
        elif kind == "list":
            pid, start = arg.rsplit(":", 1)
            _, items, more = self.yt.playlist("", value)
            content = self.playlist_page(pid, items, int(start), more)
        else:
            content = b""
        return render.browse_more(self.yt.visitor, content)

    def subscriptions(self):
        jobs = []
        for name in self.cfg["subscriptions"]:
            jobs.append(self.yt.pool.submit(self._latest, name))
        pages = []
        for name, job in zip(self.cfg["subscriptions"], jobs):
            try:
                pages.append(job.result())
            except Exception as e:
                log.warning("登録チャンネル %s を読めません: %s", name, e)
        items = [p[i] for i in range(8) for p in pages if i < len(p)]
        sections = render.sections_of(items, self.cfg["feed_card"]) or [render.section(
            render.message("PCの server/config.json の subscriptions にチャンネルを書くと、ここに新着が出ます"))]
        return render.browse(self.yt.visitor, [render.tab(
            "登録チャンネル", "FEsubscriptions", render.section_list(sections), True, "FEsubscriptions")])

    def _latest(self, name):
        cid = self.yt.resolve_channel(name)
        if not cid:
            raise ValueError("チャンネルが見つかりません")
        return self.yt.playlist("UU" + cid[2:])[1]

    def playlist_page(self, pid, videos, start, token):
        sections = [(54681060, render.playlist_videos(pid, videos, start))]
        nxt = start + len(videos)
        return render.section_list(sections, self.token("list", "%s:%d" % (pid, nxt), token))

    def playlist(self, pid):
        info, videos, token = self.yt.playlist(pid)
        return render.browse(self.yt.visitor, [render.tab(
            info["title"], "VL" + pid, self.playlist_page(pid, videos, 0, token), True)],
            render.playlist_header(info))

    def channel(self, cid):
        if not cid:
            return render.browse(self.yt.visitor, [render.tab("", "", render.section_list(
                [render.section(render.message("チャンネルが見つかりません"))]), True)])
        info, videos, token, lists = self.yt.channel(cid)
        empty = [render.section(render.message("何もありません"))]
        tabs = [render.tab("動画", cid, render.section_list(
                    render.sections_of(videos, "compact") or empty,
                    self.token("uploads", cid, token)), True, "videos"),
                render.tab("再生リスト", cid, render.section_list(
                    render.sections_of(lists, "compact") or empty), False, "playlists")]
        return render.browse(self.yt.visitor, tabs, render.channel_header(info))

    def search(self, req):
        token = pb.text(req, 8)
        if token:
            kind, _, value = (token.split("|", 2) + ["", ""])[:3]
            items, more = self.yt.search("", token=value) if kind == "search" else ([], "")
            return render.search_more(self.yt.visitor, items, self.token("search", "", more))
        params = pb.get(req, 11)
        encoded = base64.b64encode(params).decode() if isinstance(params, bytes) and params else ""
        items, more = self.yt.search(pb.text(req, 2), encoded)
        return render.search(self.yt.visitor, items, self.token("search", "", more))

    def next(self, req):
        token = pb.text(req, 8)
        if token:
            kind, _, value = (token.split("|", 2) + ["", ""])[:3]
            comments, more = self.yt.comments(value) if kind == "comments" else ([], "")
            return render.comments_more(self.yt.visitor, comments,
                                        self.token("comments", "", more))
        vid, pid = pb.text(req, 2), pb.text(req, 4)
        index = pb.get(req, 7, default=0)
        if not VIDEO_ID.match(vid):
            if not pid:
                return b""
            _, videos, _ = self.yt.playlist(pid)   # 「すべて再生」は動画IDなしで来る
            if not videos:
                return b""
            index = min(index if isinstance(index, int) else 0, len(videos) - 1)
            vid = videos[index]["id"]
        info, related, queue = self.yt.watch(vid, pid, index if isinstance(index, int) else 0)
        self.feeds["home"].saw(info)
        shown = info["comments_token"] if self.cfg["comments"] else ""
        return render.watch(self.yt.visitor, info, related, queue,
                            self.token("comments", "", shown))

    def player(self, req, base):
        vid = pb.text(req, 2)
        if not VIDEO_ID.match(vid):
            return render.player_error(self.yt.visitor, "動画IDがありません")
        try:
            info = self.play.info(vid)
        except Unplayable as e:
            log.warning("再生不可 %s: %s", vid, e)
            return render.player_error(self.yt.visitor, str(e))
        live = bool(info.get("is_live"))
        has_hls, small = bool(self.play.video_formats(info)), self.play.mp4_format(info)
        mode = "hls" if live else self.variant(vid)
        if mode == "hls" and not has_hls:
            mode = "all"
        split = [self.split_entry(vid, f) for f in self.play.split_formats(vid)] \
            if mode in ("all", "split") else []
        mp4 = None
        if small and mode != "hls":
            mp4 = {"url": "%s/play/%s/18.mp4" % (base, vid), "width": small.get("width") or 640,
                   "height": small.get("height") or 360,
                   "bitrate": int((small.get("tbr") or 500) * 1000)}
        # 360pを先頭にする。渡し方を変えて試している間は、余計なものを混ぜない
        menu = [{"itag": 18, "mime": 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', "fps": None,
                 "quality": "medium", "label": "360p", **mp4}] if mp4 else []
        if mode == "all" and not live:
            menu += [self.menu_entry(vid, f, base) for f in self.play.menu_formats(info)
                     if not (mp4 and _quality(f) == 360)]
        hls = ""
        if has_hls and (mode in ("all", "hls") or not (mp4 or split)):
            hls = "%s/hls/%s/master.m3u8" % (base, vid)
        log.info("%s に渡す形式: %s 分離%d MP4%d HLS%d", vid, mode, len(split), bool(mp4), bool(hls))
        if len(menu) > 1:
            log.info("画質の一覧: %s", " ".join(m["label"] for m in menu))
        if not hls and not menu and not split:
            return render.player_error(self.yt.visitor, "この動画には4sで再生できる形式がありません")
        captions = []
        for lang, kind, tracks in self.play.captions(info) if self.cfg["captions"] else ():
            name = next((t.get("name") for t in tracks if t.get("name")), lang)
            query = urlencode({"v": vid, "lang": lang, "kind": kind})
            captions.append({"url": "https://www.youtube.com/api/timedtext?" + query, "lang": lang,
                             "name": name, "vss": ("a." if kind else ".") + lang})
        return render.player(self.yt.visitor, {
            "id": vid, "title": info.get("title") or "", "seconds": int(info.get("duration") or 0),
            "channel": info.get("channel") or info.get("uploader") or "",
            "channel_id": info.get("channel_id") or "",
            "description": info.get("description") or "", "views": info.get("view_count") or 0,
            "live": live, "hls": hls, "menu": menu, "split": split,
            "captions": captions,
            "thumbs": [("https://i.ytimg.com/vi/%s/hqdefault.jpg" % vid, 480, 360)]})

    @staticmethod
    def menu_entry(vid, f, base):
        """画質の一覧の1行。中身は、その画質だけを載せたHLS。"""
        height, fps = _quality(f), int(round(f.get("fps") or 30))
        near = next((h for h in sorted(QUALITY, reverse=True) if height >= h), 144)
        return {"itag": MENU_ITAG[near], "url": "%s/hls/%s/only-%s.m3u8" % (base, vid, f["format_id"]),
                "mime": 'video/mp4; codecs="%s, mp4a.40.2"' % f["vcodec"],
                "width": f["width"], "height": f["height"], "bitrate": int((f.get("tbr") or 500) * 1000),
                "fps": fps, "quality": QUALITY[near], "label": "%dp%s" % (height, fps if fps > 31 else "")}

    @staticmethod
    def split_entry(vid, f):
        number, video = itag(f["format_id"]), f.get("vcodec") != "none"
        height = min(f["width"], f["height"]) if video else None
        return {
            "itag": number, "size": f["filesize"], "init": f["init"], "index": f["index"],
            "modified": f["modified"], "bitrate": int((f.get("tbr") or 128) * 1000),
            "url": "https://%s/videoplayback/%s/%s?itag=%d&source=youtube" % (
                FILE_HOST, vid, f["format_id"], number),
            "mime": '%s; codecs="%s"' % (("video/mp4", f["vcodec"]) if video else ("audio/mp4", f["acodec"])),
            "width": f["width"] if video else None, "height": f["height"] if video else None,
            "fps": int(round(f.get("fps") or 30)) if video else None,
            "label": "%dp" % height if video else None,
            "quality": next((QUALITY[h] for h in sorted(QUALITY, reverse=True) if height >= h), "tiny")
            if video else "tiny"}

    def guide(self, req):
        return render.guide(self.yt.visitor)

    def resolve_url(self, req):
        url = pb.text(req, 2)
        parts, q = urlsplit(url), parse_qs(urlsplit(url).query)
        path = unquote(parts.path)
        m = re.search(r"(?:youtu\.be/|/shorts/|/embed/|/v/|/live/)([A-Za-z0-9_-]{11})", url)
        vid = q.get("v", [m.group(1) if m else ""])[0]
        v = self.yt.visitor
        if VIDEO_ID.match(vid):
            return render.resolve(v, vid=vid)
        if q.get("list"):
            return render.resolve(v, browse_id="VL" + q["list"][0])
        if q.get("search_query"):
            return render.resolve(v, query=q["search_query"][0])
        m = re.match(r"^/(?:channel/(UC[\w-]{22})|(?:user|c)/([^/]+)|(@[^/]+))", path)
        if m:
            cid = self.yt.resolve_channel(m.group(1) or m.group(2) or m.group(3))
            if CHANNEL_ID.match(cid):
                return render.resolve(v, browse_id=cid)
        return render.resolve(v, browse_id="FEwhat_to_watch")

    def answer(self, name, body, base):
        """/youtubei/v1/ 以下。知らない要求には空の成功応答を返す。"""
        try:
            req = pb.dec(body)
        except ValueError:
            log.warning("%s: protobufとして読めない要求 (%d bytes)", name, len(body))
            req = {}
        if name == "player":
            return self.player(req, base)
        handler = {"browse": self.browse, "search": self.search, "next": self.next,
                   "guide": self.guide, "navigation/resolve_url": self.resolve_url}.get(name)
        if handler:
            return handler(req)
        return pb.enc((1, render.context(self.yt.visitor)))


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "YT13Relay"
    timeout = 60
    service = None
    cfg = None

    def log_message(self, *args):
        pass

    # ------------------------------------------------------------ 送受信

    def send(self, body=b"", status=200, ctype=PROTOBUF, headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(status)
        if status != 204:
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD" and status != 204:
            self.wfile.write(body)

    def stream(self, resp, ctype=None, whole=False):
        """上流の応答をためずに流す。whole: 一部分の応答でも200として返す。"""
        with resp:
            size = resp.headers.get("Content-Length")
            self.send_response(200 if whole else resp.status)
            self.send_header("Content-Type", ctype or resp.headers.get("Content-Type")
                             or "application/octet-stream")
            for k in ("Content-Range", "Accept-Ranges", "Cache-Control"):
                if resp.headers.get(k) and not (whole and k == "Content-Range"):
                    self.send_header(k, resp.headers[k])
            if size:
                self.send_header("Content-Length", size)
            else:
                self.send_header("Connection", "close")
                self.close_connection = True
            self.end_headers()
            if self.command != "HEAD":
                shutil.copyfileobj(resp, self.wfile, 64 * 1024)

    def read_body(self):
        try:
            size = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            size = -1
        if not 0 <= size <= MAX_BODY:
            self.close_connection = True
            raise ValueError("要求の大きさが不正です")
        body = self.rfile.read(size)
        if self.headers.get("Content-Encoding", "").lower() == "gzip":
            body = gzip.decompress(body)
        return body

    # ------------------------------------------------------------ 振り分け

    def handle_request(self):
        started = time.time()
        # 同じLANの端末だけに応答する。インターネットに公開された踏み台にしないため。
        client = ipaddress.ip_address(self.client_address[0])
        if not (client.is_private or client.is_loopback or client.is_link_local):
            self.close_connection = True
            return self.send(b"", 403)
        try:
            body = self.read_body()
            self.route(body)
        except (BrokenPipeError, ConnectionError, socket.timeout):
            self.close_connection = True   # 再生の中断やシークでは普通に起きる
        except Unplayable as e:
            self.fail(404, e)
        except urllib.error.HTTPError as e:
            self.fail(e.code if e.code in (403, 404, 410) else 502, e)
        except Exception as e:
            log.exception("処理に失敗: %s", self.path[:200])
            self.fail(502, e)
        else:
            if not self.path.startswith("/screen/"):   # 1秒に何度も来るので記録しない
                log.info("%s %s %.2f秒", self.command, self.path[:110], time.time() - started)

    do_GET = do_POST = do_HEAD = handle_request

    def fail(self, status, error):
        log.warning("%d %s: %s", status, self.path[:150], error)
        try:
            self.send(str(error), status, "text/plain; charset=utf-8")
        except (OSError, ValueError):
            self.close_connection = True

    def route(self, body):
        parts = urlsplit(self.path)
        path = parts.path
        if path.startswith("/relay/"):
            host, _, rest = path[len("/relay/"):].partition("/")
            return self.relay(host.lower(), "/" + rest, parts.query, body)
        if path == "/screen" or path.startswith("/screen/"):
            return self.iphone_screen(path, parts.query, body)
        play = self.service.play
        m = re.match(r"^/hls/([\w-]{11})/([\w.-]+)\.m3u8$", path)
        if m:
            vid, name = m.groups()
            if name.startswith("only-"):
                chosen = next((f for f in play.menu_formats(play.info(vid)) if f["format_id"] == name[5:]), None)
                if chosen:
                    log.info("画質が選ばれました: %dp %dfps", _quality(chosen), round(chosen.get("fps") or 30))
            self.service.media_requested("HLS")
            text = play.master(vid) if name == "master" else play.master(vid, name[5:]) \
                if name.startswith("only-") else play.media(vid, name)
            return self.send(text, ctype=HLS, headers={"Cache-Control": "no-cache"})
        m = re.match(r"^/seg/([\w-]{11})/([\w.-]+)/(\d+)\.(ts|aac)$", path)
        if m:
            vid, fid, n, ext = m.groups()
            return self.stream(play.segment(vid, fid, int(n)),
                               "audio/aac" if ext == "aac" else "video/MP2T")
        m = re.match(r"^/live/([\w-]+)\.(ts|aac)$", path)
        if m:
            return self.stream(play.live_segment(m.group(1)),
                               "audio/aac" if m.group(2) == "aac" else "video/MP2T")
        m = re.match(r"^/play/([\w-]{11})/18\.mp4$", path)
        if m:
            self.service.media_requested("MP4")
            return self.stream(play.file(m.group(1), "18", self.headers.get("Range")), "video/mp4")
        if path == "/ping":
            return self.send(DISCOVERY_ANSWER, ctype="text/plain")
        if path == "/log":   # Tweakからの診断情報
            log.info("[iPhone] %s", body.decode("utf-8", "replace")[:4000].replace("\n", " / "))
            return self.send(status=204)
        if path == "/diag":   # Tweakが調べたアプリ内部の情報
            folder = os.path.join(SERVER_DIR, "dump")
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, "app_info.txt"), "wb") as f:
                f.write(body)
            log.info("[iPhone] アプリの内部情報を server/dump/app_info.txt に保存しました")
            return self.send(status=204)
        if path == "/repo":
            return self.send(status=301, headers={"Location": "/repo/"})
        if path.startswith("/repo/"):
            return self.repo(unquote(path[len("/repo/"):]))
        if path == "/":
            return self.send(self.status_page(), ctype="text/html; charset=utf-8")
        self.send(b"", 404, "text/plain")

    def iphone_screen(self, path, query, body):
        """PC Mirror 9。受け取るのはLANから、見せるのはこのPCの中だけ。"""
        shown = self.service.screen
        if self.command == "POST":
            if path == "/screen/frame":
                if shown.put(body):
                    log.info("iPhoneの画面を受け取っています。見るには http://127.0.0.1:%d/screen", self.cfg["port"])
            elif path == "/screen/stop":
                shown.stop()
                log.info("iPhoneの画面の表示が終わりました")
            return self.send(status=204)
        if not screen.is_local_viewer(self.client_address[0], self.headers):
            return self.send(b"", 403, "text/plain")
        private = {"Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin",
                   "X-Frame-Options": "DENY"}
        if path == "/screen":
            return self.send(screen.PAGE, ctype="text/html; charset=utf-8", headers=private)
        if path != "/screen/next":
            return self.send(b"", 404, "text/plain")
        asked = parse_qs(query).get("after", ["0"])[0]
        number, image, live = shown.after(int(asked) if asked.isdigit() else 0)
        private.update({"X-Number": str(number), "X-Live": "1" if live else "0"})
        self.send(image or b"", 200 if image else 204, "image/jpeg", private)

    def relay(self, host, path, query, body):
        if path.startswith("/youtubei/v1/"):
            name = path[len("/youtubei/v1/"):]
            answer = self.service.answer(name, body, "http://" + self.host())
            if self.cfg["dump"]:
                self.dump(name, body, answer)
            return self.send(answer)
        if host == FILE_HOST:
            return self.split_file(path, query)
        url = "https://%s%s%s" % (host, quote(path, safe="/%:=@,;+~!*'()"), "?" + query if query else "")
        if host.endswith(IMAGE_HOSTS):
            return self.stream(net.open_url(url))
        if host.endswith(".googlevideo.com"):
            rng = self.headers.get("Range")
            return self.stream(net.open_url(url, headers={"Range": rng} if rng else {}))
        if host.endswith("youtube.com") and path == "/api/timedtext":
            q = {k: v[0] for k, v in parse_qs(query).items()}
            srv3 = q.get("format") == "3" or q.get("fmt") == "srv3"
            text = self.service.play.caption_text(q.get("v", ""), q.get("lang", ""),
                                                  q.get("kind", ""), "srv3" if srv3 else "srv1")
            return self.send(text, ctype="text/xml; charset=utf-8")
        if path == "/complete/search" and host in ("suggestqueries.google.com", "clients1.google.com"):
            return self.stream(net.open_url(url))
        if host.endswith(".googleapis.com") and path.startswith("/deviceregistration/"):
            return self.register_device(url, body)
        self.send(status=204)   # 統計や広告の通信は、成功したことにして終わらせる

    def split_file(self, path, query):
        m = re.match(r"^/videoplayback/([\w-]{11})/(\d+(?:-\d+)?)$", path)
        if not m:
            return self.send(b"", 404, "text/plain")
        self.service.media_requested("分離形式 " + m.group(2))
        # 範囲はRangeヘッダーのほか、YouTube独自の ?range=0-99 でも指定される
        asked = parse_qs(query).get("range", [""])[0]
        by_query = bool(re.match(r"^\d+-\d*$", asked))
        wanted = "bytes=" + asked if by_query else self.headers.get("Range")
        self.stream(self.service.play.file(m.group(1), m.group(2), wanted),
                    "audio/mp4" if itag(m.group(2)) in (139, 140) else "video/mp4", by_query)

    def register_device(self, url, body):
        """端末登録はGoogleにそのまま取り次ぎ、断られたら仮の登録情報を返す。"""
        try:
            data = net.fetch(url, body or b"", {"Content-Type": self.headers.get(
                "Content-Type", "application/json")}, timeout=8)
            return self.send(data, ctype="application/json; charset=UTF-8")
        except (urllib.error.URLError, OSError) as e:
            log.info("端末登録は仮の値で応答します (%s)", e)
            key = base64.b64encode(os.urandom(20)).decode()
            return self.send(json.dumps({"id": os.urandom(8).hex(), "key": key}),
                             ctype="application/json; charset=UTF-8")

    # ------------------------------------------------------------ Cydiaリポジトリ

    def repo(self, name):
        """手元の repo/public を優先し、無ければGitHub Pagesから取ってくる。

        iOS 9は github.io の証明書(ISRG Root X1)を信頼しないため、Cydiaにはこの中継を登録する。
        """
        name = name or "index.html"
        root = os.path.realpath(os.path.join(PROJECT_DIR, "repo", "public"))
        path = os.path.realpath(os.path.join(root, name))
        if path.startswith(root + os.sep) and os.path.isfile(path):
            with open(path, "rb") as f:
                return self.send(f.read(), ctype=mimetypes.guess_type(path)[0]
                                 or "application/octet-stream")
        remote = self.cfg["repo_url"]
        if remote.startswith("https://") and ".." not in name:
            return self.stream(net.open_url(urljoin(remote.rstrip("/") + "/", quote(name))))
        self.send(b"", 404, "text/plain")

    # ------------------------------------------------------------ その他

    def host(self):
        host = self.headers.get("Host", "")
        if re.match(r"^[\w.-]+(:\d+)?$", host):
            return host
        return "%s:%d" % self.connection.getsockname()[:2]

    def dump(self, name, body, answer):
        folder = os.path.join(SERVER_DIR, "dump")
        os.makedirs(folder, exist_ok=True)
        stem = os.path.join(folder, "%s_%s" % (time.strftime("%H%M%S"), re.sub(r"\W", "_", name)))
        for ext, data in ((".req.bin", body), (".res.bin", answer)):
            with open(stem + ext, "wb") as f:
                f.write(data)

    def status_page(self):
        return ("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
                "<title>YT13 Revive</title><body style='font-family:sans-serif;margin:2em'>"
                "<h1>中継サーバーは動いています</h1><p>Tweakに入力するアドレス: <b>%s</b></p>"
                "<p>Cydiaに追加するソース: <b>http://%s/repo/</b></p>" % (self.host(), self.host()))


def on_datagram(data, port):
    """「サーバーはどこ?」には答えを返し、Discord用Tweakの記録は画面に出す。"""
    if data == DISCOVERY_ASK:
        return DISCOVERY_ANSWER + str(port).encode()
    if data.startswith(REMOTE_LOG):
        text = data[len(REMOTE_LOG):].decode("utf-8", "replace")
        log.info("%s", re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", text))
    return None


def discovery(port):
    """iPhoneからLANに届くUDPを受け取る。"""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("0.0.0.0", port))
    while True:
        try:
            data, addr = s.recvfrom(8192)
            if ipaddress.ip_address(addr[0]).is_private:
                answer = on_datagram(data, port)
                if answer:
                    s.sendto(answer, addr)
        except OSError:   # Windowsでは相手が受信をやめるとここに来る
            time.sleep(0.1)


def lan_address():
    """外に出るときに使われるアドレス。仮想アダプタのアドレスを案内しないため。"""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 53))   # UDPなので実際には何も送信されない
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"   # Windowsでは二重起動を検出できなくなるので使わない


def make_server(cfg, host="0.0.0.0", port=None, history=None):
    handler = type("BoundHandler", (Handler,), {"cfg": cfg, "service": Service(cfg, history)})
    return Server((host, cfg["port"] if port is None else port), handler)


def main(cfg):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("yt_dlp").setLevel(logging.CRITICAL)   # 失敗はこちらで記録する
    try:
        server = make_server(cfg, history=os.path.join(SERVER_DIR, "history.json") if cfg["learn"] else None)
        threading.Thread(target=discovery, args=(cfg["port"],), daemon=True).start()
    except OSError as e:
        raise SystemExit("ポート %d を使えません。すでに起動していませんか? (%s)" % (cfg["port"], e))
    if not (shutil.which("node") or shutil.which("deno")):
        log.warning("Node.jsが見つかりません。動画URLを取り出せないことがあります")
    ip = lan_address()
    print("=" * 56)
    print("  YT13 Revive 中継サーバー（止めるには Ctrl+C）")
    print("  iPhoneに入力するアドレス : %s:%d" % (ip, cfg["port"]))
    print("  Cydiaに追加するソース    : http://%s:%d/repo/" % (ip, cfg["port"]))
    print("=" * 56)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("終了しました")
