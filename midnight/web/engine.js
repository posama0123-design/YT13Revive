// 真夜中オペレーター2のルール。server/duo.py と同じ内容を、ブラウザだけで動かすためのもの。
// 数値やルールを変えるときは両方を直す（test_engine.py が、同じ動きになるか照合する）。
"use strict";
const Duo = (() => {
  const RUN = 3.2, RADIUS = .2, NIGHTS = 3, AROUND = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const DRAIN = .75, CELL = 45, RESCUE = 2.5, STATUE = 2.5, BLEED = 60, CHALKS = 14, FAR = 99;
  const CHARMS = { 1: 1, 2: 1, 3: 2 };
  const HAUNT = { 1: ["wander", "statue"], 2: ["wander", "statue", "listener"], 3: ["wander", "wander", "statue", "listener"] };
  const TURN = 2 * Math.PI, same = (a, b) => a[0] === b[0] && a[1] === b[1], number = v => typeof v === "number" && isFinite(v);
  const cellOf = p => [Math.floor(p.x), Math.floor(p.y)];
  const round = (v, d) => +v.toFixed(d);

  class Ghost {
    constructor(home, kind) { this.home = home; this.kind = kind; this.reset(); }
    reset() { this.x = this.home[0] + .5; this.y = this.home[1] + .5; this.mode = "wander"; this.until = 0; this.next = this.came = null; }
  }

  class Duo {
    constructor(night, random = Math.random) {
      this.night = night; this.random = random; this.size = 17 + night * 2;
      this.time = 0; this.events = []; this.result = null;
      this.build();
      this.players = {};
      for (const side of ["a", "b"]) this.players[side] = {
        x: this.start[0] + .5, y: this.start[1] + .5, angle: 0, running: false, movedAt: 0, light: true, battery: 100,
        carry: null, downAt: null, rescue: 0, helping: false, safeUntil: 6
      };
      this.chalks = []; this.pings = {}; this.charms = CHARMS[night];
    }
    pick(list) { return list[Math.floor(this.random() * list.length)]; }
    shuffle(list) { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; }

    // ---- 建物
    build() {
      const n = this.size, grid = this.grid = Array.from({ length: n }, () => Array(n).fill(1)), stack = [this.start = [1, 1]];
      grid[1][1] = 0;
      while (stack.length) {
        const [x, y] = stack[stack.length - 1];
        const ways = AROUND.filter(([a, b]) => x + a * 2 > 0 && x + a * 2 < n && y + b * 2 > 0 && y + b * 2 < n && grid[y + b * 2][x + a * 2]);
        if (!ways.length) { stack.pop(); continue; }
        const [a, b] = this.pick(ways); grid[y + b][x + a] = grid[y + b * 2][x + a * 2] = 0; stack.push([x + a * 2, y + b * 2]);
      }
      for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) if ((x + y) % 2 && grid[y][x] && this.random() < .16) grid[y][x] = 0;

      this.gates = []; this.shut = [];             // gates: [格子, 小部屋, スイッチ]  shut: 閉まっているか
      const far = this.distances(this.start), all = [];
      for (let y = 1; y < n; y += 2) for (let x = 1; x < n; x += 2) if (x > 1 || y > 1) all.push([x, y]);
      const best = (list, score) => list.reduce((a, b) => score(b) > score(a) ? b : a), steps = c => this.at(far, c);
      this.exit = best(all, steps);
      this.box = best(all.filter(c => steps(c) >= 2), c => -steps(c));
      let free = this.shuffle(all.filter(c => !same(c, this.exit) && !same(c, this.box)));
      const drop = c => { free = free.filter(o => !same(o, c)); }, total = far.filter(d => d < FAR).length;
      for (const room of free.slice()) {
        // 格子を数えずに見る。格子の奥に別の格子があると、2人では開けられなくなる
        const ways = AROUND.map(([a, b]) => [room[0] + a, room[1] + b]).filter(([x, y]) => !grid[y][x]);
        if (this.gates.length === this.night || !free.some(c => same(c, room)) || ways.length !== 1 || steps(room) < 5) continue;
        const gate = ways[0]; this.gates.push([gate, room, null]); this.shut.push(true);
        const reach = this.distances(this.start), near = this.distances([2 * gate[0] - room[0], 2 * gate[1] - room[1]]);
        const plates = free.filter(c => this.at(reach, c) < FAR && this.at(near, c) >= 4 && this.at(near, c) <= 11 && !same(c, room));
        if (reach.filter(d => d < FAR).length < total - 2 * this.gates.length || !plates.length) { this.gates.pop(); this.shut.pop(); continue; }
        const plate = this.pick(plates); this.gates[this.gates.length - 1][2] = plate; drop(room); drop(plate);
      }
      const rooms = this.gates.map(g => g[1]);
      this.need = Math.min(3 + this.night, 5);
      this.fuses = rooms.slice();
      while (this.fuses.length < this.need) {
        const taken = [this.start, this.box, ...this.fuses], spot = best(free, c => Math.min(...taken.map(t => Math.abs(c[0] - t[0]) + Math.abs(c[1] - t[1]))));
        this.fuses.push(spot); drop(spot);
      }
      this.fuseState = this.fuses.map(() => 0);     // 0=床にある 1=誰かが持っている 2=配電盤に入った
      this.cells = free.slice(0, 7 + this.night * 2); this.cellLeft = this.cells.map(() => true);
      const deep = all.filter(c => !rooms.some(r => same(r, c))).sort((a, b) => steps(b) - steps(a)).slice(0, all.length >> 1);
      this.shuffle(deep); this.ghosts = HAUNT[this.night].map((kind, i) => new Ghost(deep[i], kind));
    }
    gateAt(x, y) { return this.gates.findIndex(g => g[0][0] === x && g[0][1] === y); }
    open(x, y) { if (x < 0 || y < 0 || x >= this.size || y >= this.size || this.grid[y][x]) return false; const g = this.gateAt(x, y); return g < 0 || !this.shut[g]; }
    at(D, c) { const d = D[c[1] * this.size + c[0]]; return d === undefined ? FAR : d; }
    /** goalまでの歩数。閉じた格子は通れない。届かないマスは 99 */
    distances(goal) {
      const n = this.size, D = Array(n * n).fill(FAR), queue = [goal]; D[goal[1] * n + goal[0]] = 0;
      for (let i = 0; i < queue.length; i++) {
        const [x, y] = queue[i], d = D[y * n + x] + 1;
        for (const [a, b] of AROUND) if (D[(y + b) * n + x + a] === FAR && this.open(x + a, y + b)) { D[(y + b) * n + x + a] = d; queue.push([x + a, y + b]); }
      }
      return D;
    }
    fits(x, y) { return [-RADIUS, RADIUS].every(a => [-RADIUS, RADIUS].every(b => this.open(Math.floor(x + a), Math.floor(y + b)))); }
    sees(x, y, tx, ty) {
      const steps = Math.floor(Math.hypot(tx - x, ty - y) * 8) + 1;
      for (let i = 0; i <= steps; i++) if (!this.open(Math.floor(x + (tx - x) * i / steps), Math.floor(y + (ty - y) * i / steps))) return false;
      return true;
    }

    // ---- 探検者の操作
    move(side, x, y, angle, running) {
      const p = this.players[side];
      if (this.result || p.downAt !== null || ![x, y, angle].every(number)) return false;
      const spent = Math.min(this.time - p.movedAt, .6), far = Math.hypot(x - p.x, y - p.y); p.movedAt = this.time;
      if (far > RUN * 1.4 * spent + .12 || !this.fits(x, y) || !this.fits((x + p.x) / 2, (y + p.y) / 2)) return false;
      p.running = !!running && far > .02; p.x = x; p.y = y; p.angle = (angle % TURN + TURN) % TURN;
      return true;
    }
    use(side, what, on = true) {
      const p = this.players[side];
      if (this.result) return;
      if (what === "call") { this.pings[side] = this.time + 4; this.events.push(["call", side]); }
      else if (p.downAt !== null) return;
      else if (what === "light") p.light = !p.light;
      else if (what === "help") p.helping = !!on;
      else if (what === "chalk") {
        const c = cellOf(p); this.chalks = this.chalks.filter(k => !same(k, c)).slice(-(CHALKS - 1));
        this.chalks.push([...c, Math.round(p.angle / (Math.PI / 2)) % 4]); this.events.push(["chalk", side]);
      }
    }
    shining(p) { return p.downAt === null && p.light && p.battery > 0; }

    // ---- 時間を進める
    step(dt) {
      if (this.result) return;
      this.time += dt;
      const { a, b } = this.players, sides = Object.entries(this.players);
      for (const [side, p] of sides) {
        if (this.time - p.movedAt > .5) p.running = false;
        if (this.shining(p)) p.battery = Math.max(0, p.battery - DRAIN * dt);
        if (p.downAt === null) this.pickUp(side, p);
      }
      this.moveGates(); this.helpUp(dt);
      if (this.result) return;
      if (this.fuseState.every(s => s === 2) && a.downAt === null && b.downAt === null && same(cellOf(a), this.exit) && same(cellOf(b), this.exit)) { this.result = "win"; return; }
      const ways = {}; for (const [side, p] of sides) if (p.downAt === null) ways[side] = this.distances(cellOf(p));
      for (const g of this.ghosts) this.haunt(g, dt, ways);
    }
    pickUp(side, p) {
      const c = cellOf(p);
      this.cells.forEach((spot, i) => { if (this.cellLeft[i] && same(c, spot) && p.battery < 90) { this.cellLeft[i] = false; p.battery = Math.min(100, p.battery + CELL); this.events.push(["battery", side]); } });
      if (p.carry === null) {
        const i = this.fuses.findIndex((spot, k) => this.fuseState[k] === 0 && same(c, spot));
        if (i >= 0) { p.carry = i; this.fuseState[i] = 1; this.events.push(["fuse", side]); }
      } else if (same(c, this.box)) { this.fuseState[p.carry] = 2; p.carry = null; this.events.push(["power", side]); }
    }
    moveGates() {
      const people = Object.values(this.players), emergency = people.some(p => p.downAt !== null);
      this.gates.forEach(([gate, room, plate], i) => {
        const want = emergency || people.some(p => { const c = cellOf(p); return same(c, plate) || same(c, gate) || same(c, room); });
        const blocked = [...people, ...this.ghosts].some(m => Math.abs(m.x - gate[0] - .5) < .5 + RADIUS && Math.abs(m.y - gate[1] - .5) < .5 + RADIUS);
        if (this.shut[i] === want && (want || !blocked)) { this.shut[i] = !want; this.events.push(["gate", ""]); }
      });
    }
    helpUp(dt) {
      for (const [side, p] of Object.entries(this.players)) {
        if (p.downAt === null) continue;
        const o = this.players[side === "a" ? "b" : "a"];
        if (o.downAt === null && o.helping && Math.hypot(p.x - o.x, p.y - o.y) < 1.2) {
          p.rescue += dt / RESCUE;
          if (p.rescue >= 1) { p.downAt = null; p.rescue = 0; p.safeUntil = this.time + 5; p.battery = Math.max(p.battery, 15); this.events.push(["rescued", side]); }
        } else { p.rescue = Math.max(0, p.rescue - dt / RESCUE); if (this.time - p.downAt > BLEED) return this.wipe(); }
      }
      if (Object.values(this.players).every(p => p.downAt !== null)) this.wipe();
    }
    /** 助けが間に合わなかった。お守りがあれば、入れたヒューズは残したまま入口からやり直す */
    wipe() {
      if (!this.charms) { this.result = "lose"; return; }
      this.charms--;
      for (const p of Object.values(this.players)) {
        this.dropFuse(p); p.x = this.start[0] + .5; p.y = this.start[1] + .5; p.downAt = null; p.rescue = 0; p.running = p.helping = false;
        p.battery = Math.max(p.battery, 40); p.safeUntil = this.time + 6; p.movedAt = this.time;
      }
      this.ghosts.forEach(g => g.reset()); this.events.push(["charm", ""]);
    }
    dropFuse(p) { if (p.carry !== null) { this.fuses[p.carry] = cellOf(p); this.fuseState[p.carry] = 0; p.carry = null; } }
    fall(side, ghost) {
      const p = this.players[side]; p.downAt = this.time; p.rescue = 0; p.running = p.helping = false;
      this.dropFuse(p); this.events.push(["down", side]); ghost.reset();
    }

    // ---- 幽霊
    watched(g) {
      return Object.values(this.players).some(p => this.shining(p) && Math.hypot(g.x - p.x, g.y - p.y) < 9 &&
        Math.cos(Math.atan2(g.y - p.y, g.x - p.x) - p.angle) > .85 && this.sees(p.x, p.y, g.x, g.y));
    }
    haunt(g, dt, ways) {
      const targets = Object.keys(ways).filter(s => this.time > this.players[s].safeUntil && this.players[s].downAt === null), here = cellOf(g);
      const anger = 1 + .02 * this.fuseState.filter(s => s === 2).length, before = g.mode, steps = s => this.at(ways[s], here);
      const nearest = list => list.reduce((a, b) => steps(b) < steps(a) ? b : a);
      let goal = null, speed = (.9 + .12 * this.night) * anger;
      if (g.kind === "statue") {
        if (this.watched(g)) { g.mode = "still"; return; }
        const near = targets.length ? nearest(targets) : null;
        if (near && steps(near) <= 8) { g.mode = "chase"; goal = ways[near]; speed = STATUE; } else g.mode = "wander";
      } else if (g.kind === "listener") {
        const heard = targets.filter(s => this.players[s].running && steps(s) <= 8);
        if (heard.length) { g.trail = nearest(heard); g.until = this.time + 3; g.mode = "chase"; g.noise = cellOf(this.players[g.trail]); }
        else if (this.time > g.until) g.mode = "wander";
        if (g.mode === "chase") { goal = this.distances(g.noise); speed = 2.2 * anger; }
      } else {
        let found = null;
        for (const s of targets) {
          const p = this.players[s], far = Math.hypot(g.x - p.x, g.y - p.y);
          if ((far < (this.shining(p) ? 6 : 2.2) && this.sees(g.x, g.y, p.x, p.y) || p.running && steps(s) <= 7) && (!found || far < found[0])) found = [far, s];
        }
        if (found) { g.mode = "chase"; g.until = this.time + 2.5; g.trail = found[1]; }
        else if (g.mode === "chase" && (this.time > g.until || !targets.includes(g.trail))) g.mode = "wander";
        if (g.mode === "chase") { goal = ways[g.trail]; speed = (2 + .1 * this.night) * anger; }
      }
      if (g.mode === "chase" && before !== "chase" && before !== "still") this.events.push(["chase", g.kind]);
      this.advance(g, speed * dt, goal);
      const caught = targets.find(s => Math.hypot(g.x - this.players[s].x, g.y - this.players[s].y) < .55);
      if (caught) this.fall(caught, g);
    }
    advance(g, left, goal) {
      while (left > 0) {
        if (g.next && !this.open(...g.next)) g.next = null;
        if (!g.next) g.next = this.choose(g, goal);
        const dx = g.next[0] + .5 - g.x, dy = g.next[1] + .5 - g.y, way = Math.hypot(dx, dy);
        if (way <= left) { g.x = g.next[0] + .5; g.y = g.next[1] + .5; left -= way; g.next = null; if (way < 1e-9) break; }
        else { g.x += dx / way * left; g.y += dy / way * left; left = 0; }
      }
    }
    choose(g, goal) {
      const c = cellOf(g); let ways = AROUND.map(([a, b]) => [c[0] + a, c[1] + b]).filter(w => this.open(...w));
      if (goal && this.at(goal, c) < FAR) { ways = ways.filter(w => this.at(goal, w) < this.at(goal, c)); if (!ways.length) ways = [c]; }
      else if (ways.length > 1 && g.came) { const rest = ways.filter(w => !same(w, g.came)); ways = rest; }
      g.came = c;
      return ways.length ? this.pick(ways) : c;
    }

    // ---- 画面に送る内容
    map() {
      return { n: this.size, grid: this.grid.map(r => r.join("")).join(""), night: this.night, gates: this.gates.map(g => g[0]), plates: this.gates.map(g => g[2]),
        cells: this.cells, exit: this.exit, box: this.box, need: this.need };
    }
    view(side) {
      const me = this.players[side], other = side === "a" ? "b" : "a", mate = this.players[other];
      const down = p => p.downAt === null ? 0 : [Math.max(0, Math.round(BLEED - (this.time - p.downAt))), round(p.rescue, 2)];
      const near = this.ghosts.map((g, i) => [Math.hypot(g.x - me.x, g.y - me.y), i, g]).sort((a, b) => a[0] - b[0]);
      return {
        time: round(this.time, 1), charms: this.charms, near: near.length ? round(near[0][0], 2) : 99,
        g: near.filter(v => v[0] < 10).map(([, i, g]) => [round(g.x, 3), round(g.y, 3), g.kind, +(g.mode === "chase"), i]),
        d: this.shut.map(Number), f: this.fuses.map((spot, i) => [...spot, this.fuseState[i]]), c: this.cellLeft.map(Number), k: this.chalks,
        bat: round(me.battery, 1), light: +me.light, carry: +(me.carry !== null), down: down(me), safe: this.time < me.safeUntil,
        mate: [round(mate.x, 3), round(mate.y, 3), round(mate.angle, 2), +this.shining(mate), down(mate), +(mate.carry !== null), +((this.pings[other] || 0) > this.time)]
      };
    }
  }
  Duo.NIGHTS = NIGHTS; Duo.Ghost = Ghost;
  return Duo;
})();
if (typeof module !== "undefined") module.exports = Duo;
