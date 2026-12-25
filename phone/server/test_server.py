"""交換機の動作テスト。本物のWebSocketで2〜3台をつないで確かめる。"""
import asyncio
import os
import sys
import unittest

from aiohttp import ClientSession, WSMsgType, WSServerHandshakeError, web

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402


class Phone:
    def __init__(self, ws):
        self.ws = ws

    async def get(self, kind):
        message = await self.ws.receive(timeout=5)
        assert message.type == WSMsgType.TEXT, message
        data = message.json()
        assert data["type"] == kind, "%s ではなく %s" % (kind, data)
        return data

    async def send(self, kind, **more):
        await self.ws.send_json(dict(more, type=kind))


class ExchangeTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.runner = web.AppRunner(server.make_app(b"test"))
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        self.base = "http://127.0.0.1:%d" % site._server.sockets[0].getsockname()[1]
        self.session = ClientSession()

    async def asyncTearDown(self):
        await self.session.close()
        await self.runner.cleanup()

    async def phone(self, name):
        phone = Phone(await self.session.ws_connect(self.base + "/ws"))
        await phone.send("hello", token=name * 16)
        phone.number = (await phone.get("welcome"))["number"]
        return phone

    async def talk(self):
        a, b = await self.phone("a"), await self.phone("b")
        await a.send("dial", number=server.pretty(b.number))
        await a.get("calling")
        self.assertEqual((await b.get("ringing"))["number"], a.number)
        await b.send("answer")
        await a.get("connected")
        await b.get("connected")
        return a, b

    async def test_number_is_stable_and_well_formed(self):
        a = await self.phone("a")
        self.assertRegex(a.number, r"^[1-9]\d{6}$")
        await a.ws.close()
        self.assertEqual((await self.phone("a")).number, a.number)

    async def test_call_relays_audio_both_ways_and_ends_for_both(self):
        a, b = await self.talk()
        await a.ws.send_bytes(b"\x01" * 320)
        await b.ws.send_bytes(b"\x02" * 320)
        self.assertEqual((await b.ws.receive(timeout=5)).data, b"\x01" * 320)
        self.assertEqual((await a.ws.receive(timeout=5)).data, b"\x02" * 320)
        await b.send("hangup")
        self.assertEqual((await a.get("ended"))["reason"], "hangup")
        await b.get("ended")
        await a.ws.send_bytes(b"\x01" * 320)      # 切った後の音声は届かない
        await a.send("dial", number=b.number)     # すぐにかけ直せる
        await b.get("ringing")

    async def test_reasons(self):
        a, b = await self.talk()
        c = await self.phone("c")
        for number, reason in ((a.number, "busy"), (c.number, "self"), ("0000000", "notfound"), ("", "notfound")):
            await c.send("dial", number=number)
            self.assertEqual((await c.get("ended"))["reason"], reason)
        await a.ws.close()
        self.assertEqual((await b.get("ended"))["reason"], "lost")
        await c.send("dial", number=b.number)
        await c.get("calling")
        await b.get("ringing")
        await b.send("hangup")
        self.assertEqual((await c.get("ended"))["reason"], "rejected")

    async def test_unanswered_call_times_out(self):
        a, b = await self.phone("a"), await self.phone("b")
        server.RING_SECONDS, before = 0.05, server.RING_SECONDS
        try:
            await a.send("dial", number=b.number)
            await a.get("calling")
            self.assertEqual((await a.get("ended"))["reason"], "timeout")
        finally:
            server.RING_SECONDS = before

    async def test_junk_is_ignored(self):
        a = await self.phone("a")
        for text in ("{", "[]", "3", '{"type":"answer"}', '{"type":"hangup"}', '{"x":1}'):
            await a.ws.send_str(text)
        await a.ws.send_bytes(b"x" * 320)
        await a.send("dial", number="1")
        self.assertEqual((await a.get("ended"))["reason"], "notfound")

    async def test_bad_hello_and_foreign_pages_are_refused(self):
        ws = await self.session.ws_connect(self.base + "/ws")
        await ws.send_json({"type": "hello", "token": "short"})
        self.assertEqual((await ws.receive(timeout=5)).type, WSMsgType.CLOSE)
        with self.assertRaises(WSServerHandshakeError):
            await self.session.ws_connect(self.base + "/ws", headers={"Origin": "https://evil.example"})

    async def test_slow_listener_drops_old_audio(self):
        client = server.Client(None, "1")
        for n in range(100):
            client.send_audio(bytes([n]))
        self.assertLessEqual(len(client.audio), 25)
        self.assertEqual(client.audio[-1], bytes([99]))


if __name__ == "__main__":
    unittest.main()
