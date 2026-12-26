// 仲間・怪物・ブレーカー・出口・水の形と動き。
"use strict";
const Models = (() => {
  const { H, DIR } = Level, BAND = [[.62, .06, .04], [.05, .22, .62], [.05, .42, .12], [.72, .34, .03]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = a => Math.hypot(a[0], a[1], a[2]), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  /** 2本の骨で a から b へ届くときの、ひじ・ひざの位置 */
  function bend(a, b, l1, l2, pole) {
    const d = sub(b, a), n = Math.max(len(d), 1e-4), c = Math.min(n, (l1 + l2) * .999), x = (l1 * l1 - l2 * l2 + c * c) / (2 * c), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)), u = d.map(v => v / n), k = u[0] * pole[0] + u[1] * pole[1] + u[2] * pole[2]; let q = add(pole, u, -k); const m = len(q) || 1; q = q.map(v => v / m); return add(add(a, u, x), q, h);
  }

  // ---- 仲間
  function person(g, p, t) {
    const J = new Float32Array(56), E = new Float32Array(56), set = (i, a, b, ra, rb) => { J.set([...a, ra], i * 4); E.set([...b, rb], i * 4); }, low = p.crouch || 0, w = p.stride || 0, s = Math.min(1, (p.speed || 0) / 3.6), run = Math.max(0, Math.min(1, ((p.speed || 0) - 4) / 3)), down = p.fall || 0;
    const hip = 1.60 - low * .72 + Math.abs(Math.sin(w)) * .05 * s, leanx = .05 + run * .28 + low * .34, chest = [leanx * .8, 0, hip + .70 - low * .05], pel = [0, 0, hip], neck = add(chest, [leanx * .25, 0, .24]);
    const face = [Math.cos(p.p * .8), 0, Math.sin(p.p * .8)], head = add(neck, [.05 + face[0] * .05, 0, .24]);
    set(0, pel, chest, .285, .335);
    for (const k of [0, 1]) {
      const side = k ? -1 : 1, ph = w + k * Math.PI, reach = (.50 + run * .38) * s, a = [0, side * .165, hip - .06], foot = [Math.sin(ph) * reach - low * .05, side * (.17 + low * .06), .11 + Math.max(0, Math.cos(ph)) * (.16 + run * .34) * s], knee = bend(a, foot, .73, .74, [1, side * .12 * (1 + low * 3), 0]);
      set(1 + k * 2, a, knee, .19, .145); set(2 + k * 2, knee, add(foot, [0, 0, .12]), .145, .115); set(10 + k, foot, add(foot, [.25, side * .02, -.02]), .115, .095);
      const sh = add(chest, [-.02, side * .33, .06]); let hand;
      if (!k) hand = add(sh, [.18 + Math.sin(ph + Math.PI) * .32 * (s + run), .10, -.86 + run * .35 + Math.abs(Math.sin(ph)) * .1 * s]); else hand = add(head, [.38 * face[0] + .02, -.21, -.02 + face[2] * .38]);
      if (p.busy) hand = add(chest, [.72, side * .10, .05]);
      const el = bend(sh, hand, .52, .50, k ? [-.2, -1, -1] : [-1, .5, -.3]); set(5 + k * 2, sh, el, .135, .11); set(6 + k * 2, el, hand, .11, .085);
      if (k) set(13, add(hand, [-.10 * face[0], .02, .07 - .10 * face[2]]), add(hand, [.20 * face[0], .02, .07 + .20 * face[2]]), .085, .07);
    }
    set(9, neck, head, .19, .262); set(12, add(chest, [-.36, 0, -.32]), add(chest, [-.36, 0, .16]), .17, .17);
    if (down > 0) {                           // 倒れた姿: 体全体を前に寝かせる
      const c = Math.cos(down * 1.5), sn = Math.sin(down * 1.5), lay = q => { for (let i = 0; i < 14; i++) { const x = q[i * 4], z = q[i * 4 + 2]; q[i * 4] = x * c + (z - .1) * sn - down * 1.4; q[i * 4 + 2] = Math.max(-x * sn * .55 + (z - .1) * c + .1 + down * .20, q[i * 4 + 3] * .8); } }; lay(J); lay(E); const h = [head[0] * c + (head[2] - .1) * sn - down * 1.4, 0, Math.max(-head[0] * sn * .55 + (head[2] - .1) * c + .1 + down * .2, .22)]; head[0] = h[0]; head[2] = h[2]; face[0] = Math.cos(1.2 * down); face[2] = -Math.sin(1.2 * down);
    }
    g.body([p.x, p.y, 0], p.a, J, E, head, face, BAND[p.id % 4], p.light && !down ? 1 : 0);
  }

  // ---- 怪物: 天井に届きそうな、黒い針金の束。4本の長い手足を、床に置きながら歩く
  const DARK = [.013, .012, .011], LIMB = [[1.0, .62, 3.15, 0], [1.0, -.62, 3.15, 0], [-.35, .55, 2.35, 1], [-.35, -.55, 2.35, 1]];
  class Thing {
    constructor(seed) { this.seed = seed; this.feet = null; this.x = this.y = this.a = 0; this.rage = 0; }
    draw(g, x, y, a, state, t, dt) {
      const vx = (x - this.x) / Math.max(dt, .001), vy = (y - this.y) / Math.max(dt, .001), jump = Math.hypot(x - this.x, y - this.y) > 3; this.x = x; this.y = y; this.a = a; this.rage += ((state ? 1 : 0) - this.rage) * Math.min(1, dt * 5);
      const T = Math.floor(t * 14) / 14, rag = this.rage, c = Math.cos(a), s = Math.sin(a), W = (f, l, z) => [x + c * f - s * l, y + s * f + c * l, z], sp = Math.min(1.4, Math.hypot(vx, vy) / 5), n = k => hash(k + Math.floor(t * 11) * 3.1 + this.seed) - .5;
      if (!this.feet || jump) this.feet = LIMB.map(([f, l]) => ({ p: W(f, l * 1.3, .04), q: null, t: 1 }));
      const pel = W(-.25, .05 * Math.sin(t * 3), 2.35 + .05 * Math.sin(t * 6.3) * sp), chest = W(.42 + rag * .22, .06 * Math.sin(t * 2.1), 3.25 + rag * .12), nape = W(.86 + rag * .34, n(1) * .10, 3.62 - rag * .10), skull = W(1.12 + rag * .52, n(2) * .14 * (1 + rag), 3.42 - rag * .24 + n(3) * .06);
      this.feet.forEach((F, i) => {
        const [f, l, z, back] = LIMB[i], want = add(W(f * (1 + .2 * rag), l * 1.45, .04), [vx, vy, 0], .16), miss = Math.hypot(want[0] - F.p[0], want[1] - F.p[1]);
        if (F.t >= 1 && miss > .75 + .25 * (i % 2) && (this.feet[i ^ 1].t >= 1 || miss > 1.8)) { F.q = F.p.slice(); F.to = want; F.t = 0; }
        if (F.t < 1) { F.t = Math.min(1, F.t + dt * (4 + sp * 5)); const e = F.t * F.t * (3 - 2 * F.t); F.p = mix(F.q, F.to, e); F.p[2] = .04 + Math.sin(e * Math.PI) * (.5 + .5 * sp); }
        const root = add(back ? pel : chest, sub(W(0, l * .55, 0), [x, y, 0])), out = sub(W(back ? -1 : -.25, l * (back ? .9 : 2.1), back ? .55 : .9), [x, y, 0]), L = back ? 1.55 : 2.05, el = bend(root, F.p, L, L * 1.02, out);
        this.wires(g, root, el, .085, .05, 5, i * 20 + 1, T); this.wires(g, el, F.p, .055, .02, 4, i * 20 + 9, T);
        for (let k = 0; k < 4; k++) { const an = a + (k - 1.5) * .55 + (back ? Math.PI * .0 : 0), tip = [F.p[0] + Math.cos(an) * .42, F.p[1] + Math.sin(an) * .42, .02 + (F.t < 1 ? .05 : 0)], kn = [F.p[0] + Math.cos(an) * .2, F.p[1] + Math.sin(an) * .2, F.p[2] + .16]; g.tube(F.p, kn, .022, .018, DARK, .16); g.tube(kn, tip, .018, .006, DARK, .16); }
      });
      this.wires(g, pel, chest, .20, .24, 11, 100, T); this.wires(g, chest, nape, .17, .11, 8, 130, T); this.wires(g, nape, skull, .10, .16, 6, 150, T);
      g.tube(pel, chest, .13, .17, DARK, .1); g.tube(chest, nape, .16, .09, DARK, .1); g.tube(nape, skull, .09, .13, DARK, .1);
      for (let k = 0; k < 44; k++) {        // 頭: からまった針金の輪。怒ると広がる
        const u = hash(k * 3.3 + this.seed) * 6.28, v = hash(k * 7.7) * 3.14, r = .20 + .10 * hash(k * 5.1) + rag * .10 * hash(k * 9.1 + Math.floor(t * 9)), at = q => add(skull, [Math.cos(u + q) * Math.sin(v) * r, Math.sin(u + q) * Math.sin(v) * r, Math.cos(v + q * .7) * r * 1.15]); g.tube(at(0), at(.9), .022, .02, DARK, .16); g.tube(at(.9), at(1.8), .02, .008, DARK, .16);
      }
      for (let k = 0; k < 12; k++) { let p = k < 6 ? mix(pel, chest, hash(k)) : mix(chest, skull, hash(k)), h = p[2]; const dx = n(k * 4) * .25; for (let i = 0; i < 4; i++) { const q = [p[0] + (hash(k * 9 + i) - .5) * .22 + dx * .4 * Math.sin(t * 2 + i), p[1] + (hash(k * 8 + i) - .5) * .22, p[2] - .16 - .16 * hash(k + 40)]; g.tube(p, q, .014 - i * .002, .012 - i * .002, DARK, .4); p = q; } }
    }
    wires(g, a, b, ra, rb, n, seed, T) {
      const d = sub(b, a), l = len(d) || 1, u = d.map(v => v / l), x = Math.abs(u[2]) < .9 ? [u[1], -u[0], 0] : [0, u[2], -u[1]], m = len(x), ex = x.map(v => v / m), ey = [u[1] * ex[2] - u[2] * ex[1], u[2] * ex[0] - u[0] * ex[2], u[0] * ex[1] - u[1] * ex[0]];
      for (let k = 0; k < n; k++) { let p = null; const o = hash(seed + k) * 6.28, tw = (hash(seed + k * 2.7) - .5) * 5; for (let i = 0; i <= 4; i++) { const t = i / 4, r = (ra + (rb - ra) * t) * (.55 + .75 * hash(seed * 1.3 + k * 4.1 + i)) + .02 * (hash(seed + i + T * 14 + k) - .5), an = o + tw * t, q = add(add(add(a, d, t), ex, Math.cos(an) * r), ey, Math.sin(an) * r); if (p) g.tube(p, q, .034 * (1 - .35 * t) * (ra * 6 + .45), .03 * (1 - .35 * t) * (rb * 6 + .4), DARK, .16); p = q; } }
    }
  }

  // ---- 置いてあるもの
  const STEEL = [.33, .35, .36];
  function breaker(g, b, power, t) {
    const [x, y, d] = b, [dx, dy] = DIR[d], a = (d + 2) * Math.PI / 2, P = (o, s, z) => [x + .5 + dx * (.5 - o) + dy * s, y + .5 + dy * (.5 - o) - dx * s, z], on = power >= 1, blink = on ? 1 : Math.sin(t * 5) > 0 ? 1 : .08;
    g.box(P(.13, 0, 2.15), [.13, .42, .62], a, STEEL, { gloss: .4 }); g.box(P(.27, 0, 2.15), [.018, .375, .57], a, [.38, .40, .41], { gloss: .45 }); g.box(P(.30, .02, 2.42), [.006, .15, .15], a, [1, 1, 1], { style: 1, tile: 10 });
    g.box(P(.30, 0, 1.92), [.02, .10, .17], a, [.05, .05, .05]); g.box(P(.36, 0, 1.92 + (on ? .10 : -.10) + (on ? 0 : power * .2)), [.07, .035, .035], a, on ? [.06, .5, .1] : [.6, .05, .03], { gloss: .3 });
    g.box(P(.30, -.25, 2.60), [.02, .038, .038], a, [.1, .1, .1], { emit: on ? [.1, 3, .4] : [5 * blink, .16 * blink, .08 * blink] }); g.tube(P(.12, .2, 2.75), P(.12, .2, H), .045, .045, STEEL, .3); g.tube(P(.12, -.12, 2.75), P(.12, -.12, H), .03, .03, STEEL, .3);
  }
  function exit(g, e, open, t) {
    const [x, y, d] = e, [dx, dy] = DIR[d], a = (d + 2) * Math.PI / 2, P = (o, s, z) => [x + .5 + dx * (.5 - o) + dy * s, y + .5 + dy * (.5 - o) - dx * s, z], F = [.20, .21, .21];
    g.box(P(.06, .86, 1.80), [.07, .08, 1.80], a, F, { gloss: .3 }); g.box(P(.06, -.86, 1.80), [.07, .08, 1.80], a, F, { gloss: .3 }); g.box(P(.06, 0, 3.66), [.07, .94, .08], a, F, { gloss: .3 });
    if (open) g.box(P(.015, 0, 1.79), [.015, .78, 1.79], a, [0, 0, 0], { emit: [3.4, 3.5, 3.6] });
    else { g.box(P(.04, 0, 1.79), [.035, .77, 1.78], a, [.34, .38, .37], { style: 2, gloss: .35 }); g.box(P(.13, 0, 1.72), [.045, .62, .055], a, [.5, .5, .5], { gloss: .6 }); }
    const k = open ? 1.5 : .28 + (Math.sin(t * 31) * Math.sin(t * 7.3) > .7 ? .25 : 0); g.box(P(.10, 0, 4.12), [.10, .62, .25], a, [.2, .2, .2], { style: 1, tile: 8, emit: [k, k, k] });
  }
  function water(g, w, t) {
    const x = w[0] + .5, y = w[1] + .5; g.tube([x, y, .13], [x, y, .36], .115, .115, [.62, .68, .70], .9); g.tube([x, y, .36], [x, y, .52], .105, .045, [.62, .68, .70], .9); g.tube([x, y, .54], [x, y, .58], .055, .055, [.10, .28, .50], .5); g.tube([x, y, .2], [x, y, .3], .122, .122, [.12, .34, .55], .2);
  }
  return { person, Thing, breaker, exit, water, BAND };
})();
