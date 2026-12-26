"""真夜中オペレーターのルール。通信のことは知らず、時間を進める step() と操作だけを持つ。

探検者は迷路の中を歩き、ヒューズ3個を集めて出口へ向かう。地図は見えない。
オペレーターは地図とレーダーを見て、電力を使って助ける。
"""
import math
from collections import deque

WALK, RUN = 1.9, 3.2          # 探検者の速さ（1秒に進むマス）
RADIUS = 0.2                  # 探検者の体の半径
SWEEP = 1.6                   # レーダーが幽霊の位置を更新する間隔（秒）
COST = {"door": 8, "light": 20, "lure": 35, "mark": 0}
LIVES = 3
NIGHTS = 3
AROUND = ((1, 0), (0, 1), (-1, 0), (0, -1))


class Ghost:
    def __init__(self, cell):
        self.home = cell
        self.reset()

    def reset(self):
        self.x, self.y = self.home[0] + .5, self.home[1] + .5
        self.mode, self.until, self.gaze = "wander", 0.0, 0.0
        self.next, self.came = None, None

    @property
    def cell(self):
        return int(self.x), int(self.y)


class Game:
    def __init__(self, night, rng):
        self.night, self.rng = night, rng
        self.size = 13 + night * 2
        self.time, self.events, self.result = 0.0, [], None
        self._build()
        self.x, self.y = self.start[0] + .5, self.start[1] + .5
        self.angle, self.running, self.moved_at = 0.0, False, 0.0
        self.lives, self.safe_until = LIVES, 5.0
        self.power, self.lights, self.lure, self.mark = 100.0, [], None, None
        self.swept_at, self.blips = -SWEEP, []

    # ------------------------------------------------------------ 迷路

    def _maze(self):
        n, rng = self.size, self.rng
        self.grid = [[1] * n for _ in range(n)]
        self.start = (1, 1)
        self.grid[1][1] = 0
        stack = [self.start]
        while stack:
            x, y = stack[-1]
            ways = [(dx, dy) for dx, dy in AROUND
                    if 0 < x + dx * 2 < n and 0 < y + dy * 2 < n and self.grid[y + dy * 2][x + dx * 2]]
            if not ways:
                stack.pop()
                continue
            dx, dy = rng.choice(ways)
            self.grid[y + dy][x + dx] = self.grid[y + dy * 2][x + dx * 2] = 0
            stack.append((x + dx * 2, y + dy * 2))
        # 行き止まりばかりだと幽霊から逃げられないので、壁を少し抜いて回り道を作る
        for y in range(1, n - 1):
            for x in range(1, n - 1):
                if (x + y) % 2 and self.grid[y][x] and rng.random() < .16:
                    self.grid[y][x] = 0

    def _build(self):
        self._maze()
        n, rng = self.size, self.rng
        self.doors = {}
        far = self.distances(self.start)
        cells = [c for c in far if c[0] % 2 and c[1] % 2 and c != self.start]
        self.exit = max(cells, key=lambda c: (far[c], c))
        self.fuses = []
        for _ in range(3):   # 入口・出口・ほかのヒューズから離れた場所を選ぶ
            taken = [self.start, self.exit] + self.fuses
            free = [c for c in cells if c not in taken]
            rng.shuffle(free)
            self.fuses.append(max(free, key=lambda c: min(abs(c[0] - t[0]) + abs(c[1] - t[1]) for t in taken)))
        self.taken = [False] * 3

        spots = [(x, y) for y in range(1, n - 1) for x in range(1, n - 1)
                 if (x + y) % 2 and not self.grid[y][x] and far[x, y] > 2]
        rng.shuffle(spots)
        for spot in spots:
            if len(self.doors) < 5 + self.night * 2 and \
                    all(abs(spot[0] - d[0]) + abs(spot[1] - d[1]) > 3 for d in self.doors):
                self.doors[spot] = False   # False=開いている
        deep = sorted(cells, key=lambda c: -far[c])[:len(cells) // 2]
        self.ghosts = [Ghost(c) for c in rng.sample(deep, self.night)]

    def open_at(self, x, y):
        return 0 <= x < self.size and 0 <= y < self.size and not self.grid[y][x] and not self.doors.get((x, y))

    def pass_at(self, x, y):
        """幽霊が通れるか"""
        return self.open_at(x, y)

    def distances(self, goal):
        """goalまでの歩数。閉じた扉は通れない。"""
        found, queue = {goal: 0}, deque([goal])
        while queue:
            x, y = queue.popleft()
            for dx, dy in AROUND:
                c = (x + dx, y + dy)
                if c not in found and self.open_at(*c):
                    found[c] = found[x, y] + 1
                    queue.append(c)
        return found

    def fits(self, x, y):
        return all(self.open_at(int(x + dx), int(y + dy))
                   for dx in (-RADIUS, RADIUS) for dy in (-RADIUS, RADIUS))

    def sees(self, x, y, tx, ty):
        steps = int(math.hypot(tx - x, ty - y) * 8) + 1
        return all(self.open_at(int(x + (tx - x) * i / steps), int(y + (ty - y) * i / steps))
                   for i in range(steps + 1))

    # ------------------------------------------------------------ 探検者の操作

    def move(self, x, y, angle, running):
        """画面側で動いた結果を受け取る。速すぎる移動や壁抜けなら False を返し、動かさない。"""
        if self.result or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (x, y, angle)):
            return False
        spent = min(self.time - self.moved_at, .6)
        far = math.hypot(x - self.x, y - self.y)
        if far > RUN * 1.4 * spent + .12 or not self.fits(x, y) or \
                not self.fits((x + self.x) / 2, (y + self.y) / 2):
            self.moved_at = self.time
            return False
        self.running = bool(running) and far > .02
        self.x, self.y, self.angle, self.moved_at = x, y, angle % (2 * math.pi), self.time
        return True

    # ------------------------------------------------------------ オペレーターの操作

    def act(self, kind, x, y):
        """できなければ理由を返す。"""
        if self.result or kind not in COST or not isinstance(x, int) or not isinstance(y, int):
            return "今はできません"
        if self.power < COST[kind]:
            return "電力が足りません"
        cell = (x, y)
        if kind == "door":
            if cell not in self.doors:
                return "そこに扉はありません"
            if not self.doors[cell] and (cell == (int(self.x), int(self.y)) or not self._clear(cell)):
                return "何かが挟まっていて閉まりません"
            self.doors[cell] = not self.doors[cell]
            self.events.append("door")
        elif not (0 <= x < self.size and 0 <= y < self.size) or self.grid[y][x]:
            return "通路を選んでください"
        elif kind == "light":
            self.lights = self.lights[-2:] + [(x, y, self.time + 7)]
        elif kind == "lure":
            self.lure = (x, y, self.time + 7)
            self.events.append("lure")
        else:
            self.mark = None if self.mark == cell else cell
        self.power -= COST[kind]
        return None

    def _clear(self, cell):
        near = abs(self.x - cell[0] - .5) > .5 + RADIUS or abs(self.y - cell[1] - .5) > .5 + RADIUS
        return near and all(abs(g.x - cell[0] - .5) > .7 or abs(g.y - cell[1] - .5) > .7 for g in self.ghosts)

    # ------------------------------------------------------------ 時間を進める

    def step(self, dt):
        if self.result:
            return
        self.time += dt
        self.power = min(100.0, self.power + 5 * dt)
        self.lights = [l for l in self.lights if l[2] > self.time]
        if self.lure and self.lure[2] <= self.time:
            self.lure = None
        if self.time - self.moved_at > .5:
            self.running = False

        here = (int(self.x), int(self.y))
        for i, fuse in enumerate(self.fuses):
            if not self.taken[i] and here == fuse:
                self.taken[i] = True
                self.events.append("fuse")
        if all(self.taken) and here == self.exit:
            self.result = "win"
            return

        to_player = self.distances(here)
        to_lure = self.distances(self.lure[:2]) if self.lure else {}
        for ghost in self.ghosts:
            self._move_ghost(ghost, dt, to_player, to_lure)
            if self.time > self.safe_until and math.hypot(ghost.x - self.x, ghost.y - self.y) < .55:
                self._caught()
                break
        if self.time - self.swept_at >= SWEEP:
            self.swept_at = self.time
            self.blips = [(g.x, g.y, g.mode == "chase") for g in self.ghosts]

    def _caught(self):
        self.lives -= 1
        self.events.append("caught")
        if self.lives <= 0:
            self.result = "lose"
            return
        self.x, self.y = self.start[0] + .5, self.start[1] + .5
        self.safe_until = self.time + 5
        self.running = False
        for ghost in self.ghosts:
            ghost.reset()

    def _move_ghost(self, g, dt, to_player, to_lure):
        far = math.hypot(g.x - self.x, g.y - self.y)
        seen = far < 6.5 and self.sees(g.x, g.y, self.x, self.y)
        heard = self.running and to_player.get(g.cell, 99) <= 7
        if self.time < self.safe_until:
            seen = heard = False
        if to_lure.get(g.cell, 99) <= 14 and not (seen and far < 2.5):
            g.mode = "lure"
        elif seen or heard:
            if g.mode != "chase":
                self.events.append("chase")
            g.mode, g.until = "chase", self.time + 3.5
        elif g.mode == "lure" or g.mode == "chase" and self.time > g.until:
            g.mode = "wander"

        speed = 2.1 + .2 * self.night if g.mode == "chase" else 1.8 if g.mode == "lure" else 1.0 + .15 * self.night
        self._advance(g, speed * dt, to_player if g.mode == "chase" else to_lure if g.mode == "lure" else None)

    def _advance(self, g, left, goal):
        """left マス分だけ進める。goal は目的地までの歩数の表で、なければさまよう。"""
        while left > 0:
            if g.next and not self.pass_at(*g.next):
                g.next = None   # 目の前で扉が閉まったので、引き返す
            if not g.next:
                g.next = self._choose(g, goal)
            dx, dy = g.next[0] + .5 - g.x, g.next[1] + .5 - g.y
            way = math.hypot(dx, dy)
            if way <= left:
                g.x, g.y, left = g.next[0] + .5, g.next[1] + .5, left - way
                g.next = None
                if way < 1e-9:
                    break
            else:
                g.x, g.y, left = g.x + dx / way * left, g.y + dy / way * left, 0

    def _choose(self, g, goal):
        """次に進むマス。追う相手への道があれば近づき、なければ来た方向を避けてさまよう。"""
        cell = g.cell
        ways = [(cell[0] + dx, cell[1] + dy) for dx, dy in AROUND if self.pass_at(cell[0] + dx, cell[1] + dy)]
        if goal is not None and cell in goal:
            ways = [w for w in ways if goal[w] < goal[cell]] or [cell]
        elif len(ways) > 1 and g.came in ways:
            ways.remove(g.came)
        g.came = cell
        return self.rng.choice(ways) if ways else cell

    # ------------------------------------------------------------ 画面に送る内容

    def map(self):
        return {"n": self.size, "grid": "".join(str(v) for row in self.grid for v in row),
                "doors": list(self.doors), "fuses": self.fuses, "exit": self.exit, "night": self.night,
                "x": self.x, "y": self.y}

    def _common(self):
        return {"d": [int(v) for v in self.doors.values()], "f": [int(v) for v in self.taken],
                "life": self.lives, "l": [l[:2] for l in self.lights], "m": self.mark,
                "time": round(self.time, 1)}

    def view_explorer(self):
        """遠くの幽霊の位置は送らない（画面側で覗き見できないようにするため）。"""
        near = [(math.hypot(g.x - self.x, g.y - self.y), g) for g in self.ghosts]
        return dict(self._common(), near=round(min(d for d, _ in near), 2),
                    g=[[round(g.x, 3), round(g.y, 3), int(g.mode == "chase")] for d, g in near if d < 9],
                    safe=self.time < self.safe_until)

    def view_operator(self):
        return dict(self._common(), x=round(self.x, 2), y=round(self.y, 2), a=round(self.angle, 2),
                    run=self.running, p=int(self.power), u=self.lure[:2] if self.lure else None,
                    g=[[round(x, 1), round(y, 1), int(c)] for x, y, c in self.blips],
                    age=round(self.time - self.swept_at, 2))
