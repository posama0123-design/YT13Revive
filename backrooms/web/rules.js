// ゲームのルール。部屋を作った人のブラウザだけで動き、結果をみんなに送る。
"use strict";
const Rules = (() => {
  const L = typeof Level !== "undefined" ? Level : require("./level.js"), { N, FAR } = L;
  const RUN = 7.4, BLEED = 75, HELP = 3, SELF = 5, WORK = 4, REACH = 2.3, MARKS = 60;
  // かんたん・ふつう・むずかしい
  const MODE = [
    { breakers: 3, count: 1, chase: 5.3, roam: 2.7, sight: 18, calm: 45 },
    { breakers: 4, count: 1, chase: 5.9, roam: 3.0, sight: 21, calm: 35 },
    { breakers: 5, count: 2, chase: 5.9, roam: 3.0, sight: 20, calm: 30 }
  ];
  const num = v => typeof v === "number" && isFinite(v), r2 = v => Math.round(v * 100) / 100;

  class Rules {
    constructor(seed, mode = 1, random = Math.random, people = 2) {
      this.seed = seed; this.mode = MODE[mode] ? mode : 1; this.set = MODE[this.mode]; this.random = random;
      this.count = this.set.breakers - (people < 2 ? 1 : 0); this.level = new L(seed, this.count);   // ひとりのときは1つ少ない
      this.time = 0; this.players = new Map(); this.events = []; this.marks = []; this.result = null;
      this.power = this.level.breakers.map(() => 0); this.waters = this.level.waters.map(() => 1);
      this.dark = 0; this.nextDark = 60 + random() * 40; this.open = false;
      this.things = Array.from({ length: this.set.count }, (_, i) => { const c = i ? this.away(40) : this.level.lair; return { x: c[0] + .5, y: c[1] + .5, a: 0, state: "roam", until: 0, goal: null, last: null, prey: null, D: null, key: -1 }; });
    }
    get done() { return this.power.filter(v => v >= 1).length; }
    add(id, name) {
      const [x, y] = this.level.start, k = this.players.size, p = { id, name, x: x + .5 + (k % 2 ? .8 : -.8) * (k > 0), y: y + .5 + (k > 1 ? .8 : 0), a: 0, p: 0, light: true, run: false, low: false, use: false, down: null, self: false, rescue: 0, lost: false, water: false, moved: this.time, safe: this.time + 8, ping: 0 };
      if (!this.level.fits(p.x, p.y)) { p.x = x + .5; p.y = y + .5; }
      this.players.set(id, p); for (const o of this.players.values()) if (this.time < 1) o.water = this.mode === 0 || this.players.size === 1;   // かんたんと、ひとりのときは、水を1本持って始める
      return p;
    }
    remove(id) { this.players.delete(id); }
    get living() { return [...this.players.values()].filter(p => !p.lost); }
    get standing() { return this.living.filter(p => p.down === null); }

    // ---- プレイヤーから届く操作
    move(id, m) {
      const p = this.players.get(id); if (!p || p.lost || p.down !== null || this.result || ![m.x, m.y, m.a, m.p].every(num)) return true;
      const spent = Math.min(this.time - p.moved, .8) + .07, far = Math.hypot(m.x - p.x, m.y - p.y); p.moved = this.time;
      p.a = m.a % (Math.PI * 2); p.p = Math.max(-1.5, Math.min(1.5, m.p)); p.light = !!m.l; p.low = !!m.c;
      if (far > RUN * 1.35 * spent + .3 || !this.level.fits(m.x, m.y, L.R - .03)) return false;
      p.run = !!m.r && far > .05; p.x = m.x; p.y = m.y; return true;
    }
    use(id, on) { const p = this.players.get(id); if (p) p.use = !!on; }
    ping(id) { const p = this.players.get(id); if (p && !p.lost && this.time > p.ping - 2) { p.ping = this.time + 5; this.events.push(["ping", id]); } }
    mark(id, a) {
      const p = this.players.get(id); if (!p || p.lost || p.down !== null || !num(a)) return;
      this.marks = this.marks.filter(m => Math.hypot(m[0] - p.x, m[1] - p.y) > .9).slice(-(MARKS - 1)); this.marks.push([r2(p.x), r2(p.y), r2(a)]); this.events.push(["mark", id]);
    }

    // ---- 時間を進める
    step(dt) {
      if (this.result || !this.players.size) return;
      this.time += dt;
      for (const p of this.living) { if (this.time - p.moved > .4) p.run = false; if (p.down === null) this.touch(p, dt); }
      this.power = this.power.map((v, i) => v >= 1 || this.working(i) ? v : Math.max(0, v - dt / 12));
      this.bleed(dt); this.blackout();
      for (const t of this.things) this.think(t, dt);
      this.judge();
    }
    spot(b) { const [dx, dy] = L.DIR[b[2]]; return [b[0] + .5 + dx * .4, b[1] + .5 + dy * .4]; }
    near(p, b) { const [x, y] = this.spot(b); return Math.hypot(p.x - x, p.y - y) < REACH; }
    working(i) { return this.standing.some(p => p.use && this.near(p, this.level.breakers[i])); }
    touch(p, dt) {
      this.level.waters.forEach((w, i) => { if (this.waters[i] && !p.water && Math.hypot(p.x - w[0] - .5, p.y - w[1] - .5) < .9) { this.waters[i] = 0; p.water = true; this.events.push(["water", p.id]); } });
      if (!p.use) return;
      const hurt = this.living.find(o => o !== p && o.down !== null && Math.hypot(o.x - p.x, o.y - p.y) < REACH);
      if (hurt) { hurt.rescue += dt / HELP; if (hurt.rescue >= 1) { this.stand(hurt); this.events.push(["saved", hurt.id, p.id]); } return; }
      this.level.breakers.forEach((b, i) => {
        if (this.power[i] >= 1 || !this.near(p, b)) return;
        this.power[i] += dt / WORK; if (this.power[i] < 1) return;
        this.power[i] = 1; this.events.push(["breaker", p.id, i]); this.noise(b[0], b[1], 1e9);
        for (const o of this.players.values()) if (o.lost) { o.lost = false; o.x = b[0] + .5; o.y = b[1] + .5; this.stand(o); this.events.push(["back", o.id]); }
        if (this.done === this.power.length) { this.open = true; this.events.push(["open"]); }
      });
    }
    stand(p) { p.down = null; p.self = false; p.rescue = 0; p.safe = this.time + 6; p.moved = this.time; }
    bleed(dt) {
      for (const p of this.living) {
        if (p.down === null) continue;
        if (p.self) { p.rescue += dt / SELF; if (p.rescue >= 1) { this.stand(p); this.events.push(["self", p.id]); } continue; }
        if (!this.standing.some(o => o.use && Math.hypot(o.x - p.x, o.y - p.y) < REACH)) p.rescue = Math.max(0, p.rescue - dt / HELP);
        if (this.time - p.down > BLEED) { p.lost = true; this.events.push(["lost", p.id]); }
      }
    }
    blackout() {
      if (!this.dark && this.time > this.nextDark) { this.dark = this.time + 12 + this.random() * 8; this.events.push(["dark"]); }
      else if (this.dark && this.time > this.dark) { this.dark = 0; this.nextDark = this.time + 70 + this.random() * 60; this.events.push(["bright"]); }
    }
    judge() {
      const up = this.standing, all = this.living;
      if (!all.length || !up.length && !all.some(p => p.self)) { this.result = "lose"; return; }
      if (this.open && up.length === all.length && up.every(p => this.near(p, this.level.exit) || Math.hypot(p.x - this.level.exit[0] - .5, p.y - this.level.exit[1] - .5) < 3)) this.result = "win";
    }

    // ---- 怪物
    /** みんなから歩いてn歩以上はなれた床 */
    away(n) {
      const fields = this.living.map(p => this.field(p.x, p.y)), S = this.level.solid; if (!fields.length) return this.level.lair;
      let best = null, score = -1;
      for (let k = 0; k < 400; k++) { const c = Math.floor(this.random() * N * N); if (S[c]) continue; const d = Math.min(...fields.map(D => D[c])); if (d === FAR) continue; if (d >= n && d < n + 45) return [c % N, c / N | 0]; if (d > score && d < n) { score = d; best = [c % N, c / N | 0]; } }
      return best || this.level.lair;
    }
    field(x, y) { return this.level.flood([Math.floor(x), Math.floor(y)]); }
    noise(x, y, reach) {
      for (const t of this.things) if ((t.state === "roam" || t.state === "hunt") && (t === this.things[0] || reach < 1e8)) {   // ブレーカーの音で来るのは1体だけ
        if (this.time < this.set.calm && reach < 1e8) continue;
        const D = this.field(x, y); if (D[Math.floor(t.y) * N + Math.floor(t.x)] <= reach) { t.state = "hunt"; t.goal = [Math.floor(x), Math.floor(y)]; t.key = -1; t.until = this.time + 25; }
      }
    }
    spots(t, p) {
      if (p.safe > this.time || this.time < this.set.calm) return false;
      const d = Math.hypot(p.x - t.x, p.y - t.y), s = this.set.sight * (p.low ? .55 : 1) * (this.dark ? (p.light ? 1 : .4) : p.light ? 1 : .8); if (d > s) return false;
      const turn = Math.cos(Math.atan2(p.y - t.y, p.x - t.x) - t.a); if (turn < -.1 && d > 5) return false;
      return this.level.sees(t.x, t.y, 4, p.x, p.y, p.low ? 1.5 : 2.6);
    }
    walk(t, speed, dt) {
      const [gx, gy] = t.goal, key = gy * N + gx; if (t.key !== key) { t.D = this.field(gx, gy); t.key = key; }
      let left = speed * dt; const D = t.D;
      for (let k = 0; k < 4 && left > 1e-3; k++) {
        let c = [Math.floor(t.x), Math.floor(t.y)], d = D[c[1] * N + c[0]], aim = null; if (d === FAR) return true;
        if (d === 0) aim = [gx + .5, gy + .5];
        for (let s = 0; s < 7 && d > 0; s++) {
          const n = L.DIR.map(([a, b]) => [c[0] + a, c[1] + b]).find(q => D[q[1] * N + q[0]] < d); if (!n) break;
          c = n; d--; if (s && !this.level.clear(t.x, t.y, c[0] + .5, c[1] + .5)) break; aim = [c[0] + .5, c[1] + .5];
        }
        if (!aim) return true;
        const dx = aim[0] - t.x, dy = aim[1] - t.y, far = Math.hypot(dx, dy); if (far < .05) return D[Math.floor(t.y) * N + Math.floor(t.x)] === 0;
        const go = Math.min(far, left, .6), want = Math.atan2(dy, dx); t.x += dx / far * go; t.y += dy / far * go; left -= go;
        let turn = (want - t.a) % (Math.PI * 2); if (turn > Math.PI) turn -= Math.PI * 2; if (turn < -Math.PI) turn += Math.PI * 2; t.a += Math.max(-7 * dt, Math.min(7 * dt, turn));
      }
      return false;
    }
    think(t, dt) {
      const set = this.set, up = this.standing, boost = 1 + .025 * this.done;
      const seen = up.filter(p => this.spots(t, p)).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0];
      if (t.state === "stare") {                     // 見つけると、少しの間じっと見る。逃げ始める合図
        const p = this.players.get(t.prey); if (p) t.a = Math.atan2(p.y - t.y, p.x - t.x);
        if (this.time > t.until) { t.state = "chase"; t.last = this.time; }
        return;
      }
      if (seen && t.state !== "chase") { t.state = "stare"; t.prey = seen.id; t.until = this.time + 1.1; t.goal = [Math.floor(seen.x), Math.floor(seen.y)]; this.events.push(["seen", seen.id, this.things.indexOf(t)]); return; }
      if (t.state === "chase") {
        if (seen) { t.prey = seen.id; t.last = this.time; t.goal = [Math.floor(seen.x), Math.floor(seen.y)]; }
        else { const p = this.players.get(t.prey); if (p && p.down === null && !p.lost && this.time - t.last < 1.5) t.goal = [Math.floor(p.x), Math.floor(p.y)]; }
        const there = this.walk(t, set.chase * boost, dt);
        if (this.time - t.last > 6 || there && !seen) { t.state = "hunt"; t.until = this.time + 5; this.events.push(["gone", this.things.indexOf(t)]); }
      } else {
        for (const p of up) if (p.run && this.time > set.calm && p.safe < this.time) { const D = this.field(t.x, t.y); if (D[Math.floor(p.y) * N + Math.floor(p.x)] < 17) { t.state = "hunt"; t.goal = [Math.floor(p.x), Math.floor(p.y)]; t.until = this.time + 12; break; } }
        if (!t.goal || this.walk(t, t.state === "hunt" ? set.roam * 1.45 * boost : set.roam * boost, dt) || t.state === "hunt" && this.time > t.until) { t.state = "roam"; t.goal = this.stroll(t); }
      }
      const got = up.find(p => p.safe < this.time && Math.hypot(p.x - t.x, p.y - t.y) < 1); if (got) this.catch(t, got);
    }
    /** ぶらつく先。だれかの近くを選びやすいので、忘れたころに出会う */
    stroll(t) {
      const list = this.living, p = list.length ? list[Math.floor(this.random() * list.length)] : null, early = this.time < this.set.calm; if (!p) return this.level.lair;
      const D = this.field(p.x, p.y), S = this.level.solid, lo = early ? 45 : 13, hi = early ? 120 : 46;
      for (let k = 0; k < 300; k++) { const c = Math.floor(this.random() * N * N); if (!S[c] && D[c] > lo && D[c] < hi) return [c % N, c / N | 0]; }
      return this.level.lair;
    }
    catch(t, p) {
      p.down = this.time; p.rescue = 0; p.use = false; p.run = false; p.self = p.water; p.water = false; this.events.push(["down", p.id, p.self ? 1 : 0]);
      const c = this.away(45); t.x = c[0] + .5; t.y = c[1] + .5; t.state = "roam"; t.goal = null; t.key = -1;
    }

    // ---- 画面に送る内容
    view() {
      return {
        T: r2(this.time), K: this.dark ? 1 : 0, O: this.open ? 1 : 0, B: this.power.map(r2), W: this.waters, X: this.things.map(t => [r2(t.x), r2(t.y), r2(t.a), t.state === "chase" ? 2 : t.state === "stare" ? 1 : 0]),
        P: [...this.players.values()].map(p => [p.id, r2(p.x), r2(p.y), r2(p.a), r2(p.p), +p.light | p.run << 1 | p.low << 2 | p.lost << 3 | p.water << 4 | (p.ping > this.time) << 5 | p.self << 6 | p.use << 7, p.down === null ? -1 : Math.max(0, Math.ceil(BLEED - this.time + p.down)), r2(p.rescue)])
      };
    }
  }
  Object.assign(Rules, { MODE, REACH, RUN });
  return Rules;
})();
if (typeof module !== "undefined") module.exports = Rules;
