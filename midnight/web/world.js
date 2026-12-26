// 2作目の3D描画（WebGL）。上下左右どこでも見られる。explore.js の後に読み込む。
"use strict";
const World = (() => {
  const NEAR = .04, REACH = 40, LAMPS = 8, SIZE = 32;
  const VERTEX = `
attribute vec3 at; attribute vec2 uv; attribute vec3 face;
uniform vec3 eye, right, up, ahead; uniform vec2 wide; varying vec3 P, N; varying vec2 U;
void main() {
  P = at; N = face; U = uv; vec3 d = at - eye; float z = dot(d, ahead);
  gl_Position = vec4(dot(d, right) / wide.x, dot(d, up) / wide.y, (z * ${(REACH + NEAR).toFixed(2)} - ${(2 * REACH * NEAR).toFixed(2)}) / ${(REACH - NEAR).toFixed(2)}, z);
}`;
  const FRAGMENT = `
precision highp float;
varying vec3 P, N; varying vec2 U;
uniform sampler2D art, walls; uniform float size, torch, dim, glow, alpha, night; uniform vec3 eye, ahead; uniform vec4 mate; uniform vec3 lamps[${LAMPS}];
float reach(vec2 a, vec2 b) {   // aからbまで壁がなければ1
  for (int i = 0; i < 12; i++) if (texture2D(walls, mix(a, b, (float(i) + .5) / 12.) / size).r > .5) return 0.;
  return 1.;
}
void main() {
  vec4 t = texture2D(art, U); if (t.a < .06) discard;
  vec3 d = P - eye; float far = length(d); vec3 way = d / max(far, .001); vec2 spot = P.xy + N.xy * .03; bool thin = dot(N, N) < .5;
  float c = dot(way, ahead);
  vec3 light = vec3(.62, .72, .86) * dim * (.55 + .45 / (1. + far * far * .06)) + glow;
  light += vec3(1., .96, .86) * torch * (smoothstep(.76, .97, c) + .22 * smoothstep(.35, .9, c)) * 2. / (1. + far * far * .13) * (thin ? 1. : .45 + .55 * abs(dot(N, way)));
  for (int i = 0; i < ${LAMPS}; i++) {
    vec3 l = lamps[i]; if (l.z <= 0.) continue;
    vec3 k = vec3(l.xy, .95) - P; float r = length(k); if (r > 5.) continue;
    float v = l.z * 1.15 / (1. + r * r * .9) * smoothstep(5., 3., r) * (thin ? .8 : .3 + .7 * max(dot(N, k / r), 0.));
    if (v > .01) light += vec3(1., .84, .6) * v * reach(l.xy, spot);
  }
  if (mate.w > 0.) {
    vec2 m = P.xy - mate.xy; float r = length(m), f = dot(m / max(r, .001), vec2(cos(mate.z), sin(mate.z)));
    float v = (smoothstep(.72, .97, f) * 1.5 + (r < .8 ? .3 : 0.)) / (1. + r * r * .14); if (r < 9. && v > .01) light += vec3(1., .96, .86) * v * reach(mate.xy, spot);
  }
  light *= 1.2 / (1. + max(light.r, max(light.g, light.b)) * .55);   // 明るい所が白くつぶれないようにする
  vec3 color = t.rgb * light;
  if (night > 0.) { float g = dot(t.rgb, vec3(.3, .6, .1)) * (.95 / (1. + far * far * .02) + glow) + dot(color, vec3(.12)); color = vec3(.42, 1., .55) * g * t.a; }
  gl_FragColor = vec4(min(color, 1.), t.a) * alpha;
}`;

  // ---- 壁や扉の模様。1枚に並べておく。a が 0 の所は向こうが見える
  const plank = (x, y) => { const v = (x % 8 === 0 ? 34 : 78) + noise(x >> 1, y >> 3) * 22; return [v * 1.1, v * .78, v * .52, 255]; };
  const TILES = {
    wall: (x, y) => wallTex.slice((y * T + x) * 3, (y * T + x) * 3 + 3),
    door: (x, y) => doorTex.slice((y * T + x) * 3, (y * T + x) * 3 + 3),
    gate: (x, y) => [...gateTex.slice((y * T + x) * 3, (y * T + x) * 3 + 3), x % 8 < 3 || y % 15 < 2 ? 255 : 0],
    frame: (x, y) => x > 2 && x < 29 && y > 2 ? [0, 0, 0, 0] : (x + y >> 2) % 2 ? [204, 148, 38] : [40, 38, 34],
    closet: (x, y) => {   // 隙間から外をのぞける引き戸
      if (y > 6 && y < 22 && x > 3 && x < 28 && x % 4 === 1) return [0, 0, 0, 0];
      const sign = y > 23 && y < 29 && x > 9 && x < 22; return sign ? [70, 150, 190] : plank(x, y);
    },
    wood: plank,
    floor: (x, y) => { const v = ((x >> 4) + (y >> 4)) % 2 ? 78 : 64, n = noise(x, y) * 14, line = x % 16 === 0 || y % 16 === 0 ? .7 : 1; return [(v + n) * line, (v * .92 + n) * line, (v * .78 + n) * line]; },
    roof: (x, y) => { const n = noise(x + 40, y) * 12, line = x === 0 || y === 0 ? .55 : 1; return [(58 + n) * line, (56 + n) * line, (54 + n) * line]; }
  };
  const NAMES = Object.keys(TILES);

  let gl = null, program = null, slots = {}, atlas = null, plan = null, solidMesh = null, quad = null, made = new Map(), count = 0, dirty = true, rows = 432, slow = 0, frames = 0, then = 0;

  function compile(type, source) {
    const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function image(width, height, pixels, format, soft) {
    const t = gl.createTexture(), f = soft ? gl.LINEAR : gl.NEAREST; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, format, gl.UNSIGNED_BYTE, pixels);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  function start() {
    gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "high-performance" }); if (!gl) return false;
    program = gl.createProgram(); gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program); gl.useProgram(program);
    slots = {}; for (const name of ["eye", "right", "up", "ahead", "wide", "art", "walls", "size", "torch", "dim", "glow", "alpha", "night", "mate", "lamps"]) slots[name] = gl.getUniformLocation(program, name);
    ["at", "uv", "face"].forEach(a => { slots[a] = gl.getAttribLocation(program, a); gl.enableVertexAttribArray(slots[a]); });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); made = new Map(); dirty = true; plan = null;
    const all = new Uint8Array(SIZE * NAMES.length * SIZE * 4);
    NAMES.forEach((name, i) => { for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) { const c = TILES[name](x, y); all.set([c[0], c[1], c[2], c.length > 3 ? c[3] : 255].map(v => Math.max(0, Math.min(255, v))), (y * SIZE * NAMES.length + i * SIZE + x) * 4); } });
    atlas = image(SIZE * NAMES.length, SIZE, all, gl.RGBA);
    solidMesh = gl.createBuffer(); quad = gl.createBuffer();
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1i(slots.art, 0); gl.uniform1i(slots.walls, 1);
    return true;
  }
  canvas.addEventListener("webglcontextlost", e => e.preventDefault()); canvas.addEventListener("webglcontextrestored", () => start());

  // ---- 建物の形。扉や格子が動いたときに作り直す
  function build() {
    const n = map.n, v = [], open = (x, y) => map.grid[y * n + x] === "0", hide = (x, y) => map.hides.some(h => h.some(c => c[0] === x && c[1] === y));
    const add = (name, a, b, c, d, face) => {   // 左上、右上、右下、左下
      const i = NAMES.indexOf(name), l = (i + .012) / NAMES.length, r = (i + .988) / NAMES.length;
      for (const [p, s, t] of [[a, l, .012], [b, r, .012], [c, r, .988], [a, l, .012], [c, r, .988], [d, l, .988]]) v.push(...p, s, t, ...face);
    };
    /** マス(x,y)の、向きiの側の面 */
    const side = (name, x, y, i) => {
      const [a, b] = [[1, 0], [0, 1], [-1, 0], [0, -1]][i], cx = x + .5 + a * .5, cy = y + .5 + b * .5, p = [cx - b * .5, cy + a * .5], q = [cx + b * .5, cy - a * .5];
      add(name, [...p, 1], [...q, 1], [...q, 0], [...p, 0], [-a, -b, 0]);
    };
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (!open(x, y)) continue;
      const cosy = hide(x, y);
      add(cosy ? "wood" : "floor", [x, y, 0], [x + 1, y, 0], [x + 1, y + 1, 0], [x, y + 1, 0], [0, 0, 1]); add(cosy ? "wood" : "roof", [x, y, 1], [x + 1, y, 1], [x + 1, y + 1, 1], [x, y + 1, 1], [0, 0, -1]);
      [[1, 0], [0, 1], [-1, 0], [0, -1]].forEach(([a, b], i) => { if (!open(x + a, y + b)) side(cosy ? "wood" : "wall", x, y, i); });
    }
    const across = ([x, y], name) => { for (const i of open(x + 1, y) ? [0, 2] : [1, 3]) side(name, x, y, i); };
    map.gates.forEach((g, i) => state.d[i] && across(g, "gate")); map.doors.forEach((d, i) => across(d, state.o[i] ? "door" : "frame"));
    for (const [room, entry] of map.hides) side("closet", entry[0], entry[1], [[1, 0], [0, 1], [-1, 0], [0, -1]].findIndex(([a, b]) => entry[0] - room[0] === a && entry[1] - room[1] === b));
    gl.bindBuffer(gl.ARRAY_BUFFER, solidMesh); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); count = v.length / 8;
    const shut = Uint8Array.from(map.grid, c => c === "1" ? 255 : 0); map.doors.forEach((d, i) => { if (state.o[i]) shut[d[1] * n + d[0]] = 255; });
    if (plan) gl.deleteTexture(plan); plan = image(n, n, shut, gl.LUMINANCE); dirty = false;
  }
  function bind(buffer) { gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.vertexAttribPointer(slots.at, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(slots.uv, 2, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(slots.face, 3, gl.FLOAT, false, 32, 20); }
  function picture(data) {
    let t = made.get(data);
    if (!t) { const p = new Uint8Array(data); for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 3; k++) p[i + k] = p[i + k] * p[i + 3] / 255; made.set(data, t = image(64, 64, p, gl.RGBA, true)); }
    return t;
  }
  function fit(now) {
    // 重いPCでは、少しずつ粗くして動きを保つ
    if (then && now - then < 500) { slow += now - then; if (++frames === 45) { if (slow / 45 > 34 && rows > 200) rows = rows > 300 ? 288 : 198; slow = frames = 0; } } then = now;
    const h = Math.min(rows, innerHeight || rows), w = Math.max(16, Math.round(h * innerWidth / Math.max(1, innerHeight)));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } gl.viewport(0, 0, w, h);
    return w / h;
  }

  /** view: {x, y, z, a, p, fov, night, torch, dim}  things: [x, y, 絵, 明るさ, 濃さ, 上下のゆれ, {z, size, flat, turn}] */
  function render(now, view, things, mate) {
    if (gl.isContextLost()) return;
    if (dirty) build();
    const aspect = fit(now), tall = Math.tan(view.fov / 2) * 9 / 16, ca = Math.cos(view.a), sa = Math.sin(view.a), cp = Math.cos(view.p), sp = Math.sin(view.p), right = [-sa, ca, 0], u = (k, ...v) => gl[`uniform${v.length}f`](slots[k], ...v);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    u("eye", view.x, view.y, view.z); u("right", ...right); u("up", -ca * sp, -sa * sp, cp); u("ahead", ca * cp, sa * cp, sp); u("wide", tall * aspect, tall);
    u("size", map.n); u("torch", view.torch); u("dim", view.dim); u("night", view.night ? 1 : 0); u("mate", ...mate);
    const lit = new Float32Array(LAMPS * 3);
    map.lamps.map((l, i) => [l[0] + .5, l[1] + .5, i, Math.hypot(l[0] + .5 - view.x, l[1] + .5 - view.y)]).sort((a, b) => a[3] - b[3]).slice(0, LAMPS).forEach((l, i) => lit.set([l[0], l[1], power(l[2], l[0], l[1], now)], i * 3));
    gl.uniform3fv(slots.lamps, lit);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, plan); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlas);
    u("glow", 0); u("alpha", 1); gl.disable(gl.BLEND); gl.depthMask(true); bind(solidMesh); gl.drawArrays(gl.TRIANGLES, 0, count);

    gl.enable(gl.BLEND); gl.depthMask(false); bind(quad);
    for (const t of things) t.d = Math.hypot(t[0] - view.x, t[1] - view.y);
    things.sort((a, b) => b.d - a.d);
    for (const [x, y, art, glow, alpha, sway, more] of things) {
      const o = more || {}, s = (o.size || 1) / 2, corners = []; let face = [0, 0, 0];
      if (o.flat) {
        const f = [Math.cos(o.turn || 0), Math.sin(o.turn || 0)]; face = [0, 0, o.z > .5 ? -1 : 1];
        for (const [i, j] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) corners.push([x + f[0] * j * s - f[1] * i * s, y + f[1] * j * s + f[0] * i * s, o.z]);
      } else { const z = (o.z || 0) - (sway || 0); for (const [i, h] of [[-1, 2 * s], [1, 2 * s], [1, 0], [-1, 0]]) corners.push([x + right[0] * i * s, y + right[1] * i * s, z + h]); }
      const v = []; for (const [k, a, b] of [[0, 0, 0], [1, 1, 0], [2, 1, 1], [0, 0, 0], [2, 1, 1], [3, 0, 1]]) v.push(...corners[k], a, b, ...face);
      gl.bindTexture(gl.TEXTURE_2D, picture(art)); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
      u("glow", glow); u("alpha", alpha); gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    gl.depthMask(true);
  }
  /** 天井の灯り。幽霊が近づくと消えかかる */
  function power(i, x, y, now) {
    const near = ghosts.reduce((d, g) => Math.min(d, Math.hypot(g.x - x, g.y - y)), 9), weak = i % 5 === 3 && noise(i, now / 130 | 0) < .12 ? .35 : 1;
    return near < 2.6 ? (noise(i + 7, now / 60 | 0) < .5 ? .1 : .7) : weak;
  }
  return { start, render, power, changed() { dirty = true; } };
})();
