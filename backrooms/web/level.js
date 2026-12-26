// バックルームの地図。同じ番号(seed)からは、どのブラウザでも同じ地図ができるので、通信では番号だけを送る。
// 長さの単位は「マス」。1マス = 60cm（天井パネル1枚分）。
"use strict";
const Level = (() => {
  const N = 112, H = 2.8 / .6, WALL = 255, R = .36, FAR = 65535;
  const DIR = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }

  class Level {
    constructor(seed, breakers = 4) {
      this.seed = seed; this.count = breakers;
      const rand = this.rand = rng(seed);
      this.int = (a, b) => a + Math.floor(rand() * (b - a + 1));
      this.pick = list => list[Math.floor(rand() * list.length)];
      this.solid = new Uint8Array(N * N);   // 0=床 255=壁 ほか=物の高さ(0.1マス)
      this.zone = new Uint8Array(N * N);    // 0=黄色い部屋 1=灰色のオフィス
      this.lamp = new Uint8Array(N * N);    // 0=なし 1=点灯 2=ちらつく 3=消えている
      this.kind = new Uint8Array(N * N);    // 1=書類棚 2=段ボール
      this.build();
    }
    i(x, y) { return y * N + x; }
    shuffle(l) { for (let i = l.length - 1; i > 0; i--) { const j = this.int(0, i); [l[i], l[j]] = [l[j], l[i]]; } return l; }
    fill(x0, y0, x1, y1, v) { for (let y = Math.max(y0, 1); y <= Math.min(y1, N - 2); y++) for (let x = Math.max(x0, 1); x <= Math.min(x1, N - 2); x++) this.solid[y * N + x] = v; }

    // ---- 建物を作る
    build() {
      const S = this.solid, rand = this.rand;
      for (let k = 0; k < N; k++) S[k] = S[(N - 1) * N + k] = S[k * N] = S[k * N + N - 1] = WALL;
      const rooms = this.rooms = [];
      this.split(1, 1, N - 2, N - 2);
      const corner = this.int(0, 3), cx = corner & 1 ? N - 14 : 14, cy = corner & 2 ? N - 14 : 14, mid = r => [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
      const near = (x, y) => rooms.reduce((a, b) => Math.hypot(mid(b)[0] - x, mid(b)[1] - y) < Math.hypot(mid(a)[0] - x, mid(a)[1] - y) ? b : a);
      const home = near(cx, cy), side = rand() < .5; home.home = true;
      const ox = side ? N - 1 - cx : cx, oy = side ? cy : N - 1 - cy;     // 灰色のオフィスは、始まりの隣の角
      for (const r of rooms) { const m = mid(r); r.office = !r.home && Math.abs(m[0] - ox) < 27 && Math.abs(m[1] - oy) < 27 && Math.hypot(m[0] - cx, m[1] - cy) > 30; }
      for (const r of rooms) this.furnish(r);
      this.join();
      for (const r of rooms) for (let y = r.y0 - 1; y <= r.y1 + 1; y++) for (let x = r.x0 - 1; x <= r.x1 + 1; x++) if (r.office) this.zone[y * N + x] = 1;
      let s = null;      // 始まりの場所: 部屋の真ん中に近い、広い床
      for (let y = home.y0 + 1; y < home.y1; y++) for (let x = home.x0 + 1; x < home.x1; x++) {
        let ok = true; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) if (S[(y + b) * N + x + a]) ok = false;
        const d = Math.hypot(x - mid(home)[0], y - mid(home)[1]); if (ok && (!s || d < s[2])) s = [x, y, d];
      }
      this.start = [s[0], s[1]];
      this.connect();
      for (const r of rooms) this.lights(r);
      this.props();
      this.place();
    }
    split(x0, y0, x1, y1) {
      const w = x1 - x0 + 1, h = y1 - y0 + 1, MIN = 8, big = Math.max(w, h);
      if (big > 27 || big > 2 * MIN + 1 && this.rand() < .62) {
        const across = w > h * 1.15 || (w >= h / 1.15 && this.rand() < .5), len = across ? w : h;
        if (len > 2 * MIN) {
          const at = this.int(MIN, len - MIN - 1);
          if (across) { this.fill(x0 + at, y0, x0 + at, y1, WALL); this.split(x0, y0, x0 + at - 1, y1); this.split(x0 + at + 1, y0, x1, y1); }
          else { this.fill(x0, y0 + at, x1, y0 + at, WALL); this.split(x0, y0, x1, y0 + at - 1); this.split(x0, y0 + at + 1, x1, y1); }
          return;
        }
      }
      this.rooms.push({ x0, y0, x1, y1, w, h });
    }
    furnish(r) {
      const { x0, y0, x1, y1, w, h } = r, p = this.rand(), long = Math.max(w, h), short = Math.min(w, h); r.type = "empty";
      if (r.home) { if (w > 11 && h > 11) { r.type = "pillars"; } }
      else if (r.office) r.type = long >= 13 ? "halls" : "empty";
      else if (long >= 15 && short >= 8 && p < .2) r.type = "halls";
      else if (w >= 11 && h >= 11) r.type = p < .56 ? "pillars" : p < .93 ? "walls" : "empty";
      else if (long >= 10 && p > .5) r.type = "walls";
      if (r.type === "pillars") {
        const sx = this.int(5, 7), sy = this.int(5, 7), fat = this.rand() < .35;
        for (let y = y0 + 3; y < y1 - 2; y += sy) for (let x = x0 + 3; x < x1 - 2; x += sx) {
          const q = this.rand(); if (q < .1) continue;
          this.fill(x, y, x + 1 + (q > .82 ? 2 : 0), y + 1 + (fat && q < .3 ? 2 : 0), WALL);
        }
      } else if (r.type === "halls") {
        const wide = w >= h, step = r.office ? 5 : 4; r.wide = wide; r.step = step;
        for (let k = step - 1; k < (wide ? h : w) - 2; k += step) {
          if (wide) this.fill(x0, y0 + k, x1, y0 + k, WALL); else this.fill(x0 + k, y0, x0 + k, y1, WALL);
          for (let g = this.int(1, 6); g < (wide ? w : h) - 1; g += this.int(7, 13)) { const e = g + this.int(1, 2); if (wide) this.fill(x0 + g, y0 + k, Math.min(x0 + e, x1), y0 + k, 0); else this.fill(x0 + k, y0 + g, x0 + k, Math.min(y0 + e, y1), 0); }
        }
      } else if (r.type === "walls") {
        const s = this.int(4, 6), dense = .3 + this.rand() * .2;
        for (let y = y0 + s - 1; y <= y1 + 1; y += s) for (let x = x0 + s - 1; x <= x1 + 1; x += s) {
          if (this.rand() < dense && y <= y1) this.fill(x - s, y, Math.min(x, x1), y, WALL);
          if (this.rand() < dense && x <= x1) this.fill(x, y - s, x, Math.min(y, y1), WALL);
        }
      }
    }
    /** 部屋どうしの壁に、通り道を開ける */
    join() {
      const R = this.rooms, edges = [], root = R.map((_, i) => i), find = i => { while (root[i] !== i) i = root[i]; return i; };
      for (let i = 0; i < R.length; i++) for (let j = 0; j < R.length; j++) {
        const a = R[i], b = R[j];
        if (a.x1 + 2 === b.x0) { const lo = Math.max(a.y0, b.y0), hi = Math.min(a.y1, b.y1); if (hi - lo >= 3) edges.push([i, j, 0, a.x1 + 1, lo, hi]); }
        if (a.y1 + 2 === b.y0) { const lo = Math.max(a.x0, b.x0), hi = Math.min(a.x1, b.x1); if (hi - lo >= 3) edges.push([i, j, 1, a.y1 + 1, lo, hi]); }
      }
      for (const [i, j, axis, line, lo, hi] of this.shuffle(edges)) {
        const tree = find(i) !== find(j); if (tree) root[find(i)] = find(j); else if (this.rand() > .5) continue;
        const len = hi - lo + 1, mixed = R[i].office !== R[j].office;
        let w = mixed ? 2 : this.rand() < .22 ? len : Math.min(len - 1, this.int(2, 7)), at = lo + this.int(0, len - w);
        const deep = R[i].type === "halls" || R[j].type === "halls" ? 2 : 1;
        for (let k = at; k < at + w; k++) for (let d = -deep; d <= deep; d++) { if (d && this.rand() < .3) continue; const x = axis ? k : line + d, y = axis ? line + d : k; if (x > 0 && y > 0 && x < N - 1 && y < N - 1) this.solid[y * N + x] = 0; }
      }
    }
    flood(from, D = new Uint16Array(N * N).fill(FAR), limit = FAR) {
      const S = this.solid, q = this.queue || (this.queue = new Int32Array(N * N)); let a = 0, b = 0; const s = from[1] * N + from[0]; D[s] = 0; q[b++] = s;
      while (a < b) { const c = q[a++], d = D[c] + 1; if (d > limit) break; for (const n of [c + 1, c - 1, c + N, c - N]) if (!S[n] && D[n] === FAR) { D[n] = d; q[b++] = n; } }
      return D;
    }
    /** 入れない場所があれば、壁を1枚ぬいてつなげる */
    connect() {
      const S = this.solid;
      for (let turn = 0; turn < 400; turn++) {
        const D = this.flood(this.start), doors = [], lost = [];
        for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
          const c = y * N + x; if (!S[c]) { if (D[c] === FAR) lost.push(c); continue; }
          for (const o of [1, N]) if (!S[c + o] && !S[c - o] && (D[c + o] === FAR) !== (D[c - o] === FAR)) { doors.push([c, o === 1 ? N : 1]); break; }
        }
        if (!lost.length) return;
        if (!doors.length) { for (const c of lost) S[c] = WALL; return; }
        const [c, along] = this.pick(doors); S[c] = 0;
        for (const n of [c + along, c - along]) { const x = n % N, y = n / N | 0; if (x > 0 && y > 0 && x < N - 1 && y < N - 1 && this.rand() < .7) S[n] = 0; }
      }
    }
    lights(r) {
      const p = this.rand(), state = r.home ? 1 : r.office ? (p < .12 ? 3 : 1) : p < .24 ? 3 : p < .33 ? 2 : 1; r.lit = state;
      const wide = r.type === "halls" ? r.wide : r.w >= r.h, along = r.office ? 6 : r.type === "halls" ? 6 : 5, across = r.type === "halls" ? r.step : 4;
      const u0 = wide ? r.x0 : r.y0, u1 = wide ? r.x1 : r.y1, v0 = wide ? r.y0 : r.x0, v1 = wide ? r.y1 : r.x1;
      for (let v = v0 + (r.type === "halls" ? (r.step >> 1) - 1 : 1); v <= v1; v += across) for (let u = u0 + 1; u < u1; u += along) {
        const a = wide ? [u, v] : [v, u], b = wide ? [u + 1, v] : [v, u + 1], i = this.i(...a), j = this.i(...b);
        if (this.solid[i] || this.solid[j]) continue;
        const q = this.rand(), s = state === 1 ? (q < .07 && !r.home ? 3 : q < .1 && !r.home && !r.office ? 2 : 1) : state === 3 ? (q < .05 ? 1 : 3) : q < .6 ? 2 : 1;
        this.lamp[i] = this.lamp[j] = s;
      }
    }
    props() {
      const S = this.solid, tries = [];
      for (const r of this.rooms) {
        const n = r.office ? Math.round(r.w * r.h / 9) : this.rand() < .3 ? 1 : 0;
        for (let k = 0; k < n; k++) tries.push(r);
      }
      const free = () => { let n = 0; for (const v of S) if (!v) n++; return n; };
      let open = free();
      for (const r of tries) {
        const len = r.office ? this.int(1, 4) : this.int(1, 2), d = this.int(0, 3), [dx, dy] = DIR[d], x = this.int(r.x0, r.x1), y = this.int(r.y0, r.y1), cells = [];
        for (let k = 0; k < len; k++) {
          const cx = x + (dx ? 0 : k), cy = y + (dy ? 0 : k), c = this.i(cx, cy); if (cx > r.x1 || cy > r.y1) break;
          if (S[c] || S[c + dx + dy * N] !== WALL || S[c - dx - dy * N] || S[c - 2 * (dx + dy * N)]) break; cells.push(c);
        }
        if (!cells.length || Math.hypot(x - this.start[0], y - this.start[1]) < 6) continue;
        const kind = r.office ? 1 : 2; for (const c of cells) { S[c] = kind === 1 ? 22 : this.int(7, 11); this.kind[c] = kind; }
        const D = this.flood(this.start); let n = 0; for (const v of D) if (v < FAR) n++;
        if (n === open - cells.length) open = n; else for (const c of cells) S[c] = this.kind[c] = 0;
      }
    }
    /** 出口・ブレーカー・持ち物・落書きの場所を決める */
    place() {
      const S = this.solid, D = this.flood(this.start), spots = [], floor = [];
      for (let y = 2; y < N - 2; y++) for (let x = 2; x < N - 2; x++) {
        const c = y * N + x; if (S[c]) continue; if (D[c] > 8) floor.push([x, y]);
        DIR.forEach(([dx, dy], d) => {
          const f = dx + dy * N, s = dx ? N : 1;
          if (S[c + f] === WALL && S[c + f + s] === WALL && S[c + f - s] === WALL && !S[c + s] && !S[c - s] && !S[c - f] && !S[c - f - f]) spots.push([x, y, d, D[c]]);
        });
      }
      const far = spots.slice().sort((a, b) => b[3] - a[3]); this.exit = far[this.int(0, Math.floor(far.length * .06))].slice(0, 3);
      const gap = (a, list) => list.reduce((m, b) => Math.min(m, Math.hypot(a[0] - b[0], a[1] - b[1])), 1e9), chosen = [[...this.start], this.exit];
      this.breakers = [];
      while (this.breakers.length < this.count) {
        const best = this.shuffle(spots.slice()).slice(0, 160).filter(s => s[3] > 14).sort((a, b) => gap(b, chosen) - gap(a, chosen))[this.int(0, 3)];
        this.breakers.push(best.slice(0, 3)); chosen.push(best);
      }
      this.waters = []; const have = [this.start];
      while (this.waters.length < 5) { const c = this.shuffle(floor.slice(0)).slice(0, 60).sort((a, b) => gap(b, have) - gap(a, have))[this.int(0, 6)]; this.waters.push(c); have.push(c); }
      this.art = []; const taken = chosen.slice();
      for (const s of this.shuffle(spots.slice())) { if (this.art.length >= 18) break; if (gap(s, taken) < 7) continue; this.art.push([s[0], s[1], s[2], this.int(0, 7), this.rand(), this.rand()]); taken.push(s); }
      this.lair = this.pick(floor.filter(c => D[this.i(...c)] > 60).length ? floor.filter(c => D[this.i(...c)] > 60) : floor);
    }

    // ---- ゲーム中に使う計算
    at(x, y) { x = Math.floor(x); y = Math.floor(y); return x < 0 || y < 0 || x >= N || y >= N ? WALL : this.solid[y * N + x]; }
    fits(x, y, r = R) { return !this.at(x - r, y - r) && !this.at(x + r, y - r) && !this.at(x - r, y + r) && !this.at(x + r, y + r); }
    /** 壁にそって滑りながら進む */
    slide(p, dx, dy) {
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / .2)); dx /= n; dy /= n;
      for (let k = 0; k < n; k++) { if (this.fits(p.x + dx, p.y)) p.x += dx; if (this.fits(p.x, p.y + dy)) p.y += dy; }
    }
    /** 光や視線の直線。何にも当たらなければ d、当たれば当たった距離を返す */
    ray(x, y, z, tx, ty, tz) {
      const dx = tx - x, dy = ty - y, dz = tz - z, d = Math.hypot(dx, dy, dz) || 1e-6, ax = Math.abs(dx) || 1e-9, ay = Math.abs(dy) || 1e-9;
      let cx = Math.floor(x), cy = Math.floor(y), nx = (dx > 0 ? cx + 1 - x : x - cx) / ax, ny = (dy > 0 ? cy + 1 - y : y - cy) / ay;
      for (let i = 0; i < 400; i++) {
        const t = Math.min(nx, ny); if (t >= 1) return d;
        if (nx < ny) { cx += dx > 0 ? 1 : -1; nx += 1 / ax; } else { cy += dy > 0 ? 1 : -1; ny += 1 / ay; }
        const h = this.at(cx, cy); if (h && (h === WALL || z + dz * t < h / 10)) return d * t;
      }
      return d;
    }
    sees(x, y, z, tx, ty, tz) { return this.ray(x, y, z, tx, ty, tz) >= Math.hypot(tx - x, ty - y, tz - z) - 1e-6; }
    /** 体の幅でまっすぐ歩けるか */
    clear(x, y, tx, ty) {
      const d = Math.hypot(tx - x, ty - y), n = Math.ceil(d / .3); for (let k = 1; k <= n; k++) if (!this.fits(x + (tx - x) * k / n, y + (ty - y) * k / n, .33)) return false;
      return true;
    }
  }
  Object.assign(Level, { N, H, WALL, R, FAR, DIR, rng });
  return Level;
})();
if (typeof module !== "undefined") module.exports = Level;
