"""自己診断: アプリと同じ形の要求を中継サーバーに送り、本物のYouTubeで全機能を確かめる。

使い方: python check.py   （別にサーバーを起動しておく必要はない。30秒ほどで終わる）
"""
import logging
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from ytrelay import config, pb
from ytrelay.app import make_server
from ytrelay.pb import enc

VIDEO = "dQw4w9WgXcQ"
CHANNEL = "UCuAXFkgsw1L7xaCfnd5JJOw"
API = "/relay/youtubei.googleapis.com/youtubei/v1/"
CLIENT = (1, enc((1, enc((16, 5), (17, "13.42.6"), (21, "ja"), (22, "JP")))))
base = ""


def http(path, data=None, headers=None, limit=None):
    url = path if path.startswith("http") else base + path
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data, headers or {}), timeout=40) as r:
            return r.status, r.headers, r.read(limit) if limit else r.read()
    except urllib.error.HTTPError as e:
        raise AssertionError("%s -> %d %s" % (path[:80], e.code, e.read(200).decode("utf-8", "replace")))


def api(name, *fields):
    status, headers, body = http(API + name, enc(CLIENT, *fields),
                                 {"Content-Type": "application/x-protobuf"})
    assert headers["Content-Type"] == "application/x-protobuf"
    return pb.dec(body)


def everything(raw, num):
    """入れ子の中から番号 num のメッセージをすべて探す。"""
    out = []
    try:
        msg = pb.dec(raw)
    except ValueError:
        return out
    for n, vals in msg.items():
        for v in vals:
            if isinstance(v, bytes):
                if n == num:
                    out.append(v)
                elif len(v) > 4:
                    out += everything(v, num)
    return out


def whole(msg):
    return b"".join(enc((n, v)) for n, vals in msg.items() for v in vals)


def title_of(raw, field):
    return pb.text(pb.dec(raw), field, 1, 1)


def token_in(msg, *path):
    token = pb.text(msg, *path, 49399797, 2, 52047593, 1)
    assert token, "続きのトークンがない"
    return token


def home():
    page = api("browse", (2, "FEwhat_to_watch"))
    cards = everything(whole(page), 89018663)
    assert len(cards) >= 10, "動画が %d 本しかない" % len(cards)
    more = api("browse", (7, token_in(page, 9, 58173949, 1, 58174010, 4)))
    extra = everything(whole(more), 89018663)
    assert extra, "続きが空"
    assert not {pb.text(pb.dec(c), 14) for c in cards} & {pb.text(pb.dec(c), 14) for c in extra}, \
        "続きに同じ動画がある"
    return "%d本 + 続き%d本 例: %s" % (len(cards), len(extra), title_of(cards[0], 1)[:30])


def trending():
    cards = everything(whole(api("browse", (2, "FEtrending"))), 89018663)
    assert len(cards) >= 10
    return "%d本" % len(cards)


def search():
    page = api("search", (2, "hikakin"))
    videos = everything(whole(page), 50630979)
    channels = everything(whole(page), 50794305)
    assert videos and channels, "動画%d チャンネル%d" % (len(videos), len(channels))
    more = api("search", (8, token_in(page, 4)))
    assert everything(whole(more), 50630979), "続きが空"
    return "動画%d チャンネル%d(%s)" % (len(videos), len(channels), title_of(channels[0], 9))


def channel():
    page = api("browse", (2, CHANNEL))
    head = pb.get(page, 13, 46407682)
    assert head and pb.text(pb.dec(head), 6) == "Rick Astley", "ヘッダーがない"
    videos, lists = everything(whole(page), 50630979), everything(whole(page), 50742631)
    assert len(videos) >= 50 and lists
    first_tab = pb.dec(pb.dec(pb.get(page, 9, 58173949))[1][0])
    more = api("browse", (7, token_in(first_tab, 58174010, 4)))
    assert everything(whole(more), 50630979), "続きが空"
    return "動画%d 再生リスト%d 登録者=%s" % (len(videos), len(lists), title_of(head, 22))


def playlist():
    page = api("browse", (2, "VLUU" + CHANNEL[2:]))
    rows = everything(whole(page), 53330184)
    assert len(rows) >= 50 and pb.get(page, 13, 53272665)
    return "%d本" % len(rows)


def watch():
    page = api("next", (2, VIDEO))
    meta = everything(whole(page), 119167901)
    assert meta and "Never Gonna" in title_of(meta[0], 3)
    related = everything(whole(page), 50630979)
    assert related, "関連動画がない"
    root = pb.dec(pb.get(page, 7, 51779735))
    assert pb.get(root, 3, 46659098), "自動再生の情報がない"
    comments = api("next", (8, token_in(root, 1)))
    found = everything(whole(comments), 62285947)
    assert found, "コメントが空"
    again = api("next", (8, token_in(comments, 8)))
    assert everything(whole(again), 62285947), "コメントの続きが空"
    return "関連%d コメント%d 高評価=%s" % (
        len(related), len(found), pb.text(pb.dec(everything(meta[0], 79971800)[0]), 6, 1, 1))


def queue():
    page = api("next", (2, ""), (4, "UU" + CHANNEL[2:]))
    entries = everything(whole(page), 51779701)
    assert entries, "再生リストの順番待ちがない"
    return "%d本" % len(entries)


def play(vid):
    def run():
        started = time.time()
        page = api("player", (2, vid))
        assert pb.get(page, 2, 1) == 0, "再生不可: " + pb.text(page, 2, 2)
        seconds = pb.get(page, 11, 16)
        waited = time.time() - started
        text = http(pb.text(page, 4, 5))[2].decode()
        folder = pb.text(page, 4, 5).rsplit("/", 1)[0]
        variants = [l for l in text.splitlines() if l and not l.startswith("#")]
        audio = [l.split('URI="')[1].split('"')[0] for l in text.splitlines() if "TYPE=AUDIO" in l]
        assert variants and audio, "HLSの構成が不完全\n" + text
        for name, head in [(v, b"\x47") for v in variants] + [(audio[0], b"ID3")]:
            media = http(folder + "/" + name)[2].decode()
            segs = [l for l in media.splitlines() if l and not l.startswith("#")]
            assert "#EXT-X-ENDLIST" in media, "終端がない"
            length = sum(float(l[8:].split(",")[0]) for l in media.splitlines() if l.startswith("#EXTINF"))
            assert abs(length - seconds) < 5, "長さが違う %.1f / %d" % (length, seconds)
            for i in {0, len(segs) // 2, len(segs) - 1}:   # 後半が欠けていないかも確かめる
                got = http(segs[i], limit=4)[2]
                assert got.startswith(head), "%s %d番目が不正: %r" % (name, i, got)
        return "%d秒 画質%d種 準備%.1f秒" % (seconds, len(variants), waited)
    return run


def mp4():
    status, headers, body = http("/play/%s/18.mp4" % VIDEO, headers={"Range": "bytes=4-7"})
    assert status == 206 and body == b"ftyp", "%s %r" % (status, body)
    return headers["Content-Range"]


def split(vid):
    def run():
        page = api("player", (2, vid))
        found = [pb.dec(v) for v in pb.dec(pb.get(page, 4)).get(3, [])]
        assert len(found) >= 2, "分離形式が %d 個しかない" % len(found)
        names = []
        for f in found:
            url, size = "/relay/" + pb.text(f, 2).split("://")[1], pb.get(f, 12)
            start, end = pb.get(f, 10, 3), pb.get(f, 10, 4)
            assert pb.get(f, 9, 4) == start - 1, "初期化部分と索引が隣り合っていない"
            status, _, body = http(url, headers={"Range": "bytes=%d-%d" % (start, end)})
            assert status == 206 and len(body) == end - start + 1 and body[4:8] == b"sidx", "索引が不正"
            status, _, body = http(url + "&range=0-%d" % (start - 1))
            assert status == 200 and len(body) == start and body[4:8] == b"ftyp", "初期化部分が不正"
            status, headers, body = http(url, headers={"Range": "bytes=%d-%d" % (size - 100, size - 1)})
            assert status == 206 and len(body) == 100, "終端が読めない"
            names.append(pb.text(f, 26) or "音声")
        return " ".join(names)
    return run


def menu(vid):
    """画質の一覧に出るものが、すべて本当に取り出せるか。"""
    def run():
        page = api("player", (2, vid))
        rows = [pb.dec(v) for v in pb.dec(pb.get(page, 4)).get(2, [])]
        names = [pb.text(r, 26) for r in rows]
        assert len(rows) >= 4 and len({pb.get(r, 1) for r in rows}) == len(rows), "一覧が少ないか重複: %s" % names
        for row, name in zip(rows, names):
            url = pb.text(row, 2)
            if "/play/" in url:
                continue
            text = http(url)[2].decode()
            found = [l for l in text.splitlines() if l and not l.startswith("#")]
            assert len(found) == 1 and "TYPE=AUDIO" in text, "%s の構成が不正\n%s" % (name, text)
            media = http(url.rsplit("/", 1)[0] + "/" + found[0])[2].decode()
            seg = next(l for l in media.splitlines() if l and not l.startswith("#"))
            assert http(seg, limit=1)[2] == b"\x47", "%s の映像が不正" % name
        return " ".join(names)
    return run


def captions():
    page = api("player", (2, VIDEO))
    tracks = everything(whole(page), 51621377)
    if not tracks:
        return "この動画には字幕がない"
    url = pb.text(pb.dec(tracks[0]), 1, 1)
    body = http("/relay/" + url.split("://")[1])[2].decode()
    assert "<text" in body, body[:100]
    return "%d言語" % len(pb.dec(tracks[0])[1])


def guide():
    names = [title_of(p, 3) for p in everything(whole(api("guide")), 117501096)]
    assert len(names) == 4
    return " / ".join(names)


def resolve():
    a = api("navigation/resolve_url", (2, "https://youtu.be/" + VIDEO))
    b = api("navigation/resolve_url", (2, "https://www.youtube.com/@RickAstleyYT"))
    assert pb.text(a, 2, 48687757, 1) == VIDEO
    assert pb.text(b, 2, 48687626, 2) == CHANNEL, pb.text(b, 2, 48687626, 2)
    return "動画・チャンネル"


def others():
    assert http("/relay/i.ytimg.com/vi/%s/mqdefault.jpg" % VIDEO)[2][:2] == b"\xff\xd8", "画像"
    assert http("/relay/s.youtube.com/api/stats/playback?x=1")[0] == 204, "統計"
    api("log_event")
    bad = pb.dec(http(API + "player", enc((2, "zzzzzzzzzzz")))[2])
    assert pb.get(bad, 2, 1) == 1 and pb.text(bad, 2, 2), "存在しない動画のエラー表示"
    return "画像・統計・不明な要求・エラー表示"


CHECKS = [("ホーム", home), ("急上昇", trending), ("検索", search), ("チャンネル", channel),
          ("再生リスト", playlist), ("再生ページ", watch), ("連続再生", queue),
          ("動画(3分)", play(VIDEO)), ("動画(2時間)", play("7YWHzylOdxI")), ("MP4", mp4),
          ("分離(3分)", split(VIDEO)), ("分離(2時間)", split("7YWHzylOdxI")), ("画質(60fps)", menu("aqz-KE-bpKQ")),
          ("字幕", captions), ("下部タブ", guide), ("リンク", resolve), ("その他", others)]


def main():
    global base
    sys.stdout.reconfigure(encoding="utf-8")
    logging.disable(logging.CRITICAL)
    server = make_server(dict(config.load(), playback="all"), "127.0.0.1", 0)
    base = "http://127.0.0.1:%d" % server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def run(check):
        started = time.time()
        try:
            return True, check[1](), time.time() - started
        except Exception as e:
            return False, "%s: %s" % (type(e).__name__, e), time.time() - started

    failed = 0
    with ThreadPoolExecutor(8) as ex:
        for (name, _), (ok, note, took) in zip(CHECKS, ex.map(run, CHECKS)):
            failed += not ok
            print("%s %-10s %5.1f秒  %s" % ("OK" if ok else "NG", name, took, note))
    print("すべて正常です" if not failed else "%d 件失敗しました" % failed)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
