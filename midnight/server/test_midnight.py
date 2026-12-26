"""ルールと部屋のテスト。最後は2人分の操作をまねて、実際に脱出できるかを確かめる。"""
import asyncio
import math
import os
import random
import sys
import unittest

from aiohttp import ClientSession, web

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402
from duo import ALONE, BLEED, MOST, Duo  # noqa: E402
from game import COST, Game, Ghost  # noqa: E402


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


def stroll(game, side, goal, dt=1 / 10, limit=2000):
    """2作目の探検者を、goalのマスの中心まで歩かせる。道がなければ False"""
    p, known = game.players[side], {}
    for _ in range(limit):
        if game.result:
            return True
        here, shut = p.cell, tuple(game.doors.values())
        if shut not in known:          # 格子が動いたときだけ、道を調べ直す
            known[shut] = game.distances(goal)
        far = known[shut]
        if here not in far:
            return False
        tx, ty = here[0] + .5, here[1] + .5
        if here != goal:
            nx, ny = min(((here[0] + dx, here[1] + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                          if (here[0] + dx, here[1] + dy) in far), key=far.get)
            # 進む向きに対して横にずれているうちは、先にマスの中心へ寄せる
            if (abs(p.y - ty) if nx != here[0] else abs(p.x - tx)) < .05:
                tx, ty = nx + .5, ny + .5
        way = math.hypot(tx - p.x, ty - p.y)
        if here == goal and way < .1:
            return True
        go = min(way, 1.9 * dt)
        game.step(dt)
        if game.result:
            return True
        if not game.move(side, p.x + (tx - p.x) / way * go, p.y + (ty - p.y) / way * go, 0, False):
            return False
    return False


def calm(night, seed):
    game = Duo(night, random.Random(seed))
    game.ghosts = []
    way, known = game.distances, {}

    def distances(goal):               # 同じ計算を何度もしないよう、結果を覚えておく
        key = goal, tuple(game.doors.values())
        if key not in known:
            known[key] = way(goal)
        return known[key]
    game.distances = distances
    return game


class DuoRules(unittest.TestCase):
    def test_every_night_can_be_finished_by_working_together(self):
        """幽霊のいない盤面を、2人の協力だけで最後まで遊べることを確かめる"""
        for night in (1, 2, 3):
            for seed in range(8):
                game = calm(night, seed)
                self.assertGreaterEqual(len(game.gates), 1, "協力の仕掛けがない")
                for i in range(game.need):
                    b = game.players["b"]
                    if b.carry is not None:               # 待っている間に拾った分は、自分で運ぶ
                        self.assertTrue(stroll(game, "b", game.box))
                        game.step(.05)
                    if game.fuse_state[i] == 2:
                        continue
                    spot = game.fuses[i]
                    gate = next((g for g in game.gates if g[1] == spot), None)
                    if gate:
                        self.assertFalse(stroll(game, "a", spot), "1人で入れてしまう")
                        self.assertTrue(stroll(game, "b", gate[2]))
                        game.step(.05)
                    self.assertTrue(stroll(game, "a", spot), (night, seed, i))
                    game.step(.05)
                    self.assertTrue(stroll(game, "a", game.box), "閉じ込められた")
                    game.step(.05)
                    if game.fuse_state[i] != 2:           # 途中で別のヒューズを拾っていたら、もう一度
                        self.assertTrue(stroll(game, "b", gate[2]) if gate else True)
                        self.assertTrue(stroll(game, "a", spot))
                        game.step(.05)
                        self.assertTrue(stroll(game, "a", game.box))
                        game.step(.05)
                if game.players["b"].carry is not None:
                    self.assertTrue(stroll(game, "b", game.box))
                    game.step(.05)
                self.assertEqual(game.fuse_state, [2] * game.need)
                self.assertTrue(stroll(game, "a", game.exit))
                game.step(.05)
                self.assertIsNone(game.result)            # 1人だけでは出られない
                self.assertTrue(stroll(game, "b", game.exit))
                game.step(.05)
                self.assertEqual(game.result, "win")

    def test_one_fuse_at_a_time_and_it_drops_when_caught(self):
        game = calm(1, 2)
        a = game.players["a"]
        a.x, a.y = game.fuses[1][0] + .5, game.fuses[1][1] + .5
        game.step(.01)
        self.assertEqual((a.carry, game.fuse_state[1]), (1, 1))
        a.x, a.y = game.fuses[2][0] + .5, game.fuses[2][1] + .5
        game.step(.01)
        self.assertEqual(game.fuse_state[2], 0)
        game._fall("a", Ghost((1, 1)))
        self.assertEqual((a.carry, game.fuse_state[1], game.fuses[1]), (None, 0, a.cell))
        self.assertFalse(game.move("a", a.x, a.y, 0, False))
        self.assertFalse(any(game.doors.values()) and game.step(.01))
        game.step(.01)
        self.assertFalse(any(game.doors.values()), "倒れている間は格子が開く")

    def test_rescue_bleeding_and_both_down(self):
        game = calm(1, 3)
        game._fall("a", Ghost((1, 1)))
        for _ in range(60):
            game.step(.1)
        self.assertFalse(game.players["a"].up)            # 近くにいるだけでは助からない
        game.use("b", "help", True)
        for _ in range(35):
            game.step(.1)
        self.assertTrue(game.players["a"].up)
        game.use("b", "help", False)
        game.charms = 0
        game._fall("b", Ghost((1, 1)))
        for _ in range(int(BLEED * 10) + 5):
            game.step(.1)
        self.assertEqual(game.result, "lose")

    def test_charm_gives_one_more_chance(self):
        game = calm(1, 3)
        a, b = game.players.values()
        game.fuse_state[0], game.fuse_state[1], a.carry = 2, 1, 1
        a.x, a.y = game.exit[0] + .5, game.exit[1] + .5
        for last in (False, True):
            game._fall("a", Ghost((1, 1)))
            game._fall("b", Ghost((1, 1)))
            game.step(.1)
            self.assertEqual(game.result, "lose" if last else None)
            if not last:
                self.assertEqual((a.cell, b.cell, a.up, b.up, game.charms), (game.exit, game.start, True, True, 0))
                self.assertEqual((game.fuse_state[:2], game.fuses[1]), ([2, 0], game.exit))
                self.assertTrue(game.move("a", a.x + .05, a.y, 0, False))

    @staticmethod
    def put(p, cell):
        p.x, p.y = cell[0] + .5, cell[1] + .5

    def test_lever_shuts_the_door_from_both_sides(self):
        game = calm(1, 4)
        a, door = game.players["a"], game.levers[0]
        sides = [(door[0] + dx, door[1] + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)) if game.open_at(door[0] + dx, door[1] + dy)]
        self.assertEqual(len(sides), 2)
        for cell in sides:
            for shut in (True, False):
                self.put(a, cell)
                game.use("a", "lever")
                self.assertEqual(game.doors[door], shut)
                self.assertEqual(game.sees(sides[0][0] + .5, sides[0][1] + .5, sides[1][0] + .5, sides[1][1] + .5), not shut)
        self.put(game.players["b"], door)
        game.events = []
        game.use("a", "lever")
        self.assertEqual((game.doors[door], game.events), (False, [["stuck", "a"]]))
        self.put(a, game.start)
        self.put(game.players["b"], game.start)
        game.use("a", "lever")
        self.assertFalse(any(game.doors[d] for d in game.levers if d != door and math.dist(d, game.start) > 2))

    def test_ghosts_cannot_find_or_enter_a_hiding_room(self):
        for seed in range(6):
            game = Duo(3, random.Random(seed))
            for p, (room, entry) in zip(game.players.values(), game.hides):
                self.put(p, room)
                p.safe_until = 0
            for kind in ("wander", "statue", "listener"):          # 入口のすぐ外に集めても、入ってこない
                ghost = Ghost((2 * entry[0] - room[0], 2 * entry[1] - room[1]))
                ghost.kind = kind
                game.ghosts.append(ghost)
            for _ in range(450):
                for p in game.players.values():
                    p.running, p.moved_at = True, game.time
                game.step(1 / 15)
                self.assertTrue(all(p.up for p in game.players.values()))
                self.assertFalse({g.cell for g in game.ghosts} & {c for h in game.hides for c in h})
            self.assertEqual(game.view("a")["hid"], 1)

    def test_device_gets_you_up_alone(self):
        game = calm(1, 3)
        a, b = game.players.values()
        spot = next(i for i in game.items if i[2] == "kit")
        self.put(a, spot[:2])
        game.step(.01)
        self.assertEqual((a.kit, game.view("a")["kit"]), (True, 1))
        game._fall("a", Ghost((1, 1)))
        game._fall("b", Ghost((1, 1)))
        game.step(.1)
        self.assertEqual((a.up, b.up, game.charms), (False, False, 1))   # 装置を持つ人がいれば、まだ終わらない
        game.use("a", "help", True)
        for _ in range(int(ALONE * 10) + 1):
            game.step(.1)
        self.assertEqual((a.up, a.kit, b.up, game.charms), (True, False, False, 1))

    def test_no_more_than_two_charms(self):
        game = calm(3, 3)
        for x, y, kind in game.items:
            if kind == "charm":
                self.put(game.players["a"], (x, y))
                game.step(.01)
        self.assertEqual((game.charms, sum(left for left, i in zip(game.item_left, game.items) if i[2] == "charm")), (MOST, 1))

    def test_cameras_need_the_terminal_and_show_far_ghosts(self):
        game = calm(1, 3)
        a, eye = game.players["a"], game.cams[1]
        ghost = Ghost(eye[:2])
        ghost.kind = "statue"
        game.ghosts = [ghost]
        a.light = False
        game.use("a", "cam", 1)
        self.assertEqual(game.view("a")["g"], [])
        a.tab = True
        for bad in (True, 99, -5, None, "1", 1.5):
            game.use("a", "cam", bad)
            self.assertEqual(a.cam, -1)
        game.use("a", "cam", 1)
        self.assertEqual(len(game.view("a")["g"]), 1)
        self.assertEqual(game.view("b")["g"], [])
        game._fall("a", Ghost((1, 1)))
        self.assertEqual(a.cam, -1)

    def test_ghosts_always_go_far_away(self):
        """砕けた石像も、捕まえた幽霊も、2人のそばや隠れ部屋には出てこない"""
        for seed in range(60):
            game = Duo(seed % 3 + 1, random.Random(seed))
            halls = [c for c in game.distances(game.start) if c[0] % 2 and c[1] % 2]
            for p in game.players.values():
                self.put(p, game.rng.choice(halls))
            for ghost in game.ghosts:
                self.put(ghost, game.players["a"].cell)
                ghost.home = ghost.cell                   # 巣のすぐそばで砕いた場合
                game._banish(ghost)
                steps = min(game.distances(p.cell).get(ghost.cell, 99) for p in game.players.values())
                self.assertGreater(steps, 8, seed)        # 石像が気づくのは8歩まで
                self.assertNotIn(ghost.cell, [h[0] for h in game.hides] + [g[1] for g in game.gates])

    def test_statue_moves_only_when_unwatched(self):
        game = calm(1, 5)
        far = game.distances(game.start)
        spot = next(c for c, d in far.items() if d == 2)
        statue = Ghost(spot)
        statue.kind = "statue"
        game.charms = 0
        game.ghosts = [statue]
        for p in game.players.values():
            p.safe_until = 0
            p.angle = math.atan2(statue.y - p.y, statue.x - p.x)
        if game.sees(1.5, 1.5, statue.x, statue.y):
            for _ in range(30):
                game.step(1 / 15)
            self.assertEqual(statue.cell, spot)
                                                          # 照らし続けると、巣で砕いても遠くへ飛ぶ
            for _ in range(70):
                game.step(1 / 15)
            self.assertIn(["crumble", ""], game.events)
            self.assertGreater(far[statue.home], 8)
            self.assertTrue(all(p.up for p in game.players.values()))
            statue.home = spot
            statue.reset()
        for p in game.players.values():
            p.light = False
        for _ in range(40):
            game.step(1 / 15)
        self.assertTrue(any(not p.up for p in game.players.values()))

    def test_listener_ignores_walking_but_hears_running(self):
        game = calm(1, 6)
        far = game.distances(game.start)
        listener = Ghost(next(c for c, d in far.items() if d == 8))
        listener.kind = "listener"
        game.ghosts = [listener]
        for p in game.players.values():
            p.safe_until = 0
        game.step(.05)
        self.assertEqual(listener.mode, "wander")
        game.players["a"].running, game.players["a"].moved_at = True, game.time
        game.step(.05)
        self.assertEqual(listener.mode, "chase")

    def test_battery_light_chalk_and_view(self):
        game = calm(2, 7)
        for _ in range(100):
            game.step(.1)
        self.assertLess(game.players["a"].battery, 96)
        before = game.players["b"].battery
        game.use("b", "light")
        game.step(1)
        self.assertEqual(game.players["b"].battery, before)
        for _ in range(3):
            game.use("a", "chalk")
        self.assertEqual(len(game.chalks), 1)             # 同じ場所には1つだけ
        game.use("a", "call")
        self.assertEqual(game.view("b")["mate"][6], 1)
        self.assertEqual(game.view("a")["mate"][3], 0)    # bは灯りを消している

    def test_ghosts_stay_in_the_corridors(self):
        for seed in range(10):
            game = Duo(3, random.Random(seed))
            self.assertEqual(len(game.ghosts), 4)
            for _ in range(200):
                game.step(1 / 15)
                for g in game.ghosts:
                    self.assertFalse(game.grid[int(g.y)][int(g.x)])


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

    async def test_duo_room(self):
        a, joined = await self.join("duo")
        code = joined["room"]
        self.assertEqual(joined["role"], "a")
        self.assertIn("もう一方", (await self.join("op", code))[1]["m"])
        b, second = await self.join("duo", code)
        self.assertEqual(second["role"], "b")
        self.assertIn("いっぱい", (await self.join("duo", code))[1]["m"])
        await a.send_json({"t": "start"})
        self.assertEqual((await self.until(b, "map"))["side"], "b")
        await b.send_json({"t": "use", "k": "light"})
        for junk in ({"t": "use"}, {"t": "use", "k": 5}, {"t": "move"}, {"t": "act", "k": "door"}):
            await b.send_json(junk)
        for _ in range(6):
            state = await self.until(a, "s")
        self.assertEqual(state["mate"][3], 0)

    async def test_pages(self):
        for path in ("/", "/play", "/op", "/duo", "/net.js", "/explore.js", "/world.js"):
            async with self.session.get(self.url + path) as r:
                self.assertEqual(r.status, 200, path)


if __name__ == "__main__":
    unittest.main()
