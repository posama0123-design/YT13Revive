"""YouTubeに接続せずに確かめられる部分のテスト（GitHub Actionsでも動く）。"""
import io
import os
import socket
import struct
import sys
import tarfile
import tempfile
import threading
import types
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, "server"), os.path.join(ROOT, "repo")]
try:
    import yt_dlp  # noqa: F401
except ImportError:   # この中のテストでは動画の取り出しを使わない
    fake = types.ModuleType("yt_dlp")
    fake.utils = types.SimpleNamespace(DownloadError=Exception)
    sys.modules["yt_dlp"] = fake

import build_repo  # noqa: E402
from ytrelay import config, pb, render, screen  # noqa: E402
from ytrelay.app import Service, make_server, on_datagram  # noqa: E402
from ytrelay.home import HomeFeed, Taste, pick  # noqa: E402
from ytrelay.innertube import MixedFeed, items_of, last_token  # noqa: E402
from ytrelay.playback import Playback, is_media_host, mp4_ranges  # noqa: E402

VIDEO = {"type": "video", "id": "dQw4w9WgXcQ", "title": "題名", "thumbs": [("https://i/x.jpg", 1, 1)],
         "channel": "人", "channel_id": "UC" + "a" * 22, "avatar": [], "published": "1 日前",
         "views": "5回視聴", "length": "1:02", "seconds": 62, "live": False}


class Protobuf(unittest.TestCase):
    def test_known_bytes(self):
        self.assertEqual(pb.enc((1, 150)), b"\x08\x96\x01")
        self.assertEqual(pb.enc((2, "testing")), b"\x12\x07testing")
        self.assertEqual(pb.enc((1, None), None, (3, False)), b"\x18\x00")

    def test_round_trip_with_large_field_numbers(self):
        msg = pb.dec(pb.enc((49399797, pb.enc((1, "あ"))), (5, 2 ** 40)))
        self.assertEqual(pb.text(msg, 49399797, 1), "あ")
        self.assertEqual(pb.get(msg, 5), 2 ** 40)

    def test_broken_input_is_rejected(self):
        for raw in (b"\x12\x7fabc", b"\xff", b"\x00\x01", b"\x0b"):
            with self.assertRaises(ValueError):
                pb.dec(raw)


class Parsing(unittest.TestCase):
    def test_lockup(self):
        node = {"lockupViewModel": {
            "contentId": "E9de-cmycx8", "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
            "contentImage": {"thumbnailViewModel": {
                "image": {"sources": [{"url": "//i.ytimg.com/a.jpg", "width": 2, "height": 1}]},
                "overlays": [{"thumbnailBadgeViewModel": {"text": "3:24"}}]}},
            "metadata": {"lockupMetadataViewModel": {
                "title": {"content": "T"},
                "metadata": {"contentMetadataViewModel": {"metadataRows": [
                    {"metadataParts": [{"text": {"content": "C"}}]},
                    {"metadataParts": [{"text": {"content": "2947万"}, "accessibilityLabel": "2947万回視聴"},
                                       {"text": {"content": "7 年前"}}]}]}}}}}}
        v, = items_of(node)
        self.assertEqual((v["channel"], v["views"], v["published"], v["seconds"]),
                         ("C", "2947万回視聴", "7 年前", 204))
        self.assertEqual(v["thumbs"], [("https://i.ytimg.com/a.jpg", 2, 1)])

    def test_last_token_ignores_other_commands(self):
        node = [{"button": {"continuationCommand": {"token": "bad"}}},
                {"continuationItemRenderer": {"e": {"continuationCommand": {"token": "good"}}}}]
        self.assertEqual(last_token(node), "good")


class Rendering(unittest.TestCase):
    def test_feed_card_and_token(self):
        page = pb.dec(render.browse("v", [render.tab("t", "FE", render.section_list(
            render.sections_of([VIDEO], "context"), "feed|home|20"), True)]))
        tab = pb.dec(pb.get(page, 9, 58173949, 1, 58174010))
        self.assertEqual(pb.text(tab, 4, 49399797, 1, 50195462, 1, 89018663, 14), VIDEO["id"])
        self.assertEqual(pb.text(tab, 4, 49399797, 2, 52047593, 1), "feed|home|20")

    def test_player_answer(self):
        page = pb.dec(render.player("v", {
            "id": VIDEO["id"], "title": "t", "seconds": 9, "channel": "c", "channel_id": "u",
            "description": "", "views": 1, "live": False, "thumbs": [], "hls": "http://h/m.m3u8",
            "menu": [], "captions": [], "split": [{
                "itag": 134, "url": "https://h/v", "mime": "m", "bitrate": 5, "width": 640, "height": 360,
                "init": (0, 9), "index": (10, 19), "modified": 7, "size": 100, "quality": "medium",
                "fps": 30, "label": "360p"}]}))
        self.assertEqual((pb.get(page, 4, 3, 1), pb.get(page, 4, 3, 10, 3), pb.get(page, 4, 3, 10, 4)),
                         (134, 10, 19))
        self.assertEqual(pb.get(page, 2, 1), 0)
        self.assertEqual(pb.text(page, 4, 5), "http://h/m.m3u8")
        self.assertIsNone(pb.get(page, 4, 2))


class Formats(unittest.TestCase):
    def test_only_what_the_4s_can_play(self):
        def f(i, h, codec="avc1.4D401E", fps=30, protocol="m3u8_native"):
            return {"format_id": i, "height": h, "width": h * 16 // 9, "vcodec": codec, "fps": fps,
                    "protocol": protocol, "tbr": h}
        info = {"formats": [f("229", 240), f("230", 360), f("231", 480), f("311", 720, fps=60),
                            f("605", 360, "vp09"), f("270", 1080), f("136", 720, protocol="https")]}
        chosen = [x["format_id"] for x in Playback(dict(config.DEFAULTS)).video_formats(info)]
        self.assertEqual(chosen, ["230", "229", "231"])

    def test_quality_menu(self):
        def f(i, w, h, fps=30, codec="avc1.4D401E"):
            return {"format_id": i, "width": w, "height": h, "vcodec": codec, "fps": fps,
                    "protocol": "m3u8_native", "tbr": h, "acodec": "none"}
        info = {"title": "t", "duration": 9, "formats": [
            f("230", 640, 360), f("231", 854, 480), f("311", 1280, 720, 60), f("312", 1920, 1080, 60),
            f("620", 2560, 1440, 60), f("616", 1920, 1080, 30, "vp09"),
            {"format_id": "18", "width": 640, "height": 360, "vcodec": "avc1.42001E", "protocol": "https"}]}
        service = Service(dict(config.DEFAULTS))
        with mock.patch.object(service.play, "info", return_value=info), \
                mock.patch.object(service.play, "split_formats", return_value=[]):
            page = pb.dec(service.player(pb.dec(pb.enc((2, VIDEO["id"]))), "http://h"))
            rows = [pb.dec(v) for v in pb.dec(pb.get(page, 4))[2]]
            self.assertEqual([pb.text(r, 26) for r in rows], ["360p", "480p", "720p60", "1080p60"])
            self.assertEqual([pb.get(r, 1) for r in rows], [18, 59, 22, 37])
            self.assertEqual(pb.text(rows[0], 2), "http://h/play/%s/18.mp4" % VIDEO["id"])
            self.assertEqual(pb.text(rows[3], 2), "http://h/hls/%s/only-312.m3u8" % VIDEO["id"])
            one = service.play.master(VIDEO["id"], "312")
            self.assertIn("312.m3u8", one)
            self.assertNotIn("311.m3u8", one)
            self.assertNotIn("312.m3u8", service.play.master(VIDEO["id"]))   # 自動の切り替えには混ぜない
            service.cfg["menu_height"] = 0
            service.offered = None
            page = pb.dec(service.player(pb.dec(pb.enc((2, VIDEO["id"]))), "http://h"))
            self.assertEqual(len(pb.dec(pb.get(page, 4))[2]), 1)

    def test_original_audio_is_preferred(self):
        audio = [{"format_id": i, "vcodec": "none", "protocol": "m3u8_native", "language_preference": p}
                 for i, p in (("234-0", -1), ("234-1", 10), ("233-1", 10))]
        self.assertEqual(Playback(dict(config.DEFAULTS)).audio_format({"formats": audio})["format_id"], "234-1")

    def test_mp4_ranges(self):
        def box(kind, size):
            return struct.pack(">I4s", size, kind) + bytes(size - 8)
        head = box(b"ftyp", 28) + box(b"moov", 100) + box(b"sidx", 60)
        self.assertEqual(mp4_ranges(head[:140]), ((0, 127), (128, 187)))   # 索引の途中で切れていてもよい
        with self.assertRaises(ValueError):
            mp4_ranges(box(b"ftyp", 28) + box(b"mdat", 50))

    def test_auto_tries_the_next_variant_until_media_is_requested(self):
        service = Service(dict(config.DEFAULTS))
        with mock.patch("ytrelay.app.time.time") as clock:
            clock.return_value = 100
            self.assertEqual(service.variant("a"), "all")
            clock.return_value = 101                       # 直後の重複した要求では変えない
            self.assertEqual(service.variant("a"), "all")
            clock.return_value = 110
            self.assertEqual(service.variant("a"), "split")
            self.assertEqual(service.variant("b"), "split")   # 別の動画を開いただけでは変えない
            service.media_requested("x")
            clock.return_value = 200
            self.assertEqual(service.variant("b"), "split")   # 成功した渡し方を使い続ける

    def test_media_hosts(self):
        self.assertTrue(is_media_host("https://rr1---sn.googlevideo.com/x"))
        for url in ("http://rr1.googlevideo.com/x", "https://googlevideo.com.evil.example/",
                    "https://evil.example/?.googlevideo.com", "https://192.168.1.1/"):
            self.assertFalse(is_media_host(url), url)


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = make_server(dict(config.DEFAULTS, repo_url=""), "127.0.0.1", 0)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def get(self, path, data=None):
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d%s" % (self.port, path), data, 5) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_ping(self):
        self.assertEqual(self.get("/ping"), (200, b"YT13REVIVE!"))

    def test_guide_has_four_tabs(self):
        status, body = self.get("/relay/youtubei.googleapis.com/youtubei/v1/guide?key=x", b"")
        items = pb.dec(body)[4]
        self.assertEqual(status, 200)
        tabs = pb.dec(pb.dec(items[1])[117866661][0])[1]
        icons = [pb.get(pb.dec(t), 117501096, 5, 1) for t in tabs]
        self.assertEqual(icons, [65, 67, 66, 68])   # iOS版のホーム・急上昇・登録チャンネル・ライブラリ

    def test_is_not_an_open_proxy(self):
        self.assertEqual(self.get("/relay/example.com/secret"), (204, b""))
        code = "aHR0cHM6Ly9leGFtcGxlLmNvbS8"   # https://example.com/
        self.assertEqual(self.get("/live/%s.ts" % code)[0], 404)

    def test_repo_cannot_escape_its_folder(self):
        for path in ("/repo/../../server/ytrelay/app.py", "/repo/%2e%2e/build_repo.py",
                     "/repo/..%5cbuild_repo.py", "/repo/C:%5cWindows%5cwin.ini"):
            self.assertEqual(self.get(path)[0], 404, path)

    def test_too_large_body_is_refused(self):
        with socket.create_connection(("127.0.0.1", self.port), 5) as s:
            s.sendall(b"POST /log HTTP/1.1\r\nHost: x\r\nContent-Length: 99999999999\r\n\r\n")
            self.assertIn(b"502", s.recv(64))


class IPhoneScreen(unittest.TestCase):
    JPEG = b"\xff\xd8" + b"x" * 5000

    @classmethod
    def setUpClass(cls):
        cls.server = make_server(dict(config.DEFAULTS, repo_url=""), "127.0.0.1", 0)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def ask(self, path, data=None, headers=None, host="127.0.0.1"):
        request = urllib.request.Request("http://%s:%d%s" % (host, self.port, path), data, headers or {})
        try:
            with urllib.request.urlopen(request, timeout=9) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    def test_picture_reaches_this_pc_only(self):
        self.assertEqual(self.ask("/screen/frame", self.JPEG)[0], 204)
        status, headers, body = self.ask("/screen/next?after=0")
        self.assertEqual((status, body, headers["X-Live"]), (200, self.JPEG, "1"))
        self.assertIn("no-store", headers["Cache-Control"])
        # 別のサイトのページや、名前をすり替えた接続からは見られない
        self.assertEqual(self.ask("/screen/next?after=0", headers={"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertEqual(self.ask("/screen", headers={"Host": "evil.example:8013"})[0], 403)
        for address in ("192.168.0.9", "10.0.0.2"):
            self.assertFalse(screen.is_local_viewer(address, {"Host": "127.0.0.1:8013"}))
        self.ask("/screen/stop", b"")
        with mock.patch.object(screen.Screen.after, "__defaults__", (0.05,)):
            status, headers, body = self.ask("/screen/next?after=0")
        self.assertEqual((status, body, headers["X-Live"]), (204, b"", "0"))

    def test_only_pictures_are_accepted(self):
        self.assertEqual(self.ask("/screen/frame", b"<script>")[0], 502)

    def test_waiting_viewer_gets_the_next_picture(self):
        shown = screen.Screen()
        shown.put(self.JPEG)
        number = shown.after(0)[0]
        threading.Timer(0.1, shown.put, [self.JPEG + b"2"]).start()
        self.assertEqual(shown.after(number, 3)[1], self.JPEG + b"2")


class FakeYouTube:
    """検索語ごとに40本の動画を2ページで返す。"""

    def __init__(self):
        self.pool, self.asked, self.broken = ThreadPoolExecutor(4), [], ()

    def search(self, query, params="", token=""):
        if query in self.broken:
            raise OSError("つながらない")
        self.asked.append(query)
        start = int(token or 0)
        return [dict(VIDEO, id="%s-%d" % (query, i)) for i in range(start, start + 20)], "" if start else "20"

    def watch(self, vid, playlist="", index=0):
        return {}, [dict(VIDEO, id="%s-r%d" % (vid, i)) for i in range(20)] + [dict(VIDEO, id=vid)], None

    def playlist(self, pid, token=""):
        return {}, [dict(VIDEO, id="%s-u%d" % (pid, i), channel="", channel_id="") for i in range(30)], ""


def watched(vid, channel="", topic=""):
    return {"id": vid, "title": "題名", "channel": channel, "channel_id": channel and "UC" + channel * 22}


class Home(unittest.TestCase):
    def setUp(self):
        self.yt = FakeYouTube()
        self.addCleanup(self.yt.pool.shutdown)
        self.home = HomeFeed(self.yt, ["語%d" % i for i in range(12)])

    def ids(self, key=""):
        items, more = self.home.get(key)
        return [v["id"] for v in items], more

    def test_every_visit_is_new(self):
        seen = []
        for _ in range(8):
            ids, more = self.ids()
            self.assertEqual(len(ids), 20)
            self.assertTrue(more)
            seen += ids
        self.assertEqual(len(set(seen)), len(seen))

    def test_scrolling_continues_the_same_visit(self):
        first, more = self.ids()
        self.ids()   # 途中で別のホームが作られても混ざらない
        second, _ = self.ids(more)
        self.assertEqual(len(set(first + second)), 40)
        topics = {i.split("-")[0] for i in first}
        self.assertTrue({i.split("-")[0] for i in second} <= topics)
        self.assertEqual(len(self.ids("999.20")[0]), 20)   # サーバーを再起動した後の続き

    def test_related_to_what_was_watched(self):
        self.home.saw(watched("watched"))
        ids, _ = self.ids()
        self.assertTrue(any(i.startswith("watched-r") for i in ids))
        self.assertNotIn("watched", ids)

    def test_few_topics_never_run_dry(self):
        self.home = HomeFeed(self.yt, ["ひとつ", "ひとつ"])
        for _ in range(6):
            self.assertEqual(len(self.ids()[0]), 20)

    def test_one_broken_topic_does_not_empty_the_page(self):
        self.yt.broken = ("語1", "語2")
        for _ in range(4):
            self.assertEqual(len(self.ids()[0]), 20)

    @mock.patch.object(Taste, "SKIPPED", 0)   # テストでは続けて見るため
    def test_favourite_channel_and_topic_come_up(self):
        for i in range(4):
            self.home.saw(watched("%011d" % i, "a"))
        self.home.saw(watched("%011d" % 9, "b"))   # 1回だけのチャンネルは、まだ好きとみなさない
        pages = [self.ids()[0] for _ in range(5)]
        for ids in pages:
            self.assertTrue(any(i.startswith("UU" + "a" * 22) for i in ids))
            self.assertFalse(any(i.startswith("UU" + "b" * 22) for i in ids))
            self.assertGreaterEqual(len({i.split("-")[0] for i in ids if i.startswith("語")}), 2)
        items, _ = self.home.get()
        mine = next(v for v in items if v["id"].startswith("UU"))
        self.assertEqual((mine["channel"], mine["channel_id"]), ("a", "UC" + "a" * 22))
        clicked = next(v for v in items if v["id"].startswith("語"))
        self.home.saw(watched(clicked["id"]))
        self.assertEqual(list(self.home.taste.topics()), [clicked["topic"]])

    def test_trending_stays_the_same(self):
        feed = MixedFeed(self.yt, ["a", "b"])
        first, more = feed.get()
        self.assertEqual(first, feed.get()[0])
        self.assertEqual(more, "20")
        self.assertFalse({v["id"] for v in first} & {v["id"] for v in feed.get(more)[0]})


class Learning(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, "history.json")
        self.now = 1_800_000_000.0
        clock = mock.patch("ytrelay.home.time.time", lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)

    def see(self, taste, vid, channel, wait=300):
        taste.saw(watched("%011d" % vid, channel))
        self.now += wait

    def test_remembers_after_restart(self):
        taste = Taste(self.path)
        for i in range(3):
            self.see(taste, i, "a")
        again = Taste(self.path)
        self.assertEqual(again.channels(), taste.channels())
        self.assertEqual(again.name("UC" + "a" * 22), "a")

    def test_newer_and_more_often_is_stronger(self):
        taste = Taste()
        for i in range(3):
            self.see(taste, i, "a")
        self.now += 28 * 86400
        for i in range(3, 6):
            self.see(taste, i, "b")
        scores = taste.channels()
        self.assertGreater(scores["UC" + "b" * 22], 3 * scores["UC" + "a" * 22])
        won = sum(pick(scores, 1) == ["UC" + "b" * 22] for _ in range(400))
        self.assertGreater(won, 260)
        self.assertLess(won, 400)

    def test_mistaken_taps_and_reloads_do_not_count(self):
        taste = Taste()
        for i in range(5):
            self.see(taste, i, "a", wait=5)
        self.assertEqual(taste.channels(), {})
        for _ in range(3):
            self.see(taste, 9, "b", wait=10)
        self.assertEqual(sum(v["channel"] == "b" for v in taste.views), 1)

    def test_history_is_limited(self):
        taste = Taste(self.path)
        for i in range(Taste.KEPT + 5):
            self.see(taste, i, "a")
        self.assertEqual(len(Taste(self.path).views), Taste.KEPT)

    def test_broken_file_starts_over(self):
        for text in ("{", "3", '[1, {"id": "x"}]', '{"a": 1}'):
            with open(self.path, "w", encoding="utf-8") as f:
                f.write(text)
            taste = Taste(self.path)
            self.assertEqual(taste.views, [])
            self.see(taste, 1, "a")
            self.assertEqual(len(Taste(self.path).views), 1)

    def test_nothing_is_written_without_a_path(self):
        service = Service(dict(config.DEFAULTS))
        self.assertIsNone(service.feeds["home"].taste.path)


class Datagram(unittest.TestCase):
    def test_discovery_and_remote_log(self):
        self.assertEqual(on_datagram(b"YT13REVIVE?", 8013), b"YT13REVIVE!8013")
        self.assertIsNone(on_datagram(b"junk", 8013))
        with self.assertLogs("ytrelay", "INFO") as seen:
            self.assertIsNone(on_datagram("YT13LOG [Discord] 起動\x1b[2J".encode(), 8013))
        self.assertEqual(seen.records[0].getMessage(), "[Discord] 起動 [2J")   # 制御文字は画面に出さない


class Repository(unittest.TestCase):
    @staticmethod
    def make_deb(path):
        def member(name, body):
            return (name.ljust(16) + "0".ljust(12) + "0".ljust(6) * 2 + "100644".ljust(8) +
                    str(len(body)).ljust(10) + "`\n").encode() + body + b"\n" * (len(body) % 2)
        control = b"Package: a.b\nName: N\nVersion: 1.2\nArchitecture: iphoneos-arm\n"
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as tar:
            info = tarfile.TarInfo("./control")
            info.size = len(control)
            tar.addfile(info, io.BytesIO(control))
        with open(path, "wb") as f:
            f.write(b"!<arch>\n" + member("debian-binary", b"2.0\n") + member("control.tar.gz", buf.getvalue()))

    def test_packages(self):
        with tempfile.TemporaryDirectory() as folder:
            self.make_deb(os.path.join(folder, "x.deb"))
            out = os.path.join(folder, "public")
            self.assertEqual(build_repo.build(folder, out), 1)
            with open(os.path.join(out, "Packages"), encoding="utf-8") as f:
                text = f.read()
            self.assertIn("Package: a.b\n", text)
            self.assertIn("Filename: ./debs/x.deb\n", text)
            self.assertIn("Size: %d\n" % os.path.getsize(os.path.join(out, "debs", "x.deb")), text)


if __name__ == "__main__":
    unittest.main()
