// 画面・操作・通信をつなぐところ。
"use strict";
const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const LEVELS = ["かんたん", "ふつう", "むずかしい"], WALK = 3.7, SPRINT = 7.2, SNEAK = 1.9;
const me = { id: 0, x: 0, y: 0, a: 0, p: 0, low: 0, crouch: false, light: true, breath: 1, tired: false, stride: 0, speed: 0, roll: 0, wake: 9, aim: [1, 0, 0] };
let gfx = null, net = null, level = null, state = null, room = "", names = new Map(), mates = new Map(), things = [], playing = false, going = false, last = 0, sentAt = 0, power = 1, powerAt = 0, glitch = 0, shake = 0, fade = 0, noteAt = 0, typing = false, near = null, radarAt = 0, bars = 0, beatAt = 0, bipAt = 0, lines = 24, slow = 0, auto = 0, usedAt = false, bakeAt = 0;
const sound = new Sound();

// ---- 設定
const setting = { quality: "auto", tape: "2", bright: "100", fov: "74", mouse: "100", sound: "80", name: "" };
try { Object.assign(setting, JSON.parse(localStorage.getItem("backrooms-tape") || "{}")); } catch (e) {}
function apply(save) {
  const level = setting.quality === "auto" ? auto : 2 - setting.quality, q = [{ scale: 1, msaa: 4, shade: 5, mirror: 1, tall: 1080 }, { scale: .8, msaa: 2, shade: 2, mirror: 1, tall: 800 }, { scale: .62, msaa: 0, shade: 0, mirror: 0, tall: 620 }][level];
  if (gfx) { Object.assign(gfx.quality, q, { tape: [0, .45, .8, 1][setting.tape], gain: setting.bright / 100 }); }
  document.body.classList.toggle("classic", setting.tape === "3"); sound.loud(setting.sound / 100); if (save) try { localStorage.setItem("backrooms-tape", JSON.stringify(setting)); } catch (e) {}
}
for (const el of document.querySelectorAll("[data-set]")) { el.value = setting[el.dataset.set]; el.oninput = () => { setting[el.dataset.set] = el.value; auto = el.dataset.set === "quality" ? 0 : auto; apply(true); }; }

// ---- 入り口とロビー
function make(tag, text, parent, cls) { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
function button(text, parent, press, cls) { const b = make("button", text, parent, cls); b.type = "button"; b.onclick = () => { sound.start(); press(); }; return b; }
function panel(on) { const p = $("lobby"); p.textContent = ""; p.hidden = !on; $("hud").hidden = on; if (on && document.pointerLockElement) document.exitPointerLock(); return p; }
const HOWTO = [["WASD", "歩く"], ["Shift", "走る（音が出る）"], ["C", "しゃがむ（見つかりにくい）"], ["E 長押し", "ブレーカー・仲間を助ける"], ["F", "ライト"], ["G", "床に矢印テープ"], ["Q", "仲間に居場所を知らせる"], ["T", "チャット"]];
function entrance(problem) {
  const p = panel(true); playing = false; make("p", "TAPE 07  ／  1996.12.26", p, "tag"); make("h1", "BACKROOMS", p); make("p", "失われたテープ", p, "sub"); if (problem) make("p", problem, p, "problem");
  const n = make("input", "", p); n.maxLength = 10; n.placeholder = "なまえ"; n.value = setting.name; n.setAttribute("aria-label", "なまえ"); n.oninput = () => { setting.name = n.value; apply(true); };
  button("新しい部屋を作る", p, () => connect("")); const r = make("div", "", p, "row"), c = make("input", "", r); c.type = "tel"; c.maxLength = 6; c.placeholder = "部屋番号（6桁）"; c.setAttribute("aria-label", "部屋番号"); c.value = location.hash.replace(/\D/g, "").slice(0, 6);
  const go = () => { const v = c.value.replace(/\D/g, ""); if (v.length === 6) connect(v); else entrance("6桁の部屋番号を入れてください"); }; button("入る", r, go, "second"); c.onkeydown = e => { if (e.key === "Enter") { sound.start(); go(); } };
  make("p", "1〜4人用。ひとりでも遊べます。ヘッドホンがおすすめです。", p, "small"); make("p", "点滅する光・大きな音・こわい表現があります。", p, "small");
}
function connect(code) { const p = panel(true); make("p", "つないでいます…", p); if (net) net.close(); net = new Net(setting.name, code, m => receive(m)); }
let lobbyInfo = null, result = null;
function lobby() {
  if (!lobbyInfo || playing) return; const m = lobbyInfo, p = panel(true);
  if (result) { make("p", result.win ? "TAPE END" : "SIGNAL LOST", p, "tag"); make("h1", result.win ? "脱出成功" : "全滅…", p); make("p", result.win ? `${LEVELS[result.mode]}を ${Math.floor(result.time / 60)}分${result.time % 60}秒 で抜け出しました。` : `ブレーカーは ${result.done} / ${result.need} でした。声をかけ合って、もう一度。`, p, "sub"); }
  else { make("p", "TAPE 07", p, "tag"); make("h1", "BACKROOMS", p); }
  const c = make("p", "部屋番号 ", p, "code"); make("b", room, c); const list = make("div", "", p, "people"); for (const [id, n] of m.names) { const s = make("span", n + (id === me.id ? "（自分）" : ""), list); s.style.setProperty("--c", COLOR[id]); }
  const r = make("div", "", p, "row"); LEVELS.forEach((t, i) => button(t, r, () => net.send({ t: "mode", m: i }), i === m.mode ? "mode on" : "mode"));
  button(result ? "もう一度遊ぶ" : "始める", p, () => net.send({ t: "start" })); make("p", ["ブレーカー3つ。怪物はおそめ。", "ブレーカー4つ。", "ブレーカー5つ。怪物が2体。"][m.mode] + (m.names.length < 4 ? " 仲間には部屋番号を伝えてください。" : ""), p, "small");
  const h = make("div", "", p, "keys"); for (const [k, t] of HOWTO) { make("kbd", k, h); make("span", t, h); }
  make("p", "目的: 赤く光るブレーカーを全部入れて、非常口から全員で出る。電波の強さが、近づいた合図です。", p, "small"); button("部屋を出る", p, () => { net.close(); net = null; room = ""; lobbyInfo = result = null; history.replaceState(null, "", location.pathname + location.search); entrance(""); }, "link");
}
const COLOR = ["#ff6a55", "#6aa8ff", "#62d67c", "#ffb05a"];

// ---- 届いた知らせ
function receive(m) {
  if (m.t === "error") { net.close(); net = null; return entrance(m.m); }
  if (m.t === "cut") { const code = room; net.close(); if (!code) return entrance("接続が切れました"); playing = false; const p = panel(true); make("p", "接続が切れました。つなぎ直しています…", p); setTimeout(() => connect(code), 2500); return; }
  if (m.t === "joined") { room = m.room; me.id = m.id; history.replaceState(null, "", "#" + room); return; }
  if (m.t === "lobby") { names = new Map(m.names); lobbyInfo = m; if (!m.playing || !playing) { if (!m.playing) lobby(); } return; }
  if (m.t === "chat") return say(m.n, m.m, m.id);
  if (m.t === "news") return say("", m.n + (m.k === "in" ? " が入りました" : " の接続が切れました"));
  if (m.t === "start") return begin(m);
  if (m.t === "go") { going = true; me.wake = 0; note("ここは…どこだ？  赤く光るブレーカーを探そう", 7); return; }
  if (m.t === "end") { result = m; playing = false; sound.play(m.win ? "open" : "catch"); glitch = 1; return; }
  if (!playing) return;
  if (m.t === "fix") { me.x = m.x; me.y = m.y; } else if (m.t === "marks") gfx.marks(m.m); else if (m.t === "s") update(m);
}
function begin(m) {
  sound.start(); result = null; level = new Level(m.seed, m.count); gfx.load(level); gfx.marks(m.marks); mates = new Map(); state = null; things = []; playing = true; going = false; power = 1; fade = 0; glitch = 0; lines = 32; bakeAt = performance.now();
  Object.assign(me, { x: m.x, y: m.y, a: 0, p: 0, low: 0, crouch: false, light: true, breath: 1, tired: false, wake: 0, lost: false, down: -1 }); let best = -1; for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, d = level.ray(me.x, me.y, 2.6, me.x + Math.cos(a) * 60, me.y + Math.sin(a) * 60, 2.6); if (d > best) { best = d; me.a = a; } }
  panel(false); $("load").hidden = false; note(""); sentReady = false;
}
let sentReady = false;
function update(m) {
  const first = !state; state = m;
  for (const v of m.P) {
    const [id, x, y, a, p, f, down, rescue] = v; if (id === me.id) { const was = me.down; Object.assign(me, { down, rescue, lost: !!(f & 8), water: !!(f & 16), self: !!(f & 64) }); if (was < 0 && down >= 0 || me.lost || down >= 0) { if (Math.hypot(me.x - x, me.y - y) > .3) { me.x = x; me.y = y; } } continue; }
    let q = mates.get(id); if (!q) mates.set(id, q = { id, x, y, a, p, stride: 0, speed: 0, crouch: 0, fall: 0, foot: 0 }); Object.assign(q, { tx: x, ty: y, ta: a, tp: p, light: !!(f & 1), run: !!(f & 2), low: !!(f & 4), lost: !!(f & 8), call: !!(f & 32), busy: !!(f & 128), down, rescue }); if (Math.hypot(q.x - x, q.y - y) > 4) { q.x = x; q.y = y; }
  }
  for (const id of [...mates.keys()]) if (!m.P.some(v => v[0] === id)) mates.delete(id);
  m.X.forEach((v, i) => { let t = things[i]; if (!t) t = things[i] = { x: v[0], y: v[1], a: v[2], model: new Models.Thing(i * 7.3 + 1) }; t.tx = v[0]; t.ty = v[1]; t.ta = v[2]; t.s = v[3]; if (Math.hypot(t.x - t.tx, t.y - t.ty) > 4) { t.x = t.tx; t.y = t.ty; } });
  if (first) return; const who = id => id === me.id ? "あなた" : names.get(id) || "仲間", at = id => id === me.id ? null : mates.get(id) && [mates.get(id).tx, mates.get(id).ty];
  for (const [k, id, x] of m.e) switch (k) {
    case "seen": { const t = things[x]; if (t) sound.play("scream", [t.tx, t.ty]); if (id === me.id) { note("見つかった！ 走れ！", 3); glitch = .8; } break; }
    case "gone": if (glitch < .2) note("……行ったみたいだ", 3); break;
    case "down": sound.play(id === me.id ? "catch" : "scream", at(id)); if (id === me.id) { glitch = 1.2; shake = 1; note(x ? "アーモンドウォーターのおかげで、じきに起きられる" : mates.size ? "倒れた！ Qで仲間を呼ぼう" : "倒れた……", 5); } else note(who(id) + " が倒れた！" + (x ? "（自分で起きられる）" : " Eで助けよう"), 5); break;
    case "saved": sound.play("up"); note(id === me.id ? who(x) + " が助けてくれた" : who(id) + " が起き上がった", 4); break;
    case "self": if (id === me.id) sound.play("up"); note(who(id) + "は起き上がった", 3); break;
    case "lost": note(id === me.id ? "行方不明になった……仲間がブレーカーを入れれば戻れる" : who(id) + " が行方不明に。ブレーカーを入れると戻ってくる", 7); break;
    case "back": note(id === me.id ? "ブレーカーの前で目が覚めた" : who(id) + " が戻ってきた！", 5); if (id === me.id) me.wake = 0; break;
    case "water": if (id === me.id) { sound.play("pick"); note("アーモンドウォーターを拾った（1回だけ自力で起きられる）", 4); } break;
    case "breaker": { const b = level.breakers[x]; sound.play("breaker", [b[0] + .5, b[1] + .5]); const n = m.B.filter(v => v >= 1).length; note(`ブレーカー ${n} / ${m.B.length}  今の音で、何かが来る……`, 5); break; }
    case "open": sound.play("open"); note("非常口が開いた！ 電波をたよりに、全員で向かおう", 8); break;
    case "dark": sound.play("dark"); powerAt = performance.now(); note("停電だ……", 3); break;
    case "bright": sound.play("bright"); powerAt = performance.now(); break;
    case "ping": sound.play("call", at(id)); if (id !== me.id) note(who(id) + " が呼んでいる", 3); break;
    case "mark": sound.play("tape", at(id)); break;
  }
}
function note(text, sec = 3) { $("note").textContent = text; noteAt = performance.now() + sec * 1000; }
function say(name, text, id) { const p = make("p", "", $("log")); if (name) { const b = make("b", name + " ", p); b.style.color = COLOR[id] || "#fff"; } make("span", text, p); while ($("log").children.length > 7) $("log").firstChild.remove(); setTimeout(() => p.classList.add("old"), 11000); }

// ---- 操作
const keys = new Set(), stick = { x: 0, y: 0, run: false }, canvas = $("view");
function look(dx, dy) { if (!playing) return; const k = .0021 * setting.mouse / 100; me.a = wrap(me.a - dx * k); me.p = clamp(me.p - dy * k, -1.45, 1.45); }
function act(code) {
  if (!playing || !going) return; const free = !me.lost && me.down < 0;
  if (code === "KeyF" && free) { me.light = !me.light; sound.play("click"); } else if (code === "KeyC" && free) me.crouch = !me.crouch; else if (code === "KeyQ") net.send({ t: "ping" }); else if (code === "KeyG" && free) net.send({ t: "mark", a: me.a });
}
function use(on) { if (usedAt === on) return; usedAt = on; if (net && playing) net.send({ t: "use", on }); }
function chat(on) { typing = on; const c = $("chat"); c.hidden = !on; if (on) { keys.clear(); use(false); if (document.pointerLockElement) document.exitPointerLock(); c.value = ""; setTimeout(() => c.focus()); } else { c.blur(); if (playing) lock(); } }
$("chat").addEventListener("keydown", e => { e.stopPropagation(); if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter") { const v = Net.words($("chat").value, 80); if (v && net) net.send({ t: "chat", m: v }); chat(false); } else if (e.key === "Escape") chat(false); });
addEventListener("keydown", e => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return; if (e.ctrlKey || e.metaKey || e.altKey) return;
  if ((e.code === "KeyT" || e.code === "Enter") && net && room && !typing && (playing || e.code === "KeyT")) { e.preventDefault(); return chat(true); } if (!playing) return;
  if (/^(Space|Arrow|Tab)/.test(e.code)) e.preventDefault(); if (e.repeat) return; keys.add(e.code); if (e.code === "KeyE") use(true); act(e.code);
});
addEventListener("keyup", e => { keys.delete(e.code); if (e.code === "KeyE") use(false); }); addEventListener("blur", () => { keys.clear(); use(false); });
function lock() { if (matchMedia("(pointer:fine)").matches && canvas.requestPointerLock) { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } }
canvas.addEventListener("mousedown", () => { sound.start(); if (playing && !document.pointerLockElement) lock(); });
addEventListener("mousemove", e => { if (document.pointerLockElement === canvas || playing && e.buttons & 1 && e.target === canvas) look(clamp(e.movementX, -400, 400), clamp(e.movementY, -400, 400)); });
document.addEventListener("pointerlockchange", () => { $("click").hidden = !!document.pointerLockElement || !playing; });
let lookTouch = null, moveTouch = null;
canvas.addEventListener("touchstart", e => { e.preventDefault(); sound.start(); document.body.classList.add("touch"); for (const t of e.changedTouches) if (t.clientX < innerWidth * .42 && !moveTouch) moveTouch = { id: t.identifier, x: t.clientX, y: t.clientY }; else if (!lookTouch) lookTouch = { id: t.identifier, x: t.clientX, y: t.clientY }; }, { passive: false });
canvas.addEventListener("touchmove", e => { e.preventDefault(); for (const t of e.changedTouches) { if (lookTouch && t.identifier === lookTouch.id) { look((t.clientX - lookTouch.x) * 2.6, (t.clientY - lookTouch.y) * 2.6); lookTouch.x = t.clientX; lookTouch.y = t.clientY; } if (moveTouch && t.identifier === moveTouch.id) { const x = (t.clientX - moveTouch.x) / 55, y = (t.clientY - moveTouch.y) / 55, n = Math.max(1, Math.hypot(x, y)); stick.x = x / n; stick.y = y / n; } } }, { passive: false });
for (const k of ["touchend", "touchcancel"]) canvas.addEventListener(k, e => { for (const t of e.changedTouches) { if (lookTouch && t.identifier === lookTouch.id) lookTouch = null; if (moveTouch && t.identifier === moveTouch.id) { moveTouch = null; stick.x = stick.y = 0; } } });
for (const b of document.querySelectorAll("#pad button")) { const k = b.dataset.key, on = e => { e.preventDefault(); if (k === "run") { stick.run = !stick.run; b.classList.toggle("on", stick.run); } else if (k === "KeyT") chat(true); else if (k === "KeyE") use(true); else act(k); }; b.addEventListener("touchstart", on, { passive: false }); b.addEventListener("touchend", e => { e.preventDefault(); if (k === "KeyE") use(false); }); }

function walk(dt) {
  const d = k => keys.has(k) ? 1 : 0; let f = d("KeyW") + d("ArrowUp") - d("KeyS") - d("ArrowDown") - stick.y, s = d("KeyD") - d("KeyA") + stick.x; me.a = wrap(me.a + (d("ArrowLeft") - d("ArrowRight")) * 2.4 * dt); const n = Math.hypot(f, s); if (n > 1) { f /= n; s /= n; }
  const free = going && !me.lost && me.down < 0 && me.wake > 1.6 && !usedAt, want = (d("ShiftLeft") || d("ShiftRight") || stick.run) && f > .1 && !me.crouch && !me.tired && free, top = !free ? 0 : want ? SPRINT : me.crouch ? SNEAK : WALK * (s && !f || f < 0 ? .85 : 1);
  me.run = want && n > .1; me.breath = clamp(me.breath + (me.run ? -dt / 6.5 : dt / (n > .1 ? 9 : 5)), 0, 1); if (me.breath <= 0) me.tired = true; else if (me.breath > .35) me.tired = false;
  const c = Math.cos(me.a), q = Math.sin(me.a), vx = (c * f + q * s) * top, vy = (q * f - c * s) * top, k = 1 - Math.exp(-dt * 11); me.vx = (me.vx || 0) + (vx - (me.vx || 0)) * k; me.vy = (me.vy || 0) + (vy - (me.vy || 0)) * k; if (!free) me.vx = me.vy = 0;
  const x = me.x, y = me.y; if (free) level.slide(me, me.vx * dt, me.vy * dt); me.speed += (Math.hypot(me.x - x, me.y - y) / Math.max(dt, .001) - me.speed) * Math.min(1, dt * 10); me.side = (me.side || 0) + ((free ? s : 0) - (me.side || 0)) * Math.min(1, dt * 6);
  const old = me.stride; me.stride += me.speed * dt * (me.run ? 1.15 : 1.5); if (me.speed > .6 && Math.floor(old / Math.PI) !== Math.floor(me.stride / Math.PI)) sound.step(null, me.run, hard(me.x, me.y)); me.low += ((me.crouch ? 1 : 0) - me.low) * Math.min(1, dt * 9);
}
const hard = (x, y) => !!level.zone[Math.floor(y) * Level.N + Math.floor(x)];

// ---- 毎コマ
const glowPos = new Float32Array(32), glowCol = new Float32Array(24), tp = new Float32Array(15), td = new Float32Array(15), tb = new Float32Array(20), occ = new Float32Array(24);
function hum(t) { const g = v => { const s = Math.sin(v * 127.1) * 43758.5; return s - Math.floor(s); }; return g; }
const rnd = hum();
function frame(now) {
  requestAnimationFrame(frame); const dt = clamp((now - last) / 1000, .001, .1), t = now / 1000; last = now; if (!gfx) return;
  if (!playing || !level) { if (glitch > 0) glitch -= dt; if (!playing && level && result && fade > 0) { fade = Math.max(0, fade - dt * .8); if (!fade) lobby(); } if (!level) return; }
  if (playing && !gfx.ready) {                // 光の計算を待つ
    const ms = now - bakeAt; bakeAt = now; lines = clamp(lines * (ms > 45 ? .7 : ms < 26 ? 1.35 : 1), 8, 4000); gfx.bake(Math.round(lines)); for (let k = 0; k < 6 && lines > gfx.atlas[1] && !gfx.ready; k++) gfx.bake(Math.round(lines)); $("percent").textContent = Math.floor(gfx.progress * 100) + "%"; $("load").hidden = false; return;
  }
  if (playing && !sentReady) { sentReady = true; net.send({ t: "ready" }); lines = 40; }
  if (playing) $("load").hidden = going; if (playing && !going) $("percent").textContent = "仲間を待っています";
  if (!gfx.baked) { lines = clamp(lines * (dt > .021 ? .75 : 1.04), 6, 260); gfx.bake(Math.round(lines)); }
  if (going) me.wake += dt; if (playing) fade = Math.min(1, fade + dt * (going ? .9 : 0)); if (playing) walk(dt);

  // 仲間と怪物をなめらかに動かす
  const k = 1 - Math.exp(-dt * 13); for (const q of mates.values()) { const x = q.x, y = q.y; q.x += (q.tx - q.x) * k; q.y += (q.ty - q.y) * k; q.a += wrap(q.ta - q.a) * k; q.p += (q.tp - q.p) * k; const v = Math.hypot(q.x - x, q.y - y) / dt; q.speed += (Math.min(v, 8) - q.speed) * Math.min(1, dt * 8); const o = q.stride; q.stride += q.speed * dt * (q.run ? 1.15 : 1.5); if (q.speed > .8 && !q.lost && Math.floor(o / Math.PI) !== Math.floor(q.stride / Math.PI)) sound.step([q.x, q.y], q.run, hard(q.x, q.y)); q.crouch += ((q.low ? 1 : 0) - q.crouch) * k; q.fall += ((q.down >= 0 ? 1 : 0) - q.fall) * Math.min(1, dt * 5); }
  for (const g of things) { g.x += (g.tx - g.x) * k; g.y += (g.ty - g.y) * k; g.a += wrap(g.ta - g.a) * k; }

  // 停電とちらつき
  const since = (now - powerAt) / 1000, dark = state && state.K, tick = Math.floor(t * 17); if (dark) power = since < 1.3 ? (rnd(tick) > .5 ? .8 : .1) : 0; else power = since < .9 && powerAt ? (rnd(tick + 5) > .45 ? 1 : .1) : 1;
  const foe = things.map(g => Math.hypot(g.x - me.x, g.y - me.y)).reduce((a, b) => Math.min(a, b), 99), chased = things.some(g => g.s && Math.hypot(g.x - me.x, g.y - me.y) < 26), danger = clamp(1 - foe / 17, 0, 1); if (!dark && foe < 13 && rnd(tick * 1.7) > .80) power *= .45 + .4 * rnd(tick);
  const flick = rnd(Math.floor(t * 1.3)) > .42 ? (rnd(tick * 2.3) > .30 ? 1 : .12) : rnd(tick * .7) > .93 ? 1 : .03 + .05 * rnd(tick);
  glitch = Math.max(0, glitch - dt * .8); shake = Math.max(0, shake - dt); const mess = clamp(Math.max(glitch, danger * .55 * (chased ? 1.2 : .6)), 0, 1.2);

  // カメラ: 手持ちのゆれ
  let cam = me, watch = null; if (me.lost) { watch = [...mates.values()].find(q => !q.lost && q.down < 0) || [...mates.values()].find(q => !q.lost); if (watch) cam = watch; }
  const step = me.stride, sp = Math.min(1, me.speed / WALK) * (me.run ? 1.7 : 1), up = clamp((me.wake - .4) / 2.2, 0, 1), rise = up * up * (3 - 2 * up), down = !watch && me.down >= 0 ? 1 : 0; me.sink = (me.sink || 0) + (down - (me.sink || 0)) * Math.min(1, dt * 6);
  const sway = (f, a) => (Math.sin(t * f) + Math.sin(t * f * 1.73 + 2) * .6 + Math.sin(t * f * .41 + 4)) * a, eyeZ = (2.68 - me.low * 1.25) * rise * (1 - me.sink) + .42 * (1 - rise * (1 - me.sink)) + Math.abs(Math.sin(step)) * -.075 * sp + sway(1.1, .008);
  me.roll += ((-me.side * .022 + Math.sin(step) * .008 * sp + sway(.7, .0035) + me.sink * 1.15 + (1 - rise) * .9) - me.roll) * Math.min(1, dt * 9); const q3 = watch ? watch : me, view = { x: q3.x, y: q3.y, z: watch ? 2.65 - watch.crouch * 1.2 : eyeZ, a: q3.a + (watch ? 0 : sway(.9, .0035) + Math.cos(step * .5) * .006 * sp + (Math.random() - .5) * .05 * shake), p: clamp(q3.p + (watch ? 0 : sway(1.3, .003) + Math.sin(step * 2) * .006 * sp + (Math.random() - .5) * .05 * shake) + (1 - rise) * .5, -1.5, 1.5), roll: watch ? 0 : me.roll, fov: setting.fov * Math.PI / 180 * (1 + (me.run ? .05 : 0) * Math.min(1, me.speed / 6)) };
  // 灯り
  let n = 0; const torch = (x, y, z, a, p, right, drop) => { const cp = Math.cos(p), d = [Math.cos(a) * cp, Math.sin(a) * cp, Math.sin(p)], s = [x + Math.sin(a) * right + d[0] * .1, y - Math.cos(a) * right + d[1] * .1, z - drop]; if (!level.fits(s[0], s[1], .02)) { s[0] = x; s[1] = y; } tp.set(s, n * 3); td.set(d, n * 3); const l = level.ray(s[0], s[1], s[2], s[0] + d[0] * 40, s[1] + d[1] * 40, s[2] + d[2] * 40), lf = d[2] < 0 ? s[2] / -d[2] : d[2] > 0 ? (Level.H - s[2]) / d[2] : 99, r = Math.max(.3, Math.min(l, lf) - .4); tb.set([s[0] + d[0] * r, s[1] + d[1] * r, clamp(s[2] + d[2] * r, .3, Level.H - .3), .95 / (1 + r * r / 90)], n * 4); n++; };
  const want = [Math.cos(view.a) * Math.cos(view.p), Math.sin(view.a) * Math.cos(view.p), Math.sin(view.p)]; me.aim = me.aim.map((v, i) => v + (want[i] - v) * Math.min(1, dt * 14)); const al = Math.hypot(...me.aim) || 1;
  if (!watch && me.light && !down && going && me.wake > 1.2) torch(view.x, view.y, view.z, Math.atan2(me.aim[1], me.aim[0]), Math.asin(clamp(me.aim[2] / al, -1, 1)), .30, .34);
  for (const q of mates.values()) if (q.light && !q.lost && q.down < 0 && n < 5) torch(q.x, q.y, 2.62 - q.crouch * 1.0, q.a, q.p, .3, .02);
  const lamps = []; if (state) level.breakers.forEach((b, i) => { const on = state.B[i] >= 1, d = Level.DIR[b[2]], v = on ? 1 : Math.sin(t * 5) > 0 ? 1 : .06; lamps.push([b[0] + .5 - d[0] * .02, b[1] + .5 - d[1] * .02, 2.6, 6, on ? [.01, .16, .03] : [.26 * v, .012 * v, .006 * v]]); });
  { const e = level.exit, d = Level.DIR[e[2]], o = state && state.O; lamps.push([e[0] + .5, e[1] + .5, o ? 2.2 : 3.9, o ? 16 : 7, o ? [4.2, 4.3, 4.4] : [.012, .13, .05]]); } lamps.sort((a, b) => Math.hypot(a[0] - view.x, a[1] - view.y) - Math.hypot(b[0] - view.x, b[1] - view.y)); let gn = 0; for (const l of lamps) { if (Math.hypot(l[0] - view.x, l[1] - view.y) > 60 || gn > 7) break; glowPos.set(l.slice(0, 4), gn * 4); glowCol.set(l[4], gn * 3); gn++; }
  let on = 0; const shade = (x, y, r, a) => { if (on < 6) occ.set([x, y, r, a], on++ * 4); }; for (const g of things) shade(g.x, g.y, 1.25, .7); for (const q of mates.values()) if (!q.lost) shade(q.x, q.y, q.down >= 0 ? .8 : .5, .62); if (!watch && !down) shade(me.x, me.y, .5, .5);

  const s = innerWidth, h = innerHeight, box = document.body.classList.contains("classic") ? [Math.min(s, h * 4 / 3), Math.min(h, s * 3 / 4)] : [s, h], dpr = Math.min(devicePixelRatio || 1, 2); canvas.style.width = box[0] + "px"; canvas.style.height = box[1] + "px"; $("hud").style.width = box[0] + "px"; $("hud").style.height = box[1] + "px"; gfx.resize(Math.round(box[0] * dpr), Math.round(box[1] * dpr));
  gfx.frame(view, { power, flick, warm: 1 - .75 * (hard(view.x, view.y) ? 1 : 0), fade: playing ? fade : fade, glitch: mess, torches: { n, pos: tp, dir: td, bounce: tb }, glows: { n: gn, pos: glowPos, col: glowCol }, shadows: { n: on, data: occ }, draw: g => {
    level.breakers.forEach((b, i) => Models.breaker(g, b, state ? state.B[i] : 0, t)); Models.exit(g, level.exit, state && state.O, t); level.waters.forEach((w, i) => { if (!state || state.W[i]) Models.water(g, w, t); });
    for (const v of things) if (Math.hypot(v.x - view.x, v.y - view.y) < 70) v.model.draw(g, v.x, v.y, v.a, v.s, t, dt); g.flush(); for (const q of mates.values()) if (!q.lost && q !== watch) Models.person(g, q, t);
  } }, dt);
  if (!playing) return; send(now); hud(now, t, foe, chased, watch);
  const c = Math.floor(me.y) * Level.N + Math.floor(me.x); let lamp = 0; for (let y = -4; y < 5; y++) for (let x = -4; x < 5; x++) { const v = level.lamp[c + x + y * Level.N]; if (v === 1 || v === 2) lamp = Math.max(lamp, (1 - Math.hypot(x, y) / 6) * (v === 2 ? flick : 1)); } sound.update(view, lamp * power * (going ? 1 : 0), things.map(g => [g.x, g.y, 0, g.s]), mess);
  if (chased && now > beatAt) { beatAt = now + 480; sound.play("beat"); } if (now > bipAt && state) { bipAt = now + 1250; level.breakers.forEach((b, i) => { if (state.B[i] < 1 && Math.hypot(b[0] - me.x, b[1] - me.y) < 16) sound.play("bip", [b[0] + .5, b[1] + .5]); }); }
  // 重いパソコンでは、自動で画質を下げる
  if (setting.quality === "auto" && gfx.baked && going) { slow = clamp(slow + (dt > 1 / 36 ? dt : -dt * .5), 0, 4); if (slow > 3 && auto < 2) { auto++; slow = 0; apply(); } }
}
function send(now) { if (!going || now - sentAt < 62) return; sentAt = now; if (!me.lost && me.down < 0) net.send({ t: "move", x: +me.x.toFixed(3), y: +me.y.toFixed(3), a: +me.a.toFixed(3), p: +me.p.toFixed(3), r: me.run ? 1 : 0, c: me.crouch ? 1 : 0, l: me.light ? 1 : 0 }); }
const tags = new Map();
function project(x, y, z) { const m = gfx.lit.uVP, w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w < .1) return null; return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w * .5 + .5, .5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * .5]; }
function hud(now, t, foe, chased, watch) {
  if (!state) return; const s = Math.floor(state.T), two = v => String(v).padStart(2, "0"); $("clock").textContent = `DEC 26 1996\nPM 11:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; $("rec").classList.toggle("off", t % 1.2 > .8); $("count").textContent = `ブレーカー ${state.B.filter(v => v >= 1).length} / ${state.B.length}`; $("water").hidden = !me.water; $("breath").style.width = me.breath * 100 + "%"; $("breath").parentNode.style.opacity = me.breath < .99 ? 1 : 0; $("breath").classList.toggle("tired", me.tired); $("low").hidden = !me.crouch;
  if (now > radarAt) { radarAt = now + 400; const goals = state.O ? [level.exit] : level.breakers.filter((_, i) => state.B[i] < 1), D = level.flood([Math.floor(me.x), Math.floor(me.y)]), d = Math.min(...goals.map(g => D[g[1] * Level.N + g[0]])); bars = d < 9 ? 5 : d < 20 ? 4 : d < 38 ? 3 : d < 62 ? 2 : 1; if (chased && Math.random() < .5) bars = Math.floor(Math.random() * 6); } [...$("bars").children].forEach((e, i) => e.classList.toggle("on", i < bars)); $("goal").textContent = state.O ? "非常口" : "ブレーカー";
  let hint = "", gauge = 0; if (me.lost) hint = watch ? (names.get(watch.id) || "仲間") + " の映像を見ている" : "信号がありません"; else if (me.down >= 0) { hint = me.self ? "もうすぐ起きられる…" : `倒れている  あと${me.down}秒`; gauge = me.rescue; }
  else { const hurt = [...mates.values()].find(q => q.down >= 0 && !q.lost && Math.hypot(q.x - me.x, q.y - me.y) < 2.3); if (hurt) { hint = "E 長押し: " + (names.get(hurt.id) || "仲間") + " を助ける"; gauge = hurt.rescue; } else level.breakers.forEach((b, i) => { const d = Level.DIR[b[2]]; if (state.B[i] < 1 && Math.hypot(b[0] + .5 + d[0] * .4 - me.x, b[1] + .5 + d[1] * .4 - me.y) < 2.3) { hint = "E 長押し: ブレーカーを入れる（大きな音が出る）"; gauge = state.B[i]; } }); if (!hint && Math.hypot(level.exit[0] + .5 - me.x, level.exit[1] + .5 - me.y) < 3) hint = state.O ? "全員がそろうと脱出できる" : "非常口。電源が来ていない…"; }
  $("hint").textContent = hint; $("gauge").style.width = gauge * 100 + "%"; $("gauge").parentNode.hidden = gauge <= 0; if (now > noteAt) $("note").textContent = "";
  for (const [id, el] of tags) if (!mates.has(id)) { el.remove(); tags.delete(id); }
  for (const q of mates.values()) { let el = tags.get(q.id); if (!el) { el = make("div", "", $("tags")); tags.set(q.id, el); } const d = Math.hypot(q.x - me.x, q.y - me.y), far = q.call || q.down >= 0, seen = !q.lost && q !== watch && (far || d < 26 && level.sees(me.x, me.y, 2.6, q.x, q.y, 2.9)), p = seen && project(q.x, q.y, q.down >= 0 ? 1.4 : 3.5 - q.crouch), show = seen && (far || p && p[0] > .02 && p[0] < .98 && p[1] > .02 && p[1] < .98); el.hidden = !show; if (!show) continue; el.style.color = COLOR[q.id]; el.textContent = (names.get(q.id) || "") + (q.down >= 0 ? `  倒れている ${q.down}` : q.call ? "  ここだよ！" : "") + (far ? `  ${Math.round(d * .6)}m` : ""); const x = p ? clamp(p[0], .05, .95) : Math.sin(Math.atan2(q.y - me.y, q.x - me.x) - me.a) > 0 ? .05 : .95; el.style.left = x * 100 + "%"; el.style.top = (p ? clamp(p[1], .08, .85) : .5) * 100 + "%"; }
}

try { gfx = new Gfx(canvas); apply(); entrance(""); canvas.addEventListener("webglcontextlost", () => { gfx = null; entrance("グラフィックの調子が悪くなりました。ページを読み直してください"); }); } catch (e) { console.error(e); entrance(String(e.message || e).slice(0, 300)); }
requestAnimationFrame(t => { last = t; frame(t); });
