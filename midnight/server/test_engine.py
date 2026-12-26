"""web/engine.js（ブラウザだけで動く版）が duo.py と同じ動きをするか照合する。Node.js が必要。"""
import json
import math
import os
import random
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from duo import Duo  # noqa: E402

WEB = os.path.join(os.path.dirname(HERE), "web")
REPLAY = r"""
const Duo = require(process.argv[1]), games = JSON.parse(require('fs').readFileSync(0, 'utf8')), out = [];
for (const s of games) {
  const g = new Duo(s.night, () => 0);
  Object.assign(g, { grid: s.grid, gates: s.gates, shut: s.gates.map(() => true), fuses: s.fuses, fuseState: s.fuses.map(() => 0), cells: s.cells,
    cellLeft: s.cells.map(() => true), exit: s.exit, box: s.box, need: s.need,
    doors: s.doors, closed: s.doors.map(() => false), hides: s.hides, items: s.items, itemLeft: s.items.map(() => true), cams: s.cams, lamps: s.lamps, ghosts: s.ghosts.map(v => new Duo.Ghost(v[0], v[1])) });
  out.push(s.script.map(turn => { for (const [k, ...v] of turn) if (k === 'put') Object.assign(g.players[v[0]], { x: v[1], y: v[2] }); else g[k](...v); g.step(.1); const e = g.events; g.events = []; return [g.result, e, g.view('a'), g.view('b')]; }));
}
console.log(JSON.stringify(out));
"""
BUILD = r"""
const Duo = require(process.argv[1]); let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, out = [];
for (const night of [1, 2, 3]) for (let i = 0; i < 40; i++) { const g = new Duo(night, rnd); out.push(Object.assign(g.map(), { rooms: g.gates.map(v => v[1]), fuses: g.fuses, ghosts: g.ghosts.map(v => [v.home, v.kind]) })); }
console.log(JSON.stringify(out));
"""


def node(code, data=None):
    done = subprocess.run(["node", "-e", code, os.path.join(WEB, "engine.js")], input=json.dumps(data), capture_output=True, encoding="utf-8")
    if done.returncode:
        raise AssertionError(done.stderr[-2000:])
    return json.loads(done.stdout)


class First(random.Random):
    """迷ったら必ず最初の選択肢を選ぶ。2つの版の動きをそろえるため。"""
    def choice(self, seq):
        return seq[0]


class Engine(unittest.TestCase):
    def close(self, a, b, where):
        if isinstance(a, (list, tuple)):
            self.assertEqual(len(a), len(b), where)
            for x, y in zip(a, b):
                self.close(x, y, where)
        elif isinstance(a, dict):
            self.assertEqual(a.keys(), b.keys(), where)
            for k in a:
                self.close(a[k], b[k], where + (k,))
        elif isinstance(a, float) or isinstance(b, float):
            self.assertLess(abs(a - b), .0111 if where[-1] in ("mate", "near", "down") else .101 if where[-1] in ("bat", "time") else .0011, where)
        else:
            self.assertEqual(a, b, where)

    def test_same_as_python(self):
        games, want, seen = [], [], set()
        for seed in range(12):
            game, rng, script, states = Duo(seed % 3 + 1, random.Random(seed)), random.Random(seed + 99), [], []
            start = dict(night=game.night, grid=game.grid, gates=game.gates, fuses=list(game.fuses), cells=game.cells, exit=game.exit,
                         box=game.box, need=game.need, doors=game.levers, hides=game.hides, items=game.items, cams=game.cams, lamps=game.lamps, ghosts=[(g.home, g.kind) for g in game.ghosts])
            game.rng = First()
            spots = [(x, y) for y in range(game.size) for x in range(game.size) if not game.grid[y][x]]
            for turn in range(500):
                acts = []
                for side, p in game.players.items():
                    mate = game.players["b" if side == "a" else "a"]
                    helping = p.up and not mate.up and seed % 2 == 0      # 半分の試合では、必ず助けに行く
                    if helping and not p.helping:
                        p.x, p.y = mate.x, mate.y
                        game.use(side, "help", True)
                        acts += [["put", side, p.x, p.y], ["use", side, "help", True]]
                    elif rng.random() < .03:       # ときどき、仕掛けのある場所や幽霊のそばへ飛ばす
                        near = [g.cell for g in game.ghosts]
                        spot = rng.choice([rng.choice(spots), rng.choice(near), rng.choice(game.gates)[2], game.box, game.exit, rng.choice(game.fuses),
                                           rng.choice(rng.choice(game.hides)), rng.choice(game.levers), rng.choice(game.items)[:2]])
                        if game.open_at(*spot) and p.up:
                            p.x, p.y = spot[0] + .5, spot[1] + .5
                            acts.append(["put", side, p.x, p.y])
                    if not helping and rng.random() < .15:
                        what, on = rng.choice(["light", "help", "help", "help", "chalk", "call", "lever", "lever", "cam"]), rng.random() < .85
                        if what == "cam":
                            on = rng.choice([-1, 0, 1, 2, 99, True, None, 1.5])
                        game.use(side, what, on)
                        acts.append(["use", side, what, on])
                    way, far = rng.random() * 6.3, rng.choice([0, .1, .19, .3]) * (not helping)
                    args = [side, p.x + math.cos(way) * far, p.y + math.sin(way) * far, round(way - 1, 3), far > .2]
                    game.move(*args)
                    acts.append(["move", *args])
                game.step(.1)
                seen.update(e[0] for e in game.events)
                states.append([game.result, game.events, game.view("a"), game.view("b")])
                game.events = []
                script.append(acts)
            games.append(dict(start, script=script))
            want.append(states)
        for n, (a, b) in enumerate(zip(want, node(REPLAY, games))):
            for turn, (x, y) in enumerate(zip(a, b)):
                self.close(json.loads(json.dumps(x)), y, (n, turn))
        self.assertGreaterEqual(seen, {"call", "chalk", "fuse", "power", "gate", "down", "rescued", "chase", "charm", "door", "stuck", "kit", "tab", "amulet", "selfup"})

    def test_buildings_can_be_finished(self):
        """JS版が作った建物で、格子の外がすべてつながり、部屋にはスイッチを踏めば入れる"""
        for m in node(BUILD):
            n, grid = m["n"], m["grid"]
            wall = {(i % n, i // n) for i, v in enumerate(grid) if v == "1"}

            def reach(closed):
                found, todo = {(1, 1)}, [(1, 1)]
                for x, y in todo:
                    for c in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                        if c not in found and c not in wall and c not in closed:
                            found.add(c)
                            todo.append(c)
                return found
            gates, rooms = [tuple(g) for g in m["gates"]], [tuple(r) for r in m["rooms"]]
            out = reach(set(gates))
            self.assertEqual(len(gates), m["night"])
            self.assertEqual(len(m["fuses"]), m["need"])
            self.assertEqual(len({tuple(f) for f in m["fuses"]}), m["need"])
            for spot in [m["exit"], m["box"], *m["plates"], *m["cells"], *m["doors"], *m["lamps"], *(c[:2] for c in m["cams"]), *(i[:2] for i in m["items"]), *(g[0] for g in m["ghosts"]), *m["fuses"][len(rooms):]]:
                self.assertIn(tuple(spot), out)
            self.assertGreaterEqual(len(m["hides"]), 4, "隠れ部屋が少ない")
            self.assertGreaterEqual(len(m["doors"]), 8, "扉が少ない")
            used = [*map(tuple, m["fuses"]), *map(tuple, m["cells"]), *(tuple(i[:2]) for i in m["items"]), *map(tuple, m["plates"]), tuple(m["box"]), tuple(m["exit"]), (1, 1)]
            self.assertEqual(len(used), len(set(used)), "同じ場所に2つ置いた")
            for room, entry in m["hides"]:
                self.assertIn(tuple(room), out)
                self.assertNotIn(tuple(room), reach(set(gates) | {tuple(entry)}))   # 入口は1つだけ
                self.assertNotIn(tuple(room), used + [tuple(g[0]) for g in m["ghosts"]])
                self.assertNotIn(tuple(entry), map(tuple, m["doors"]))
            for gate, room in zip(gates, rooms):
                self.assertNotIn(room, out)
                self.assertIn(room, reach(set(gates) - {gate}))


if __name__ == "__main__":
    unittest.main()
