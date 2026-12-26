// 地図とルールの検査。 node test/test_rules.js [地図の数] [対戦の数]
"use strict";
const assert = require("assert"), Level = require("../web/level.js"), Rules = require("../web/rules.js"), { N, FAR } = Level;
const maps = +process.argv[2] || 150, games = +process.argv[3] || 24;

let floorSum = 0, lampSum = 0, t0 = Date.now();
for (let s = 1; s <= maps; s++) {
  const L = new Level(s * 7919, 3 + s % 3), D = L.flood(L.start); let floor = 0, lost = 0, on = 0;
  for (let i = 0; i < N * N; i++) { if (!L.solid[i]) { floor++; if (D[i] === FAR) lost++; } if (L.lamp[i] === 1) on++; if (L.lamp[i]) assert(!L.solid[i] || L.kind[i], "lamp in wall"); }
  assert.strictEqual(lost, 0, "unreachable floor, seed " + s); assert.strictEqual(L.breakers.length, 3 + s % 3);
  for (const b of [L.exit, ...L.breakers]) { assert.strictEqual(L.solid[b[1] * N + b[0]], 0); const [dx, dy] = Level.DIR[b[2]]; assert.strictEqual(L.solid[(b[1] + dy) * N + b[0] + dx], 255); }
  const all = [L.exit, ...L.breakers]; for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) assert(Math.hypot(all[i][0] - all[j][0], all[i][1] - all[j][1]) > 8, "too close, seed " + s);
  assert(D[L.exit[1] * N + L.exit[0]] > 60, "exit near, seed " + s); assert(L.waters.length === 5 && L.art.length > 5);
  const M = new Level(s * 7919, 3 + s % 3); assert.deepStrictEqual([...M.solid], [...L.solid]); assert.deepStrictEqual(M.breakers, L.breakers);
  floorSum += floor; lampSum += on;
}
console.log(`maps ok: ${maps}  floor ${(floorSum / maps / N / N * 100).toFixed(0)}%  lit panels ${(lampSum / maps / 2).toFixed(0)}  ${((Date.now() - t0) / maps / 2).toFixed(1)}ms each`);

// 自動で遊ぶ人: 地図を知っている（人間よりは有利）。見られたら走って逃げ、仲間を助ける
function play(seed, mode, n) {
  const rand = Level.rng(seed ^ 0x5bd1e995), G = new Rules(seed, mode, rand, n), L = G.level, dt = 1 / 15, stam = Array(n).fill(1), brain = Array.from({ length: n }, () => ({})), log = {};
  for (let i = 0; i < n; i++) G.add(i, "bot" + i);
  const step = (p, i, goal, run) => {
    const b = brain[i], key = goal[1] * N + goal[0]; if (b.key !== key) { b.key = key; b.D = L.flood(goal); }
    let c = [Math.floor(p.x), Math.floor(p.y)], d = b.D[c[1] * N + c[0]], aim = [goal[0] + .5, goal[1] + .5];
    for (let s = 0; s < 6 && d > 0 && d < FAR; s++) { const q = Level.DIR.map(([a, e]) => [c[0] + a, c[1] + e]).find(q => b.D[q[1] * N + q[0]] < d); if (!q || s && !L.clear(p.x, p.y, q[0] + .5, q[1] + .5)) break; c = q; d--; aim = [c[0] + .5, c[1] + .5]; }
    run = run && stam[i] > .05; stam[i] = Math.max(0, Math.min(1, stam[i] + (run ? -dt / 7 : dt / 9)));
    const f = Math.hypot(aim[0] - p.x, aim[1] - p.y) || 1, v = Math.min(f, (run ? 7.2 : 3.7) * dt), m = { x: p.x + (aim[0] - p.x) / f * v, y: p.y + (aim[1] - p.y) / f * v, a: Math.atan2(aim[1] - p.y, aim[0] - p.x), p: 0, l: 1, c: 0, r: run ? 1 : 0 };
    if (!L.fits(m.x, m.y, .33)) { m.x = Math.floor(p.x) + .5; m.y = Math.floor(p.y) + .5; } assert(G.move(p.id, m) || true);
  };
  while (!G.result && G.time < 1500) {
    [...G.players.values()].forEach((p, i) => {
      G.use(p.id, false); if (p.lost || p.down !== null) return;
      const foe = G.things.filter(t => t.state === "chase" || t.state === "stare").map(t => [Math.hypot(t.x - p.x, t.y - p.y), t]).sort((a, b) => a[0] - b[0])[0];
      if (foe && foe[0] < 16) { const E = L.flood([Math.floor(foe[1].x), Math.floor(foe[1].y)]), M = L.flood([Math.floor(p.x), Math.floor(p.y)]); let best = null, s = -1e9; for (let k = 0; k < 250; k++) { const c = Math.floor(rand() * N * N); if (L.solid[c] || M[c] > 40) continue; const v = Math.min(E[c], 60) - M[c] * .8 + (M[c] < E[c] * .85 ? 20 : -40); if (v > s) { s = v; best = [c % N, c / N | 0]; } } const b = brain[i]; if (!b.flee || G.time > b.till || M[b.flee[1] * N + b.flee[0]] < 3) { b.flee = best; b.till = G.time + 2; } return step(p, i, b.flee || L.start, true); }
      const hurt = G.living.find(o => o !== p && o.down !== null && !o.self); if (hurt) { if (Math.hypot(hurt.x - p.x, hurt.y - p.y) < 1.8) return G.use(p.id, true); return step(p, i, [Math.floor(hurt.x), Math.floor(hurt.y)], false); }
      if (G.open) return step(p, i, L.exit, false);
      const left = L.breakers.map((b, k) => [b, k]).filter(([, k]) => G.power[k] < 1), D = L.flood([Math.floor(p.x), Math.floor(p.y)]), b = left.sort((x, y) => D[x[0][1] * N + x[0][0]] - D[y[0][1] * N + y[0][0]])[Math.min(i, left.length - 1)][0];
      if (G.near(p, b) && Math.hypot(p.x - b[0] - .5, p.y - b[1] - .5) < 1) return G.use(p.id, true); step(p, i, b, false);
    });
    G.step(dt); for (const e of G.events) log[e[0]] = (log[e[0]] || 0) + 1; G.events = []; JSON.stringify(G.view());
    for (const t of G.things) assert(!L.at(t.x, t.y), "thing in wall");
  }
  return { result: G.result, time: G.time, log };
}
// 4つ目の引数で、1組だけ試せる（同時に動かして速くするため）
for (const [mode, n] of [[0, 1], [0, 3], [1, 1], [1, 2], [1, 3], [2, 4]].filter((_, i) => !process.argv[4] || +process.argv[4] === i)) {
  t0 = Date.now(); const out = Array.from({ length: games }, (_, i) => play(i * 104729 + 11, mode, n)), won = out.filter(o => o.result === "win"), sum = k => (out.reduce((a, o) => a + (o.log[k] || 0), 0) / games).toFixed(1);
  console.log(`mode ${mode} players ${n}: win ${won.length}/${games}  ${(won.reduce((a, o) => a + o.time, 0) / (won.length || 1) / 60).toFixed(1)}min  seen ${sum("seen")} down ${sum("down")} saved ${sum("saved")} stuck ${out.filter(o => !o.result).length}  ${((Date.now() - t0) / games).toFixed(0)}ms`);
}
// 手で確かめる約束
{
  const G = new Rules(5, 1), a = G.add(0, "a"), b = G.add(1, "b"); G.things = [];
  assert.strictEqual(G.move(0, { x: a.x + 20, y: a.y, a: 0, p: 0 }), false); assert.strictEqual(G.move(0, { x: NaN, y: 0, a: 0, p: 0 }), true); assert(isFinite(a.x));
  a.down = 0; G.use(1, true); b.x = a.x; b.y = a.y; for (let i = 0; i < 60; i++) G.step(1 / 15); assert.strictEqual(a.down, null);
  a.down = G.time; b.x = G.level.breakers[0][0] + .5; b.y = G.level.breakers[0][1] + .5; G.use(1, false); for (let i = 0; i < 80 * 15; i++) G.step(1 / 15); assert.strictEqual(a.lost, true);
  G.use(1, true); for (let i = 0; i < 70; i++) G.step(1 / 15); assert.strictEqual(G.power[0], 1); assert.strictEqual(a.lost, false);
  G.power = G.power.map(() => 1); G.open = true; for (const p of [a, b]) { p.x = G.level.exit[0] + .5; p.y = G.level.exit[1] + .5; } G.step(.05); assert.strictEqual(G.result, "win");
  const S = new Rules(6, 1, Math.random, 1), c = S.add(0, "c"); c.water = true; S.catch({ }, c); for (let i = 0; i < 90; i++) { S.things = []; S.step(1 / 15); } assert.strictEqual(c.down, null); S.catch({ }, c); S.things = []; S.step(.05); assert.strictEqual(S.result, "lose");
  console.log("rules ok");
}
