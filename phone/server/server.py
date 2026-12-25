"""NetPhone 中継サーバー。接続した人に架空の番号を渡し、番号どうしの音声を中継する。

使い方: python server.py            同じWi-Fiの中だけで使う
        python server.py --public   Cloudflare Tunnelで外からも使えるようにする（ポート解放は不要）

通信の形（WebSocket 1本）:
  文字 = JSONの合図。クライアント→サーバー: hello(token) dial(number) answer hangup
                     サーバー→クライアント: welcome(number) calling(number) ringing(number)
                                            connected(number) ended(reason)
  バイナリ = 音声20ms分。16kHz・モノラル・μ-law・320バイト。通話相手にそのまま渡す。
"""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sys

from aiohttp import WSMsgType, web

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), "common"))
import hosting  # noqa: E402

PAGE = os.path.join(os.path.dirname(HERE), "web", "index.html")
PORT = 8020
FRAME = 320
MAX_CLIENTS = 50
RING_SECONDS = 45
log = logging.getLogger("netphone")


def pretty(number):
    return number[:3] + "-" + number[3:]


class Client:
    def __init__(self, ws, number):
        self.ws, self.number = ws, number
        self.state, self.peer, self.timer = "idle", None, None   # idle calling ringing talking
        self.control, self.audio, self.wake = [], [], asyncio.Event()

    def send(self, kind, **fields):
        self.control.append(json.dumps(dict(fields, type=kind), ensure_ascii=False))
        self.wake.set()

    def send_audio(self, data):
        # 相手の回線が遅いときは古い音声を捨てる。ためると会話がどんどん遅れるため
        if len(self.audio) >= 25:
            del self.audio[:15]
        self.audio.append(data)
        self.wake.set()

    async def writer(self):
        while True:
            await self.wake.wait()
            self.wake.clear()
            while self.control or self.audio:
                if self.control:
                    await self.ws.send_str(self.control.pop(0))
                else:
                    await self.ws.send_bytes(self.audio.pop(0))


class Exchange:
    """電話交換機。番号の割り当てと、呼び出しから切断までの状態を管理する。"""

    def __init__(self, secret):
        self.secret, self.clients = secret, {}

    def number_for(self, token):
        """同じ端末にはいつも同じ番号を渡す。番号から端末の合言葉は割り出せない。"""
        digest = hmac.new(self.secret, token.encode(), hashlib.sha256).digest()
        return str(int.from_bytes(digest[:8], "big") % 9_000_000 + 1_000_000)

    def dial(self, me, number):
        if me.state != "idle":
            return
        other = self.clients.get(number)
        if number == me.number:
            return me.send("ended", reason="self")
        if not other:
            return me.send("ended", reason="notfound")
        if other.state != "idle":
            return me.send("ended", reason="busy")
        me.state, me.peer = "calling", other
        other.state, other.peer = "ringing", me
        me.send("calling", number=number)
        other.send("ringing", number=me.number)
        me.timer = asyncio.get_running_loop().call_later(RING_SECONDS, self.end, me, "timeout")
        log.info("%s が %s を呼び出し中", pretty(me.number), pretty(number))

    def answer(self, me):
        if me.state != "ringing":
            return
        caller = me.peer
        if caller.timer:
            caller.timer.cancel()
            caller.timer = None
        for one in (me, caller):
            one.state = "talking"
            one.audio.clear()
            one.send("connected", number=one.peer.number)
        log.info("%s と %s が通話を開始", pretty(caller.number), pretty(me.number))

    def end(self, me, reason="hangup"):
        """どちらかが切ったら、両方を待ち受けに戻す。"""
        other = me.peer
        if not other:
            return
        if reason == "hangup" and me.state == "ringing":
            reason = "rejected"
        for one in (me, other):
            if one.timer:
                one.timer.cancel()
            one.state, one.peer, one.timer = "idle", None, None
            one.audio.clear()
            one.send("ended", reason=reason)
        log.info("%s と %s の通話が終了 (%s)", pretty(me.number), pretty(other.number), reason)


async def page(request):
    return web.FileResponse(PAGE, headers={
        "Cache-Control": "no-cache", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer"})


async def socket_handler(request):
    if not hosting.allowed(request):
        raise web.HTTPForbidden()
    exchange = request.app["exchange"]
    if len(exchange.clients) >= MAX_CLIENTS:
        raise web.HTTPServiceUnavailable()
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=4096, compress=False)
    await ws.prepare(request)
    try:
        hello = await ws.receive_json(timeout=10)
        token = hello["token"] if hello["type"] == "hello" else ""
    except (asyncio.TimeoutError, TypeError, ValueError, KeyError):
        token = ""
    if not isinstance(token, str) or not 16 <= len(token) <= 100:
        await ws.close(code=1008)
        return ws

    number = exchange.number_for(token)
    old = exchange.clients.pop(number, None)
    if old:   # 同じ端末がつなぎ直したら、古い接続は片付ける
        exchange.end(old, "lost")
        old.send("replaced")
    me = exchange.clients[number] = Client(ws, number)
    writer = asyncio.create_task(me.writer())
    me.send("welcome", number=number)
    log.info("%s が接続（%d人）", pretty(number), len(exchange.clients))
    try:
        async for message in ws:
            if message.type == WSMsgType.BINARY:
                if me.state == "talking" and len(message.data) == FRAME:
                    me.peer.send_audio(message.data)
            elif message.type == WSMsgType.TEXT:
                try:
                    data = json.loads(message.data)
                    kind = data["type"]
                except (ValueError, KeyError, TypeError):
                    continue
                if kind == "dial":
                    exchange.dial(me, re.sub(r"\D", "", str(data.get("number", "")))[:20])
                elif kind == "answer":
                    exchange.answer(me)
                elif kind == "hangup":
                    exchange.end(me)
    finally:
        exchange.end(me, "lost")
        writer.cancel()
        if exchange.clients.get(number) is me:
            del exchange.clients[number]
        log.info("%s が切断（%d人）", pretty(number), len(exchange.clients))
    return ws


def load_secret():
    path = os.path.join(HERE, "secret.key")
    if not os.path.exists(path):
        with open(path, "w") as f:
            f.write(secrets.token_hex(32))
    with open(path) as f:
        return bytes.fromhex(f.read().strip())


def make_app(secret):
    app = web.Application()
    app["exchange"] = Exchange(secret)
    app.router.add_get("/", page)
    app.router.add_get("/ws", socket_handler)
    return app


def notes(port, address):
    return ("このPCで使う        : http://localhost:%d/" % port,
            "iPhoneアプリの接続先: %s:%d（同じWi-Fiなら自動で見つかります）" % (address, port))


if __name__ == "__main__":
    hosting.main(lambda: make_app(load_secret()), "NetPhone 中継サーバー", "NETPHONE", PORT, notes)
