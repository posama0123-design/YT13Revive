"""ルールと部屋のテスト。最後は2人分の操作をまねて、実際に脱出できるかを確かめる。"""
import asyncio
import os
import random
import sys
import unittest

from aiohttp import ClientSession, web

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402
from game import COST, Game  # noqa: E402


def quiet(night=1, seed=1):
    """幽霊のいない盤面"""
    game = Game(night, random.Random(seed))
    game.ghosts = []
    return game


def walk(game, goal, speed=1.9, dt=1 / 15):
    """goalのマスまで、最短の道を歩く"""
    for _ in range(4000):
        here = (int(game.x), int(game.y))
        if here == goal or game.result:
            return True
        far = game.distances(goal)
        if here not in far:
            return False
        nx, ny = min(((here[0] + dx, here[1] + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                      if (here[0] + dx, here[1] + dy) in far), key=far.get)
        # 角を曲がるときは、先にマスの中心に寄せる
        tx, ty = nx + .5, ny + .5
        dx, dy = tx - game.x, ty - game.y
        if abs(dx) > .06 and abs(dy) > .06:
            tx, ty = here[0] + .5, here[1] + .5
            dx, dy = tx - game.x, ty - game.y
        way = max((dx * dx + dy * dy) ** .5, 1e-6)
        go = min(way, speed * dt)
        game.step(dt)
        if not game.move(game.x + dx / way * go, game.y + dy / way * go, 0, speed > 2):
            return False
    return False


class Rules(unittest.TestCase):
    def test_every_night_can_be_finished(self):
        for seed in range(60):
            for night in (1, 2, 3):
                game = Game(night, random.Random(seed))
                reach = game.distances(game.start)
                self.assertEqual(len(set(game.fuses + [game.exit, game.start])), 5)
                for place in game.fuses + [game.exit] + list(game.doors) + [g.home for g in game.ghosts]:
                    self.assertIn(place, reach)
                self.assertGreaterEqual(len(game.doors), 4)
                self.assertEqual(len(game.ghosts), night)

    def test_collect_all_and_escape(self):
        game = quiet()
        self.assertTrue(walk(game, game.exit))
        self.assertIsNone(game.result)               # ヒューズなしでは出られない
        for fuse in game.fuses:
            self.assertTrue(walk(game, fuse))
            game.step(.01)
        self.assertEqual(game.taken, [True] * 3)
        walk(game, game.exit)
        game.step(.01)
        self.assertEqual(game.result, "win")

    def test_cheating_moves_are_refused(self):
        game = quiet()
        game.step(.1)
        for x, y in ((game.exit[0] + .5, game.exit[1] + .5), (.5, .5), (float("nan"), 1), ("a", 1), (-5, 1)):
            self.assertFalse(game.move(x, y, 0, False))
        self.assertEqual((game.x, game.y), (1.5, 1.5))

    def test_doors_block_and_cost_power(self):
        game = quiet()
        door = next(iter(game.doors))
        self.assertIsNone(game.act("door", *door))
        self.assertEqual(game.power, 100 - COST["door"])
        self.assertFalse(game.open_at(*door))
        self.assertIsNone(game.act("door", *door))
        game.x, game.y = door[0] + .5, door[1] + .5
        self.assertIn("挟まって", game.act("door", *door))
        game.power = 1
        self.assertEqual(game.act("lure", 1, 1), "電力が足りません")
        for bad in (("door", 0, 0), ("light", 0, 0), ("lure", 99, 1), ("light", -1, -1), ("x", 1, 1), ("mark", 1.5, 1)):
            self.assertIsNotNone(game.act(*bad))

    def test_ghost_chases_and_catches_then_everyone_resets(self):
        game = Game(1, random.Random(3))
        game.safe_until = 0
        ghost = game.ghosts[0]
        ghost.x, ghost.y = next((x + .5, y + .5) for (x, y), d in game.distances(game.start).items() if d == 2)
        seen = []
        for _ in range(60):
            game.step(1 / 15)
            seen += game.events
            game.events = []
            if game.lives < 3:
                break
        self.assertIn("caught", seen)
        self.assertEqual(ghost.cell, ghost.home)
        self.assertGreater(game.safe_until, game.time)
        game.lives = 1
        game.safe_until = 0
        ghost.x, ghost.y = game.x, game.y
        game.step(.01)
        self.assertEqual(game.result, "lose")

    def test_ghosts_never_cross_walls_or_closed_doors(self):
        for seed in range(25):
            game = Game(3, random.Random(seed))
            pick = random.Random(seed)
            for i in range(300):
                if i % 20 == 0:   # 動いている最中に扉を開け閉めしても壊れない
                    game.power = 100
                    game.act("door", *pick.choice(list(game.doors)))
                game.step(1 / 15)
                for g in game.ghosts:
                    self.assertTrue(game.open_at(*g.cell), "壁か閉じた扉の中に入った")

    def test_lure_pulls_the_ghost_away(self):
        game = Game(1, random.Random(4))
        game.safe_until = 1e9
        ghost = game.ghosts[0]
        far = game.distances(ghost.cell)
        target = next(c for c, d in far.items() if d == 10)
        self.assertIsNone(game.act("lure", *target))
        for _ in range(100):
            game.step(1 / 15)
        self.assertLessEqual(game.distances(target)[ghost.cell], 1)

    def test_far_ghosts_are_hidden_from_the_explorer(self):
        game = Game(3, random.Random(5))
        for g in game.ghosts:
            g.x, g.y = game.x + 20, game.y
        self.assertEqual(game.view_explorer()["g"], [])
        self.assertNotIn("p", game.view_explorer())


class Rooms(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.runner = web.AppRunner(server.make_app())
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        self.url = "http://127.0.0.1:%d" % site._server.sockets[0].getsockname()[1]
        self.session = ClientSession()

    async def asyncTearDown(self):
        await self.session.close()
        await self.runner.cleanup()

    async def join(self, role, room=""):
        ws = await self.session.ws_connect(self.url + "/ws")
        await ws.send_json({"t": "join", "role": role, "room": room})
        return ws, await ws.receive_json(timeout=5)

    @staticmethod
    async def until(ws, kind):
        while True:
            data = await ws.receive_json(timeout=5)
            if data["t"] == kind:
                return data

    async def test_two_people_play_and_one_can_come_back(self):
        a, joined = await self.join("play")
        code = joined["room"]
        self.assertRegex(code, r"^\d{4}$")
        self.assertEqual((await self.join("play", code))[1]["t"], "error")
        self.assertEqual((await self.join("op", "99999"))[1]["t"], "error")
        b, _ = await self.join("op", code)
        await b.send_str("junk")
        await b.send_json([1])
        await b.send_json({"t": "start"})
        m = await self.until(a, "map")
        self.assertEqual(len(m["grid"]), m["n"] ** 2)
        state = await self.until(b, "s")
        self.assertIn("p", state)
        await b.send_json({"t": "act", "k": "door", "x": m["doors"][0][0], "y": m["doors"][0][1]})
        self.assertEqual((await self.until(b, "say"))["m"], "")
        await a.send_json({"t": "move", "x": 9, "y": 9, "a": 0})
        self.assertEqual((await self.until(a, "fix"))["x"], 1.5)
        await b.close()
        lobby = await self.until(a, "lobby")
        while lobby["op"]:
            lobby = await self.until(a, "lobby")
        self.assertTrue(lobby["playing"])
        b, _ = await self.join("op", code)
        self.assertEqual((await self.until(b, "map"))["grid"], m["grid"])
        await self.until(a, "s")

    async def test_pages(self):
        for path in ("/", "/play", "/op", "/net.js"):
            async with self.session.get(self.url + path) as r:
                self.assertEqual(r.status, 200, path)


if __name__ == "__main__":
    unittest.main()
