// 暗闇を歩く画面の共通部分: 描画、操作、音。play.html（1作目）と duo.html（2作目）で使う。
"use strict";
const $ = id => document.getElementById(id);
const W = 320, H = 180, FOV = 1.12, WALK = 1.9, RUN = 3.2, R = .2;
const canvas = $("view"), zbuf = new Float32Array(W);
let ctx = null, frame = null, px = null;
let map = null, state = null, me = { x: 1.5, y: 1.5, a: 0, p: 0 }, moving = false, running = false, bob = 0, ghosts = [], hurt = 0, active = false;

// ---- 模様と絵。画像ファイルは使わず、その場で描く
const T = 32;
function texture(paint) { const t = new Float32Array(T * T * 3); for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) t.set(paint(x, y), (y * T + x) * 3); return t; }
const noise = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
const wallTex = texture((x, y) => {
  const row = y >> 3, joint = y % 8 === 0 || (x + (row % 2) * 8) % 16 === 0, n = noise(x, y) * 26 - 13, stain = Math.max(0, noise(x >> 2, 7) * 46 - y) * .9;
  const v = joint ? 52 : 118 + n; return [v - stain * .5, v * .93 - stain, v * .82 - stain];
});
const doorTex = texture((x, y) => {
  if (x < 2 || x > 29 || y < 2) return [60, 56, 50];
  const stripe = y > 12 && y < 19 && ((x + y) >> 2) % 2, v = (y % 4 ? 92 : 58) + noise(x, y) * 14; return stripe ? [196, 142, 34] : [v * .8, v * .86, v];
});
function sprite(paint) { const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"); paint(g); return g.getImageData(0, 0, 64, 64).data; }
const ghostArt = angry => sprite(g => {
  const body = g.createLinearGradient(0, 4, 0, 64); body.addColorStop(0, "#dfe6e2"); body.addColorStop(.55, "#aab7b2"); body.addColorStop(1, "rgba(120,140,135,0)");
  g.fillStyle = body; g.beginPath(); g.moveTo(14, 64); g.bezierCurveTo(16, 40, 16, 30, 18, 20); g.bezierCurveTo(20, 2, 44, 2, 46, 20); g.bezierCurveTo(48, 30, 48, 40, 50, 64); g.fill();
  g.fillStyle = "#0b0d0d"; g.beginPath(); g.moveTo(17, 40); g.bezierCurveTo(12, 18, 18, 1, 32, 1); g.bezierCurveTo(46, 1, 52, 18, 47, 40); g.bezierCurveTo(46, 26, 42, 13, 34, 11); g.bezierCurveTo(24, 12, 19, 25, 17, 40); g.fill();
  g.beginPath(); g.ellipse(26, 22, 3.2, 4.4, 0, 0, 7); g.ellipse(38, 22, 3.2, 4.4, 0, 0, 7); g.fill();
  g.beginPath(); g.ellipse(32, 33, angry ? 4.5 : 2.5, angry ? 7.5 : 2, 0, 0, 7); g.fill();
  if (angry) { g.fillStyle = "#ff2a12"; g.fillRect(25, 21, 2, 2); g.fillRect(37, 21, 2, 2); }
});
const gateTex = texture((x, y) => {
  const bar = x % 8 < 3, rail = y % 15 < 2; if (!bar && !rail) return [9, 9, 10];
  const v = (bar ? [70, 118, 82][x % 8] : 96) + noise(x, y) * 16; return [v, v * .94, v * .86];
});
const ART = {
  wander: ghostArt(false), wanderAngry: ghostArt(true),
  fuse: sprite(g => { g.fillStyle = "#cfd4d8"; g.fillRect(27, 40, 10, 4); g.fillRect(27, 56, 10, 4); g.fillStyle = "#ff5a2a"; g.fillRect(28, 44, 8, 12); g.fillStyle = "#ffd9a0"; g.fillRect(31, 45, 2, 10); }),
  exit: sprite(g => { g.strokeStyle = "#2fae5f"; g.lineWidth = 4; g.strokeRect(16, 14, 32, 50); g.fillStyle = "#0c3a1e"; g.fillRect(18, 16, 28, 48); g.fillStyle = "#4dff97"; g.fillRect(20, 2, 24, 9); g.fillStyle = "#063"; g.font = "bold 8px sans-serif"; g.fillText("出口", 24, 9.5); }),
  mark: sprite(g => { g.fillStyle = "#ffb63d"; g.beginPath(); g.moveTo(22, 24); g.lineTo(42, 24); g.lineTo(32, 40); g.fill(); g.fillRect(28, 10, 8, 14); })
};

// ---- 地図
const solid = (x, y) => { const i = y * map.n + x; return x < 0 || y < 0 || x >= map.n || y >= map.n || map.wall[i] === 1 ? 1 : map.wall[i]; };
const fits = (x, y) => !solid(x - R | 0, y - R | 0) && !solid(x + R | 0, y - R | 0) && !solid(x - R | 0, y + R | 0) && !solid(x + R | 0, y + R | 0);

// 画面ごとに変えられる部分。draw を入れると、下の描画の代わりに使う。look は見回せるか、pitch は上下も見るか、speed はマウスの速さ。
// things は置いてある物の一覧、lamp は自分の灯りの強さ、glow はほかの光
const hooks = { things: () => [], lamp: () => 1, glow: () => 0, act: () => {}, frozen: () => false, look: () => true, pitch: false, speed: () => 1, draw: null, turnWithQE: true };
/// 届いた幽霊の情報 [x, y, 種類, 追跡中か, 番号] を、なめらかに動かせる形で取り込む
function setGhosts(list) {
  ghosts = list.map((g, i) => {
    const id = g[4] === undefined ? i : g[4], old = ghosts.find(o => o.id === id), jump = !old || Math.hypot(old.tx - g[0], old.ty - g[1]) > 1;
    return { id, x: jump ? g[0] : old.x, y: jump ? g[1] : old.y, tx: g[0], ty: g[1], kind: g[2], angry: g[3] };
  });
}

// ---- 描画
function draw(now) {
  if (!ctx) { ctx = canvas.getContext("2d"); frame = ctx.createImageData(W, H); px = new Uint32Array(frame.data.buffer); }
  const near = state ? state.near : 99, lights = state && state.l || [];
  // 幽霊が近いほど懐中電灯がちらつく
  const fear = Math.max(0, 1 - near / 5), power = 1 - fear * (Math.random() < .25 ? .75 : .15) + Math.sin(now / 90) * .015;
  const lamp = power * 2 * hooks.lamp(), horizon = H / 2 + Math.sin(bob * 2) * (moving ? 2.2 : .4), cos = Math.cos(me.a), sin = Math.sin(me.a), plane = Math.tan(FOV / 2);
  const area = (x, y) => { let v = 0; for (const l of lights) { const d = Math.hypot(x - l[0] - .5, y - l[1] - .5); if (d < 3.2) v = Math.max(v, .95 - d * .3); } return v; };
  const beam = new Float32Array(W); for (let c = 0; c < W; c++) { const s = (c / W - .5) * 2.1; beam[c] = s * s; }
  const put = (i, r, g, b, v) => { px[i] = 0xff000000 | Math.min(255, b * v) << 16 | Math.min(255, g * v) << 8 | Math.min(255, r * v); };
  for (let c = 0; c < W; c++) {
    const k = (c / W * 2 - 1) * plane, dx = cos - sin * k, dy = sin + cos * k;
    let mx = me.x | 0, my = me.y | 0;
    const ddx = Math.abs(1 / dx), ddy = Math.abs(1 / dy), sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    let tx = (dx < 0 ? me.x - mx : mx + 1 - me.x) * ddx, ty = (dy < 0 ? me.y - my : my + 1 - me.y) * ddy, side = 0, hit = 0;
    for (let i = 0; i < 64 && !hit; i++) { if (tx < ty) { tx += ddx; mx += sx; side = 0; } else { ty += ddy; my += sy; side = 1; } hit = solid(mx, my); }
    const d = Math.max(.05, side ? ty - ddy : tx - ddx), hx = me.x + dx * d, hy = me.y + dy * d;
    zbuf[c] = d;
    const h = H / d, top = horizon - h / 2, u = ((side ? hx : hy) % 1 * T) | 0, tex = hit === 2 ? doorTex : hit === 3 ? gateTex : wallTex, wallLight = area(hx, hy) + hooks.glow(hx, hy, true), fall = lamp / (1 + d * d * .2);
    for (let y = 0, i = c; y < H; y++, i += W) {
      const e = (y / H - .52) * 1.7, spot = Math.exp(-(beam[c] + e * e) * 2.6);
      if (y >= top && y < top + h) {
        const o = ((((y - top) / h * T) | 0) * T + u) * 3, v = (spot * fall + wallLight + .012) * (side ? .8 : 1);
        put(i, tex[o], tex[o + 1], tex[o + 2], v);
      } else {
        const floor = y > horizon, r = H / 2 / Math.max(.5, floor ? y - horizon : horizon - y);
        if (r > 14) { px[i] = 0xff000000; continue; }
        const fx = me.x + dx * r, fy = me.y + dy * r, v = spot * lamp / (1 + r * r * .2) + (lights.length ? area(fx, fy) : 0) + (floor && r < 9 ? hooks.glow(fx, fy, false) : 0) + .008;
        const tile = ((fx * 2 | 0) + (fy * 2 | 0)) % 2 ? 74 : 60, n = noise(fx * 16 | 0, fy * 16 | 0) * 14;
        if (floor) put(i, tile + n, tile * .9 + n, tile * .74 + n, v); else put(i, 40 + n, 38 + n, 36 + n, v);
      }
    }
  }
  // 物と幽霊は遠い順に描く
  const things = hooks.things(now);
  for (const g of ghosts) things.push([g.x, g.y, ART[g.kind + (g.angry ? 'Angry' : '')] || ART[g.kind], g.kind === 'listener' ? .05 : .16, g.kind === 'statue' ? 1 : .92, g.kind === 'statue' ? 0 : Math.sin(now / 260 + g.x) * .05]);
  for (const t of things) t.d = Math.hypot(t[0] - me.x, t[1] - me.y);
  things.sort((a, b) => b.d - a.d);
  for (const t of things) {
    const rx = t[0] - me.x, ry = t[1] - me.y, z = rx * cos + ry * sin, s = -rx * sin + ry * cos;
    if (z < .15) continue;
    const size = H / z, cx = (s / z / plane + 1) * W / 2, top = horizon - size / 2 + (t[5] || 0) * size, glow = t[3], lit = area(t[0], t[1]) + hooks.glow(t[0], t[1], true) * .8;
    for (let c = Math.max(0, cx - size / 2 | 0); c < Math.min(W, cx + size / 2); c++) {
      if (z > zbuf[c]) continue;
      const u = ((c - cx + size / 2) / size * 64) | 0;
      for (let y = Math.max(0, Math.ceil(top)); y < Math.min(H, top + size); y++) {
        const o = ((((y - top) / size * 64) | 0) * 64 + u) * 4, alpha = t[2][o + 3] / 255 * t[4];
        if (alpha < .05) continue;
        const e = (y / H - .52) * 1.7, v = Math.min(1.25, glow + lit + Math.exp(-(beam[c] + e * e) * 2.6) * lamp / (1 + z * z * .2));
        const i = y * W + c, p = px[i], a = 1 - alpha;
        px[i] = 0xff000000 | Math.min(255, (p >> 16 & 255) * a + t[2][o + 2] * v * alpha) << 16 | Math.min(255, (p >> 8 & 255) * a + t[2][o + 1] * v * alpha) << 8 | Math.min(255, (p & 255) * a + t[2][o] * v * alpha);
      }
    }
  }
  ctx.putImageData(frame, 0, 0);
}

// ---- 操作
const keys = new Set(), stick = { x: 0, y: 0 }; let runTouch = false;
addEventListener("keydown", e => { if (active && e.target.tagName !== "INPUT") { if (!e.repeat) hooks.act(e.code, true); keys.add(e.code); if (/Arrow|Space/.test(e.code)) e.preventDefault(); } });
addEventListener("keyup", e => { keys.delete(e.code); if (active) hooks.act(e.code, false); });
addEventListener("blur", () => keys.clear());
canvas.addEventListener("click", () => { sound(); if (active && canvas.requestPointerLock && !document.body.classList.contains("touch")) { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } });
/// 視点を回す。上下は真上と真下まで
function turn(a, p) { if (!hooks.look()) return; me.a += a; if (hooks.pitch) me.p = Math.max(-1.5, Math.min(1.5, me.p + p)); }
// マウスを固定できない場合も、ボタンを押したまま動かせば見回せる
addEventListener("mousemove", e => { if (document.pointerLockElement === canvas || active && e.buttons & 1 && e.target === canvas) { const v = .0026 * hooks.speed(); turn(e.movementX * v, -e.movementY * v); } });
let look = null, move = null;
addEventListener("touchstart", e => {
  document.body.classList.add("touch");
  for (const t of e.changedTouches) {
    if (t.target.closest("#lobby, .tool")) continue;
    if (t.target.closest("#run")) { runTouch = !runTouch; $("run").classList.toggle("on", runTouch); }
    else if (t.clientX < innerWidth / 2) move = { id: t.identifier, x: t.clientX, y: t.clientY };
    else look = { id: t.identifier, x: t.clientX, y: t.clientY };
  }
});
addEventListener("touchmove", e => {
  for (const t of e.changedTouches) {
    if (look && t.identifier === look.id) { turn((t.clientX - look.x) * .007, (look.y - t.clientY) * .007); look.x = t.clientX; look.y = t.clientY; }
    if (move && t.identifier === move.id) {
      const x = (t.clientX - move.x) / 50, y = (t.clientY - move.y) / 50, n = Math.max(1, Math.hypot(x, y)); stick.x = x / n; stick.y = y / n;
      $("stick").firstChild.style.transform = `translate(${stick.x * 36}px,${stick.y * 36}px)`;
    }
  }
});
const lift = e => { for (const t of e.changedTouches) { if (look && t.identifier === look.id) look = null; if (move && t.identifier === move.id) { move = null; stick.x = stick.y = 0; $("stick").firstChild.style.transform = ""; } } };
addEventListener("touchend", lift); addEventListener("touchcancel", lift);

function control(dt) {
  const down = (...k) => k.some(c => keys.has(c)) ? 1 : 0;
  const up = down("ArrowUp") - down("ArrowDown");
  turn((down("ArrowRight") - down("ArrowLeft") + (hooks.turnWithQE ? down("KeyE") - down("KeyQ") : 0)) * 2.3 * dt, up * 1.6 * dt);
  let f = down("KeyW") - down("KeyS") + (hooks.pitch ? 0 : up) - stick.y, s = down("KeyD") - down("KeyA") + stick.x;
  const n = Math.hypot(f, s);
  moving = n > .1; running = moving && (keys.has("ShiftLeft") || keys.has("ShiftRight") || runTouch);
  if (!moving) return;
  const v = (running ? RUN : WALK) * dt * Math.min(1, n) / n, x = (Math.cos(me.a) * f - Math.sin(me.a) * s) * v, y = (Math.sin(me.a) * f + Math.cos(me.a) * s) * v;
  if (fits(me.x + x, me.y)) me.x += x;
  if (fits(me.x, me.y + y)) me.y += y;
  const before = Math.sin(bob); bob += dt * (running ? 9 : 5.5);
  if (before < 0 !== Math.sin(bob) < 0) noiseBurst(running ? .16 : .07, 240, .07);
}

// ---- 音
let audio = null, hum = null, beat = 0;
function sound() {
  if (audio) { if (audio.state === "suspended") audio.resume(); return; }
  audio = new AudioContext();
  hum = audio.createGain(); hum.gain.value = .05; hum.connect(audio.destination);
  for (const f of [41, 61.6, 87.5]) { const o = audio.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; const l = audio.createBiquadFilter(); l.type = "lowpass"; l.frequency.value = 130; o.connect(l).connect(hum); o.start(); }
}
function tone(f, to, sec, vol, type = "sine", pan = 0) {
  if (!audio) return; const o = audio.createOscillator(), g = audio.createGain(), p = audio.createStereoPanner(), t = audio.currentTime;
  o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + sec); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + sec); p.pan.value = pan;
  o.connect(g).connect(p).connect(audio.destination); o.start(); o.stop(t + sec);
}
function noiseBurst(vol, freq, sec) {
  if (!audio) return; const b = audio.createBuffer(1, audio.sampleRate * sec, audio.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = audio.createBufferSource(), l = audio.createBiquadFilter(), g = audio.createGain(); s.buffer = b; l.type = "lowpass"; l.frequency.value = freq; g.gain.value = vol; s.connect(l).connect(g).connect(audio.destination); s.start();
}
function ambience(dt) {
  if (!audio || !state) return;
  beat -= dt;
  if (state.near < 7 && beat <= 0) { beat = .35 + state.near * .13; const v = .5 * (1 - state.near / 8); tone(62, 38, .16, v); setTimeout(() => tone(54, 34, .16, v * .7), 130); }
  for (const g of ghosts) if (Math.random() < dt * .35) { const a = Math.atan2(g.y - me.y, g.x - me.x) - me.a; tone(260 + Math.random() * 120, 150, 1.4, .07 / Math.max(1, state.near * .5), "triangle", Math.sin(a)); }
}

// ---- 画面の文字と、毎回の処理
let sayTimer = 0;
function say(text, ms = 2600) { $("say").textContent = text; $("say").style.opacity = 1; clearTimeout(sayTimer); sayTimer = setTimeout(() => $("say").style.opacity = 0, ms); }
let net = null;   // それぞれの画面で Midnight() の結果を入れる
let last = performance.now(), sent = 0;
function loop(now) {
  if (!net) return requestAnimationFrame(loop);
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (map) {
    if (active) {
      if (!hooks.frozen()) control(dt); else moving = running = false;
      for (const g of ghosts) { g.x += (g.tx - g.x) * Math.min(1, dt * 10); g.y += (g.ty - g.y) * Math.min(1, dt * 10); }
      ambience(dt);
      if (now - sent > 66) { sent = now; net.send({ t: "move", x: +me.x.toFixed(4), y: +me.y.toFixed(4), a: +me.a.toFixed(3), run: running }); }
    }
    hurt = Math.max(0, hurt - dt * .9); $("flash").style.opacity = hurt * .8;
    (hooks.draw || draw)(now);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
