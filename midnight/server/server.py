"""真夜中オペレーターのサーバー。2人を部屋番号で引き合わせ、ゲームを進める。

使い方: python server.py            同じWi-Fiの中だけで使う
        python server.py --public   友達とインターネット越しに遊ぶ（ポート解放は不要）
"""
import asyncio
import json
import logging
import os
import random
import secrets
import sys
import time

from aiohttp import WSMsgType, web

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(os.path.dirname(HERE), "web")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), "common"))
import hosting  # noqa: E402
from game import NIGHTS, Game  # noqa: E402

PORT = 8030
TICK = 1 / 15
MAX_ROOMS = 30
ROLES = ("play", "op")   # 探検者 / オペレーター
log = logging.getLogger("midnight")


class Room:
    def __init__(self, code):
        self.code, self.night = code, 1
        self.people = {}      # 役割 → WebSocket
        self.game, self.task = None, None

    async def tell(self, role, /, **message):
        ws = self.people.get(role)
        if ws is not None and not ws.closed:
            try:   # 回線が詰まった相手を待ち続けて、もう1人のゲームまで止めない
                await asyncio.wait_for(ws.send_str(json.dumps(message, ensure_ascii=False, separators=(",", ":"))), 2)
            except (asyncio.TimeoutError, ConnectionError, RuntimeError):
                await ws.close()

    async def tell_all(self, **message):
        await asyncio.gather(*(self.tell(role, **message) for role in ROLES))

    async def lobby(self):
        await self.tell_all(t="lobby", play="play" in self.people, op="op" in self.people,
                            night=self.night, playing=self.game is not None)

    async def send_map(self, role):
        await self.tell(role, t="map", **self.game.map())

    async def begin(self):
        if self.game or len(self.people) < 2:
            return
        self.game = Game(self.night, random.Random(secrets.randbits(64)))
        log.info("部屋 %s: %d日目の夜を開始", self.code, self.night)
        for role in ROLES:
            await self.send_map(role)
        self.task = asyncio.create_task(self.run())

    async def run(self):
        last = time.monotonic()
        while not self.game.result:
            await asyncio.sleep(TICK)
            now = time.monotonic()
            dt, last = min(now - last, .2), now
            if len(self.people) < 2:   # 片方が抜けている間は、時間を止めて待つ
                continue
            game = self.game
            game.step(dt)
            events, game.events = game.events, []
            await asyncio.gather(self.tell("play", t="s", e=events, **game.view_explorer()),
                                 self.tell("op", t="s", e=events, **game.view_operator()))
            if "caught" in events:
                await self.tell("play", t="fix", x=game.x, y=game.y)
        won = self.game.result == "win"
        await self.tell_all(t="end", win=won, night=self.night, time=int(self.game.time), last=won and self.night == NIGHTS)
        log.info("部屋 %s: %d日目 %s（%d秒）", self.code, self.night, "脱出成功" if won else "全滅", self.game.time)
        if won:
            self.night = self.night % NIGHTS + 1
        self.game = None
        await self.lobby()

    async def receive(self, role, data):
        kind = data.get("t")
        if kind == "start":
            await self.begin()
        elif kind == "move" and role == "play" and self.game and len(self.people) == 2:
            if not self.game.move(data.get("x"), data.get("y"), data.get("a"), data.get("run")):
                await self.tell("play", t="fix", x=self.game.x, y=self.game.y)
        elif kind == "act" and role == "op" and self.game and len(self.people) == 2:
            problem = self.game.act(data.get("k"), data.get("x"), data.get("y"))
            await self.tell("op", t="say", m=problem or "", k=data.get("k"))


async def socket_handler(request):
    if not hosting.allowed(request):
        raise web.HTTPForbidden()
    rooms = request.app["rooms"]
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=2048, compress=False)
    await ws.prepare(request)

    async def refuse(message):
        await ws.send_json({"t": "error", "m": message})
        await ws.close()
        return ws

    try:
        hello = await ws.receive_json(timeout=10)
        role, code = hello["role"], str(hello.get("room") or "")
    except (asyncio.TimeoutError, TypeError, ValueError, KeyError):
        return await refuse("つなぎ直してください")
    if role not in ROLES:
        return await refuse("役割が正しくありません")
    if code:
        room = rooms.get(code)
        if not room:
            return await refuse("部屋 %s はありません" % code[:8])
        if role in room.people:
            return await refuse("その役割にはもう人がいます。もう1つの役割で入ってください")
    else:
        if len(rooms) >= MAX_ROOMS:
            return await refuse("部屋がいっぱいです")
        code = next(c for c in iter(lambda: "%04d" % secrets.randbelow(10000), None) if c not in rooms)
        room = rooms[code] = Room(code)

    room.people[role] = ws
    log.info("部屋 %s に%sが入りました", code, "探検者" if role == "play" else "オペレーター")
    await room.tell(role, t="joined", room=code, role=role)
    await room.lobby()
    if room.game:   # 途中で抜けた人が戻ってきた
        await room.send_map(role)
    try:
        async for message in ws:
            if message.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(message.data)
            except ValueError:
                continue
            if isinstance(data, dict):
                await room.receive(role, data)
    finally:
        if room.people.get(role) is ws:
            del room.people[role]
        if room.people:
            await room.lobby()
        else:
            if room.task:
                room.task.cancel()
            rooms.pop(code, None)
    return ws


def page(name):
    async def handler(request):
        return web.FileResponse(os.path.join(WEB, name), headers={"Cache-Control": "no-cache", "X-Frame-Options": "DENY"})
    return handler


def make_app():
    app = web.Application()
    app["rooms"] = {}
    for path, name in (("/", "index.html"), ("/play", "play.html"), ("/op", "op.html"), ("/net.js", "net.js")):
        app.router.add_get(path, page(name))
    app.router.add_get("/ws", socket_handler)
    return app


def notes(port, address):
    return ("探検者（このPC）     : http://localhost:%d/play" % port,
            "オペレーター（iPhone）: アプリを開くか、Safariで http://%s:%d/op" % (address, port))


if __name__ == "__main__":
    hosting.main(make_app, "真夜中オペレーター", "MIDNIGHT", PORT, notes)
