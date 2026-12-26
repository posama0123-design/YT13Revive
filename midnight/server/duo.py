"""真夜中オペレーター2「ふたりの探検者」のルール。迷路と幽霊の歩き方は game.py と共通。

ブラウザだけで動く版の web/engine.js も同じ内容なので、変えるときは両方を直す（test_engine.py で照合）。

2人とも暗闇を歩く。ヒューズを1個ずつ配電盤まで運び、全部そろったら2人で出口へ行く。
鉄格子は、床のスイッチに誰かが乗っている間だけ開く。捕まると倒れ、相棒に助けてもらうか、
拾った装置を使うまで動けない。助けが間に合わないと、お守りを1つ使ってその場で生き返る。お守りがなければ、その夜は終わり。
幽霊からは、レバーで扉を閉めるか、隠れ部屋に入って逃げる。端末を拾うと、監視カメラの映像を見られる。
"""
import math

from game import AROUND, RADIUS, RUN, Game, Ghost

SIDES = ("a", "b")
DRAIN = .45            # 懐中電灯が1秒に使う電池（満タンは100）
CELL = 45              # 落ちている電池1本で戻る量
RESCUE = 2.5           # 助け起こすのにかかる秒数
ALONE = 4.0            # 装置で、自分で起き上がるのにかかる秒数
STATUE = 2.5           # 石像の速さ。歩くより速く、走るより遅い
CRUMBLE = 6.0          # 石像を照らし続けて、砕けるまでの秒数
AWAY = 10              # 幽霊を飛ばす先の、2人からの最低の歩数
BLEED = 60.0           # 倒れてから、助けが間に合う秒数
CHARMS, MOST = 1, 2    # 最初に持っているお守りと、持てる数（2人の合計）
REACH = 1.4            # レバーに手が届く距離
CHALKS = 14            # 床に残せる矢印の数（2人の合計。超えると古いものから消える）
# 夜ごとの幽霊: さまよう霊 / 石像 / 聞き耳
HAUNT = {1: ("wander", "statue"), 2: ("wander", "statue", "listener"), 3: ("wander", "wander", "statue", "listener")}


class Player:
    def __init__(self, x, y):
        self.x, self.y, self.angle = x, y, 0.0
        self.running, self.moved_at = False, 0.0
        self.light, self.battery = True, 100.0
        self.carry = None              # 持っているヒューズの番号
        self.down_at, self.rescue = None, 0.0
        self.helping, self.safe_until = False, 6.0
        self.kit, self.tab, self.cam = False, False, -1   # 起き上がり装置、端末、見ているカメラ

    @property
    def cell(self):
        return int(self.x), int(self.y)

    @property
    def up(self):
        return self.down_at is None

    @property
    def shining(self):
        return self.up and self.light and self.battery > 0


class Duo(Game):
    def __init__(self, night, rng):
        self.night, self.rng = night, rng
        self.size = 17 + night * 2
        self.time, self.events, self.result = 0.0, [], None
        self._build()
        self.players = {side: Player(self.start[0] + .5, self.start[1] + .5) for side in SIDES}
        self.chalks, self.pings = [], {}
        self.charms = CHARMS

    # ------------------------------------------------------------ 建物

    def _build(self):
        self._maze()
        self.doors = {}
        rng, far = self.rng, self.distances(self.start)
        cells = [c for c in far if c[0] % 2 and c[1] % 2 and c != self.start]
        self.exit = max(cells, key=lambda c: (far[c], c))
        self.box = min((c for c in cells if far[c] >= 2), key=lambda c: (far[c], c))
        free = [c for c in cells if c not in (self.exit, self.box)]
        rng.shuffle(free)

        # 行き止まりの小部屋に鉄格子を付け、中にヒューズを置く。スイッチは少し離れた場所にある
        self.gates = []                # (格子のマス, 小部屋のマス, スイッチのマス)
        for room in free[:]:
            # 格子を数えずに見る。格子の奥に別の格子があると、2人では開けられなくなる
            ways = [(room[0] + dx, room[1] + dy) for dx, dy in AROUND if not self.grid[room[1] + dy][room[0] + dx]]
            if len(self.gates) == self.night or room not in free or len(ways) != 1 or far[room] < 5:
                continue
            gate = ways[0]
            self.doors[gate] = True
            reach = self.distances(self.start)
            used = [g[2] for g in self.gates]
            near = self.distances((2 * gate[0] - room[0], 2 * gate[1] - room[1]))
            plates = [c for c in free if c in reach and 4 <= near.get(c, 99) <= 11 and c not in used and c != room]
            if len(reach) < len(far) - 2 * (len(self.gates) + 1) or not plates:
                del self.doors[gate]
                continue
            plate = rng.choice(plates)
            self.gates.append((gate, room, plate))
            free.remove(room)
            free.remove(plate)
        rooms = [g[1] for g in self.gates]

        def apart(cells, others):
            return max(cells, key=lambda c: min(abs(c[0] - t[0]) + abs(c[1] - t[1]) for t in others))

        # 隠れ部屋: 行き止まりの部屋と、その入口。幽霊は入口を通れず、中も見えない
        self.hides = []
        while len(self.hides) < 3 + self.night:
            nooks = [c for c in free if len(self._ways(c)) == 1]
            if not nooks:
                if self._wall_up(free):
                    continue
                break
            room = apart(nooks, [self.start] + [h[0] for h in self.hides])
            way = next((dx, dy) for dx, dy in AROUND if not self.grid[room[1] + dy][room[0] + dx])
            self.hides.append((room, (room[0] + way[0], room[1] + way[1])))
            free.remove(room)
        nooks, entries = [h[0] for h in self.hides], [h[1] for h in self.hides]
        fronts = [(2 * d[0] - r[0], 2 * d[1] - r[1]) for r, d in self.hides]

        # 扉: 部屋と部屋の間。両側のレバーで開け閉めする
        spots = [(x, y) for y in range(1, self.size) for x in range(1, self.size)
                 if (x + y) % 2 and x + y > 3 and not self.grid[y][x] and (x, y) not in self.doors and (x, y) not in entries]
        rng.shuffle(spots)
        self.levers = []               # 扉のマス。開け閉めの状態は、鉄格子と同じ doors に入れる
        for spot in spots:
            if len(self.levers) < 7 + 3 * self.night and all(abs(spot[0] - d[0]) + abs(spot[1] - d[1]) > 2 for d in self.levers):
                self.levers.append(spot)
        self.doors.update((d, False) for d in self.levers)

        self.need = 2 + self.night
        self.fuses = rooms[:]
        while len(self.fuses) < self.need:   # 残りは、互いに離れた場所へ
            spot = apart(free, [self.start, self.box] + self.fuses)
            self.fuses.append(spot)
            free.remove(spot)
        self.fuse_state = [0] * self.need     # 0=床にある 1=誰かが持っている 2=配電盤に入った
        kinds = ["tab", "tab", "kit", "kit", "charm", "charm"] + ["kit"] * (self.night - 1)
        self.items = [(*c, kind) for c, kind in zip(free, kinds)]
        self.item_left = [True] * len(self.items)
        self.cells = free[len(kinds):][:7 + self.night * 2]
        self.cell_left = [True] * len(self.cells)
        halls = [c for c in cells if c not in rooms and c not in nooks]
        # 監視カメラは、いちばん見通しのいい向きに付ける。天井の灯りは、大事な場所と、残りはまんべんなく
        self.cams = []
        for c in (self.box, self.exit):         # 配電盤と出口は、隣の部屋から映す
            for i, (dx, dy) in enumerate(AROUND):
                side = c[0] + dx, c[1] + dy
                if self.pass_at(*side) and all(g[0] != side for g in self.gates):
                    self.cams.append((c[0] + dx * 2, c[1] + dy * 2, (i + 2) % 4))
                    break
        while len(self.cams) < 3 + self.night:
            c = apart(halls, [self.box, self.exit] + self.cams)
            self.cams.append((*c, max(range(4), key=lambda i: self._view_length(c, AROUND[i]))))
        self.lamps = [self.start, self.box, self.exit]
        self.lamps += [c for c in dict.fromkeys(fronts) if c not in self.lamps]
        while len(self.lamps) < self.size ** 2 // 20:
            self.lamps.append(apart(halls, self.lamps))
        deep = sorted(halls, key=lambda c: -far[c])[:len(cells) // 2]
        self.ghosts = []
        for kind, home in zip(HAUNT[self.night], rng.sample(deep, len(HAUNT[self.night]))):
            ghost = Ghost(home)
            ghost.kind = kind
            self.ghosts.append(ghost)

    def _ways(self, c):
        """部屋cから、壁のない隣のマス"""
        return [(c[0] + dx, c[1] + dy) for dx, dy in AROUND if not self.grid[c[1] + dy][c[0] + dx]]

    def _wall_up(self, free):
        """行き止まりが足りないとき、回り道の1か所を壁でふさいで作る。ほかの場所へ行けなくなるなら戻す"""
        for c in free:
            ways = self._ways(c)
            if len(ways) != 2 or any(w in self.doors or any(h[1] == w for h in self.hides) for w in ways):
                continue
            for x, y in ways:
                before = len(self.distances(self.start))
                self.grid[y][x] = 1
                if len(self.distances(self.start)) == before - 1:
                    return True
                self.grid[y][x] = 0
        return False

    def _view_length(self, c, way):
        k = 0
        while not self.grid[c[1] + way[1] * (k + 1)][c[0] + way[0] * (k + 1)]:
            k += 1
        return k

    def pass_at(self, x, y):
        """幽霊が通れるか、向こうが見えるか。隠れ部屋の入口は、開いていても通さない"""
        return self.open_at(x, y) and all(h[1] != (x, y) for h in self.hides)

    def hidden(self, p):
        return any(p.cell in h for h in self.hides)

    def sees(self, x, y, tx, ty):
        steps = int(math.hypot(tx - x, ty - y) * 8) + 1
        return all(self.pass_at(int(x + (tx - x) * i / steps), int(y + (ty - y) * i / steps)) for i in range(steps + 1))

    # ------------------------------------------------------------ 探検者の操作

    def move(self, side, x, y, angle, running):
        p = self.players[side]
        if self.result or not p.up or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (x, y, angle)):
            return False
        spent, far = min(self.time - p.moved_at, .6), math.hypot(x - p.x, y - p.y)
        p.moved_at = self.time
        if far > RUN * 1.4 * spent + .12 or not self.fits(x, y) or not self.fits((x + p.x) / 2, (y + p.y) / 2):
            return False
        p.running = bool(running) and far > .02
        p.x, p.y, p.angle = x, y, angle % (2 * math.pi)
        return True

    def use(self, side, what, on=True):
        """灯り、助け起こす、矢印、呼ぶ、レバー、監視カメラ"""
        p = self.players[side]
        if self.result:
            return
        if what == "call":             # 倒れていても呼べる
            self.pings[side] = self.time + 4
            self.events.append(["call", side])
        elif what == "help":           # 倒れているときは、装置で自分を起こす
            p.helping = bool(on)
        elif not p.up:
            return
        elif what == "light":
            p.light = not p.light
        elif what == "cam":
            p.cam = on if p.tab and type(on) is int and 0 <= on < len(self.cams) else -1
        elif what == "lever":
            door = min(self.levers, key=lambda d: math.hypot(d[0] + .5 - p.x, d[1] + .5 - p.y), default=None)
            if door is None or math.hypot(door[0] + .5 - p.x, door[1] + .5 - p.y) > REACH:
                return
            if not self.doors[door] and self._blocked(door):
                self.events.append(["stuck", side])
                return
            self.doors[door] = not self.doors[door]
            self.events.append(["door", side])
        elif what == "chalk":
            self.chalks = [c for c in self.chalks if c[:2] != p.cell][-(CHALKS - 1):]
            self.chalks.append((*p.cell, round(p.angle / (math.pi / 2)) % 4))
            self.events.append(["chalk", side])

    def _blocked(self, cell):
        return any(abs(m.x - cell[0] - .5) < .5 + RADIUS and abs(m.y - cell[1] - .5) < .5 + RADIUS
                   for m in list(self.players.values()) + self.ghosts)

    # ------------------------------------------------------------ 時間を進める

    def step(self, dt):
        if self.result:
            return
        self.time += dt
        for side, p in self.players.items():
            if self.time - p.moved_at > .5:
                p.running = False
            if p.shining:
                p.battery = max(0.0, p.battery - DRAIN * dt)
            if p.up:
                self._pick_up(side, p)
        self._gates()
        self._rescue(dt)
        if self.result:
            return
        a, b = self.players.values()
        if all(s == 2 for s in self.fuse_state) and a.up and b.up and a.cell == b.cell == self.exit:
            self.result = "win"
            return
        ways = {side: self.distances(p.cell) for side, p in self.players.items() if p.up}
        for ghost in self.ghosts:
            self._haunt(ghost, dt, ways)

    def _pick_up(self, side, p):
        for i, spot in enumerate(self.cells):
            if self.cell_left[i] and p.cell == spot and p.battery < 90:
                self.cell_left[i] = False
                p.battery = min(100.0, p.battery + CELL)
                self.events.append(["battery", side])
        for i, (x, y, kind) in enumerate(self.items):
            if not self.item_left[i] or p.cell != (x, y) or (self.charms >= MOST if kind == "charm" else getattr(p, kind)):
                continue
            self.item_left[i] = False
            if kind == "charm":
                self.charms += 1
            else:
                setattr(p, kind, True)
            self.events.append(["amulet" if kind == "charm" else kind, side])
        if p.carry is None:
            for i, spot in enumerate(self.fuses):
                if self.fuse_state[i] == 0 and p.cell == spot:
                    p.carry, self.fuse_state[i] = i, 1
                    self.events.append(["fuse", side])
                    break
        elif p.cell == self.box:
            self.fuse_state[p.carry], p.carry = 2, None
            self.events.append(["power", side])

    def _gates(self):
        """スイッチに乗っている間だけ開く。中に人がいるとき、誰かが倒れているときは閉じ込めない。"""
        people = list(self.players.values())
        emergency = any(not p.up for p in people)
        for gate, room, plate in self.gates:
            want = emergency or any(p.cell == plate or p.cell in (gate, room) for p in people)
            if self.doors[gate] == want and (want or not self._blocked(gate)):
                self.doors[gate] = not want
                self.events.append(["gate", ""])

    def _rescue(self, dt):
        for side, p in self.players.items():
            if p.up:
                continue
            other = self.players["b" if side == "a" else "a"]
            if other.up and other.helping and math.hypot(p.x - other.x, p.y - other.y) < 1.2:
                p.rescue += dt / RESCUE
                if p.rescue >= 1:
                    p.down_at, p.rescue, p.safe_until = None, 0.0, self.time + 5
                    p.battery = max(p.battery, 15.0)
                    self.events.append(["rescued", side])
                    continue
            elif p.kit and p.helping:
                p.rescue += dt / ALONE
                if p.rescue >= 1:
                    p.down_at, p.rescue, p.safe_until = None, 0.0, self.time + 6
                    p.kit, p.helping, p.battery = False, False, max(p.battery, 15.0)
                    self.events.append(["selfup", side])
            else:
                p.rescue = max(0.0, p.rescue - dt / RESCUE)
                if self.time - p.down_at > BLEED:
                    return self._wipe()
        if not any(p.up or p.kit for p in self.players.values()):
            self._wipe()

    def _wipe(self):
        """助けが間に合わなかった。お守りがあれば、倒れた人がその場で生き返り、幽霊は巣に戻る。"""
        if not self.charms:
            self.result = "lose"
            return
        self.charms -= 1
        for p in self.players.values():
            p.safe_until = self.time + 8
            if not p.up:
                p.down_at, p.rescue, p.helping = None, 0.0, False
                p.battery, p.moved_at = max(p.battery, 40.0), self.time
        for ghost in self.ghosts:
            self._banish(ghost)
        self.events.append(["charm", ""])

    def _drop(self, p):
        """持っていたヒューズを、その場に落とす"""
        if p.carry is not None:
            self.fuses[p.carry], self.fuse_state[p.carry], p.carry = p.cell, 0, None

    def _fall(self, side, ghost):
        p = self.players[side]
        p.down_at, p.rescue, p.running, p.helping, p.cam = self.time, 0.0, False, False, -1
        self._drop(p)
        self.events.append(["down", side])
        self._banish(ghost)            # 助けに行けるよう、捕まえた幽霊は遠くへ飛ばす

    def _banish(self, g):
        """幽霊を、2人のどちらからも遠い部屋へ飛ばす。配電盤と出口の近くも避ける"""
        near = [self.distances(p.cell) for p in self.players.values()]
        calm = [self.distances(c) for c in (self.box, self.exit)]
        closed = [h[0] for h in self.hides] + [v[1] for v in self.gates]
        spots = [(c, min(d.get(c, 99) for d in near), min(d.get(c, 99) for d in calm))
                 for y in range(1, self.size, 2) for x in range(1, self.size, 2) for c in ((x, y),) if c not in closed]
        far = [s for s in spots if s[1] >= AWAY and s[2] >= 4] or [s for s in spots if s[1] >= AWAY]
        if not far:
            most = max(s[1] for s in spots)
            far = [s for s in spots if s[1] == most]
        g.home = self.rng.choice(far)[0]
        g.reset()

    # ------------------------------------------------------------ 幽霊

    def watched(self, g):
        """誰かが懐中電灯で照らして見ているか"""
        for p in self.players.values():
            if p.shining and math.hypot(g.x - p.x, g.y - p.y) < 9:
                turn = math.atan2(g.y - p.y, g.x - p.x) - p.angle
                if math.cos(turn) > .7 and self.sees(p.x, p.y, g.x, g.y):
                    return True
        return False

    def _haunt(self, g, dt, ways):
        targets = {s: self.players[s] for s in ways if self.time > self.players[s].safe_until and self.players[s].up
                   and not self.hidden(self.players[s])}
        anger = 1 + .02 * sum(s == 2 for s in self.fuse_state)   # ヒューズが戻るほど速くなる
        before, goal, speed = g.mode, None, (.9 + .12 * self.night) * anger

        if g.kind == "statue":
            if self.watched(g):
                g.mode = "still"       # 照らし続けると砕けて、巣に戻る。一本道をふさがれても先へ進める
                g.gaze += dt
                if g.gaze > CRUMBLE:
                    self._banish(g)
                    self.events.append(["crumble", ""])
                return
            g.gaze = 0.0
            near = min(targets, key=lambda s: ways[s].get(g.cell, 99), default=None)
            if near and ways[near].get(g.cell, 99) <= 8:
                g.mode, goal, speed = "chase", ways[near], STATUE
            else:
                g.mode = "wander"
        elif g.kind == "listener":
            heard = [s for s, p in targets.items() if p.running and ways[s].get(g.cell, 99) <= 8]
            if heard:
                g.trail, g.until = min(heard, key=lambda s: ways[s][g.cell]), self.time + 3
                g.mode, g.noise = "chase", targets[g.trail].cell
            elif self.time > g.until:
                g.mode = "wander"
            if g.mode == "chase":      # 最後に音がした場所へ向かう。着いても聞こえなければあきらめる
                goal, speed = self.distances(g.noise), 2.2 * anger
        else:
            found = []
            for s, p in targets.items():
                far = math.hypot(g.x - p.x, g.y - p.y)
                if far < (6 if p.shining else 2.2) and self.sees(g.x, g.y, p.x, p.y) or \
                        p.running and ways[s].get(g.cell, 99) <= 7:
                    found.append((far, s))
            if found:
                g.mode, g.until, g.trail = "chase", self.time + 2.5, min(found)[1]
            elif g.mode == "chase" and (self.time > g.until or g.trail not in targets):
                g.mode = "wander"
            if g.mode == "chase":
                goal, speed = ways[g.trail], (2 + .1 * self.night) * anger

        if g.mode == "chase" and before not in ("chase", "still"):
            self.events.append(["chase", g.kind])
        self._advance(g, speed * dt, goal)
        for s, p in targets.items():
            if p.up and math.hypot(g.x - p.x, g.y - p.y) < .55:
                self._fall(s, g)
                break

    # ------------------------------------------------------------ 画面に送る内容

    def map(self):
        return {"n": self.size, "grid": "".join(str(v) for row in self.grid for v in row), "night": self.night,
                "gates": [g[0] for g in self.gates], "plates": [g[2] for g in self.gates], "cells": self.cells,
                "exit": self.exit, "box": self.box, "need": self.need,
                "doors": self.levers, "hides": self.hides, "items": self.items, "cams": self.cams, "lamps": self.lamps}

    def view(self, side):
        me, mate = self.players[side], self.players["b" if side == "a" else "a"]
        eye = self.cams[me.cam] if me.cam >= 0 else None
        near = sorted((math.hypot(g.x - me.x, g.y - me.y), i) for i, g in enumerate(self.ghosts))
        return {
            "time": round(self.time, 1), "charms": self.charms, "near": round(near[0][0], 2) if near else 99,
            "g": [[round(g.x, 3), round(g.y, 3), g.kind, int(g.mode == "chase"), i]
                  for d, i in near for g in (self.ghosts[i],)
                  if d < 10 or eye and math.hypot(g.x - eye[0] - .5, g.y - eye[1] - .5) < 10],
            "d": [int(self.doors[g[0]]) for g in self.gates],
            "f": [[*spot, state] for spot, state in zip(self.fuses, self.fuse_state)],
            "c": [int(v) for v in self.cell_left], "k": self.chalks,
            "bat": round(me.battery, 1), "light": int(me.light), "carry": int(me.carry is not None),
            "down": self._down(me), "safe": self.time < me.safe_until,
            "o": [int(self.doors[d]) for d in self.levers], "i": [int(v) for v in self.item_left],
            "kit": int(me.kit), "tab": int(me.tab), "hid": int(self.hidden(me)), "cam": me.cam,
            "mate": [round(mate.x, 3), round(mate.y, 3), round(mate.angle, 2), int(mate.shining), self._down(mate),
                     int(mate.carry is not None), int(self.pings.get("b" if side == "a" else "a", 0) > self.time)]}

    def _down(self, p):
        """倒れていなければ0。倒れていれば [残り秒, 助け起こしの進み具合]"""
        return 0 if p.up else [max(0, int(BLEED - (self.time - p.down_at) + .45)), round(p.rescue, 2)]
