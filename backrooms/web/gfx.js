// 描画。地図から部屋の形を作り、光のはね返りをGPUで計算して、ビデオカメラ風に仕上げる。
"use strict";
class Gfx {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("このブラウザでは動きません（WebGL2が必要です）。ChromeかEdgeの新しい版で開いてください");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("このパソコンのグラフィックでは動きません（浮動小数の描画が必要です）");
    gl.getExtension("OES_texture_float_linear"); this.aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    this.K = 8; this.quality = { scale: 1, msaa: 4, shade: 5, mirror: 1, tape: 1, gain: 1, blur: 1, tall: 900 };
    this.empty = gl.createVertexArray(); this.program = {}; this.sizes = "";
    const S = Shaders;
    for (const [k, v, f] of [["bake", S.QUAD, S.BAKE], ["resolve", S.QUAD, S.RESOLVE], ["paint", S.QUAD, S.PAINT], ["room", S.ROOM_V, S.ROOM_F], ["box", S.BOX_V, S.BOX_F], ["tube", S.TUBE_V, S.TUBE_F], ["body", S.BODY_V, S.BODY_F],
      ["down", S.QUAD, S.DOWN], ["up", S.QUAD, S.UP], ["meter", S.QUAD, S.METER], ["grade", S.QUAD, S.GRADE], ["tape", S.QUAD, S.TAPE]]) this.program[k] = this.compile(k, v, f);
    this.materials(); this.art(); this.shapes(); this.time = 0; this.turn = null;
  }
  compile(name, v, f) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(name + ": " + gl.getShaderInfoLog(o)); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(name + ": " + gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i), k = a.name.replace(/\[0\]$/, ""); u[k] = { at: gl.getUniformLocation(p, a.name), type: a.type }; }
    return { p, u };
  }
  /** 名前と値の組で、まとめて設定する。テクスチャは [テクスチャ, 種類] で渡す */
  use(name, values) { this.now = this.program[name]; this.gl.useProgram(this.now.p); this.unit = 0; if (values) this.set(values); return this.now; }
  set(values) {
    const gl = this.gl;
    for (const k in values) {
      const u = this.now.u[k], v = values[k]; if (!u) continue;
      switch (u.type) {
        case gl.FLOAT: v.length ? gl.uniform1fv(u.at, v) : gl.uniform1f(u.at, v); break; case gl.INT: gl.uniform1i(u.at, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.at, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(u.at, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(u.at, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.at, false, v); break; case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.at, false, v); break;
        default: gl.activeTexture(gl.TEXTURE0 + this.unit); gl.bindTexture(u.type === gl.SAMPLER_2D_ARRAY ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, v); gl.uniform1i(u.at, this.unit++);
      }
    }
  }
  texture(w, h, inner, format, type, data = null, linear = false) {
    const gl = this.gl, t = gl.createTexture(), f = linear ? gl.LINEAR : gl.NEAREST; gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  target(w, h, inner, format, type, linear = true) {
    const gl = this.gl, tex = this.texture(w, h, inner, format, type, null, linear), fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return { tex, fb, w, h };
  }
  drop(t) { if (t) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fb); } }
  quad(target) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null); if (target) gl.viewport(0, 0, target.w, target.h); gl.bindVertexArray(this.empty); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, 3); }

  // ---- 素材と絵
  materials() {
    const gl = this.gl, S = 1024, t = this.mat = gl.createTexture(), fb = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 11, gl.RGBA8, S, S, 3);
    for (let i = 0; i < 3; i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, i); this.use("paint", { uLayer: i }); this.quad({ fb, w: S, h: S }); }
    gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    if (this.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); gl.deleteFramebuffer(fb);
  }
  /** 落書き8種類と、看板・矢印（4x4に並べた1枚の絵） */
  art() {
    const c = document.createElement("canvas"), S = 256; c.width = c.height = S * 4; const g = c.getContext("2d"), rnd = Level.rng(77), j = n => (rnd() - .5) * n; g.lineCap = g.lineJoin = "round";
    const at = (i, draw) => { g.save(); g.translate(i % 4 * S, (i >> 2) * S); g.beginPath(); g.rect(4, 4, S - 8, S - 8); g.clip(); draw(); g.restore(); };
    const text = (s, x, y, size, tilt = 0) => { g.save(); g.translate(x, y); g.rotate(tilt); g.font = `${size}px "Comic Sans MS","Yu Gothic",sans-serif`; g.textAlign = "center"; g.lineWidth = size * .045; for (let k = 0; k < 3; k++) g.strokeText(s, j(3), j(3)); g.restore(); };
    const scratch = (x0, y0, x1, y1, w = 4, n = 3) => { g.lineWidth = w; for (let k = 0; k < n; k++) { g.beginPath(); g.moveTo(x0 + j(4), y0 + j(4)); g.quadraticCurveTo((x0 + x1) / 2 + j(16), (y0 + y1) / 2 + j(16), x1 + j(4), y1 + j(4)); g.stroke(); } };
    g.strokeStyle = g.fillStyle = "#000";
    at(0, () => { text("出口は", 118, 92, 62, -.06); text("ない", 142, 176, 78, .05); scratch(40, 205, 214, 190, 4, 5); });
    at(1, () => { for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) { const x = 26 + k * 56, y = 34 + r * 52; for (let i = 0; i < 4; i++) scratch(x + i * 9, y, x + i * 9 + j(4), y + 36, 3, 2); if (r * 4 + k < 14) scratch(x - 6, y + 32, x + 36, y + 6, 3, 2); } });
    at(2, () => { text("走るな", 128, 112, 66, .04); text("聞こえる", 128, 184, 46, -.05); });
    at(3, () => { for (let k = 0; k < 90; k++) { const a = k * .42, r = 10 + k * .95; g.lineWidth = 3; g.beginPath(); g.moveTo(128 + Math.cos(a) * r, 124 + Math.sin(a) * r); g.lineTo(128 + Math.cos(a + .5) * (r + 1) + j(7), 124 + Math.sin(a + .5) * (r + 1) + j(7)); g.stroke(); } });
    at(4, () => { scratch(128, 60, 128, 150, 5, 3); scratch(128, 84, 60, 190, 5, 3); scratch(128, 84, 196, 196, 5, 3); scratch(128, 150, 100, 232, 5, 3); scratch(128, 150, 152, 234, 5, 3); g.beginPath(); g.ellipse(128, 40, 19, 24, 0, 0, 7); g.fill(); });
    at(5, () => { scratch(40, 130, 210, 126, 9, 4); scratch(210, 126, 160, 84, 9, 3); scratch(210, 126, 164, 172, 9, 3); });
    at(6, () => { text("いま", 80, 70, 44); text("何日目？", 132, 136, 48, -.04); text("うしろ", 168, 214, 40, .1); });
    at(7, () => { for (let k = 0; k < 46; k++) { const x = 40 + rnd() * 176, y = 40 + rnd() * 176; scratch(x, y, x + j(120), y + j(120), 3, 1); } for (const x of [92, 164]) { g.beginPath(); g.arc(x, 118, 13, 0, 7); g.fill(); } });
    at(8, () => { g.fillStyle = "#0b7a3b"; g.fillRect(0, 0, S, S); g.fillStyle = "#f4fff6"; g.font = "bold 74px sans-serif"; g.textAlign = "center"; g.fillText("非常口", 128, 122); g.font = "bold 58px sans-serif"; g.fillText("EXIT ▶", 128, 200); });
    at(9, () => { g.strokeStyle = "#e8e4d2"; g.lineWidth = 30; g.lineCap = "butt"; g.beginPath(); g.moveTo(24, 128); g.lineTo(216, 128); g.moveTo(140, 52); g.lineTo(222, 134); g.moveTo(140, 204); g.lineTo(222, 122); g.stroke(); });
    at(10, () => { g.fillStyle = "#d8b414"; g.fillRect(0, 0, S, S); g.fillStyle = "#111"; g.beginPath(); g.moveTo(148, 26); g.lineTo(76, 140); g.lineTo(122, 140); g.lineTo(104, 230); g.lineTo(184, 106); g.lineTo(134, 106); g.closePath(); g.fill(); });
    at(11, () => { g.fillStyle = "#e9eef0"; g.fillRect(0, 0, S, S); g.fillStyle = "#1f5f8a"; g.fillRect(0, 60, S, 130); g.fillStyle = "#fff"; g.font = "bold 40px sans-serif"; g.textAlign = "center"; g.fillText("ALMOND", 128, 118); g.fillText("WATER", 128, 164); });
    const gl = this.gl, t = this.artTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }
  shapes() {
    const gl = this.gl, buffer = d => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW); return b; }, cube = [];
    for (let a = 0; a < 3; a++) for (const s of [-1, 1]) { const n = [0, 0, 0]; n[a] = s; const u = [0, 0, 0], v = [0, 0, 0]; u[a === 0 ? 1 : 0] = 1; v[a === 2 ? 1 : 2] = 1; const P = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]; if ((a === 1) === s > 0) { P.reverse(); } for (const [x, y] of P) cube.push(...n.map((k, i) => k + u[i] * x + v[i] * y), ...n, x * .5 + .5, y * .5 + .5); }
    this.cube = gl.createVertexArray(); gl.bindVertexArray(this.cube); buffer(cube); [[0, 3, 0], [1, 3, 12], [2, 2, 24]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, o); });
    const tube = [], ring = (k, z) => { const a = k / 10 * Math.PI * 2, end = z > 1 || z < 0, h = z > 1 ? z - 1 : z < 0 ? z : 0, r = Math.sqrt(Math.max(0, 1 - h * h)); return [Math.cos(a) * r, Math.sin(a) * r, z > 0 ? 1 + h + 1e-4 : h]; }, zs = [-1, -.6, 0, 1.0001, 1.6, 2];
    for (let r = 0; r + 1 < zs.length; r++) for (let k = 0; k < 10; k++) { const a = ring(k, zs[r]), b = ring(k + 1, zs[r]), c = ring(k, zs[r + 1]), d = ring(k + 1, zs[r + 1]); tube.push(...a, ...b, ...d, ...a, ...d, ...c); }
    this.tubeCount = tube.length / 3; this.tubeVao = gl.createVertexArray(); gl.bindVertexArray(this.tubeVao); buffer(tube); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.tubeBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.tubeBuf); this.tubeData = new Float32Array(12 * 900); gl.bufferData(gl.ARRAY_BUFFER, this.tubeData.byteLength, gl.DYNAMIC_DRAW); for (let i = 1; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, (i - 1) * 16); gl.vertexAttribDivisor(i, 1); }
    this.tubes = 0; this.markVao = gl.createVertexArray(); this.markBuf = gl.createBuffer(); this.format(this.markVao, this.markBuf); this.markCount = 0; gl.bindVertexArray(null);
  }
  format(vao, buf) { const gl = this.gl; gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); [[0, 3, 0], [1, 2, 12], [2, 2, 20], [3, 2, 28]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, o); }); }

  // ---- 地図を読みこむ
  load(level) {
    const gl = this.gl, { N, H, WALL, DIR } = Level, S = level.solid, K = this.K, HT = Math.round(H * K) + 1, W = 2048, FR = N * K; this.level = level;
    for (const t of [this.grid, this.faces, this.wallTex]) if (t) gl.deleteTexture(t); [this.light, this.spare, ...(this.acc || [])].forEach(t => this.drop(t));
    const g = new Uint8Array(N * N * 4); for (let i = 0; i < N * N; i++) { g[i * 4] = S[i]; g[i * 4 + 1] = level.zone[i]; g[i * 4 + 2] = level.lamp[i]; g[i * 4 + 3] = level.kind[i]; } this.grid = this.texture(N, N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, g);
    const strips = [], faces = new Uint16Array(N * 4 * N * 2), high = i => S[i] === WALL ? H : S[i] / 10; let cx = 0, row = 0;
    for (let d = 0; d < 4; d++) { const [dx, dy] = DIR[d], along = dx ? 1 : 0;
      for (let line = 0; line < N; line++) { let run = null;
        for (let k = 0; k <= N; k++) { const x = along ? line : k, y = along ? k : line; let key = null;
          if (k < N && x + dx >= 0 && x + dx < N && y + dy >= 0 && y + dy < N) { const i = y * N + x, q = i + dx + dy * N; if (S[i] !== WALL && high(q) > high(i)) key = [high(i), high(q), S[q] === WALL ? (level.zone[i] ? 5 : 2) : level.kind[q] === 1 ? 6 : 7].join(); }
          if (run && run.key !== key) { strips.push(run); run = null; } if (key && !run) run = { d, line, along, k0: k, n: 0, key }; if (run) run.n++;
        } } }
    strips.sort((a, b) => b.n - a.n); const rows = []; for (const s of strips) { const w = s.n * K + 1; let r = rows.find(r => r.w + w <= W); if (!r) rows.push(r = { w: 0, y: rows.length * HT }); s.x = r.w; s.y = r.y; r.w += w; }
    const wallRows = rows.length * HT, AH = FR + wallRows, wp = new Float32Array(W * wallRows * 4).fill(-1), v = []; this.atlas = [W, AH]; this.floorRows = FR; this.HT = HT;
    const push = (x, y, z, lx, ly, u, w, m, d) => v.push(x, y, z, lx / W, ly / AH, u, w, m, d), face = (a, b, c, d) => { for (const p of [a, b, c, a, c, d]) push(...p); };
    strips.forEach((s, id) => {
      const [dx, dy] = DIR[s.d], [z0, z1, m] = s.key.split(",").map(Number), plane = s.line + (dx + dy > 0 ? 1 : 0), P = (t, off = 0) => s.along ? [plane - dx * off, s.k0 + t] : [s.k0 + t, plane - dy * off];
      for (let k = 0; k < s.n; k++) { const x = s.along ? s.line : s.k0 + k, y = s.along ? s.k0 + k : s.line, o = (y * N * 4 + x * 4 + s.d) * 2; faces[o] = s.x + k * K; faces[o + 1] = FR + s.y; }
      for (let b = 0; b < HT; b++) for (let a = 0; a <= s.n * K; a++) { const [x, y] = P(Math.min(Math.max(a / K, .015), s.n - .015)), o = ((s.y + b) * W + s.x + a) * 4; wp[o] = x; wp[o + 1] = y; wp[o + 2] = Math.min(Math.max(b / (HT - 1) * H, z0 + .015), z1 - .015); wp[o + 3] = s.d + 4 * id; }
      const V = (t, z, off = 0, mat = m, dir = s.d) => { const [x, y] = P(t, off); return [x, y, z, s.x + Math.min(Math.max(t, 0), s.n) * K + .5, FR + s.y + z / H * (HT - 1) + .5, t, z, mat, dir]; };
      const top = Math.min(z1, H); face(V(0, z0), V(s.n, z0), V(s.n, top), V(0, top));
      if (z0 === 0 && z1 === H) { const e = .028, h = .17; face(V(-e, 0, e, 3), V(s.n + e, 0, e, 3), V(s.n + e, h, e, 3), V(-e, h, e, 3)); face(V(-e, h, e, 3, 4), V(s.n + e, h, e, 3, 4), V(s.n + e, h, 0, 3, 4), V(-e, h, 0, 3, 4)); }
    });
    for (let y = 0; y < N; y++) for (let x = 0; x < N;) {           // 床と天井
      const i = y * N + x; if (S[i] === WALL) { x++; continue; } let e = x + 1; while (e < N && S[y * N + e] === S[i] && level.zone[y * N + e] === level.zone[i] && level.kind[y * N + e] === level.kind[i]) e++;
      const z = S[i] / 10, m = S[i] ? (level.kind[i] === 1 ? 6 : 7) : level.zone[i] ? 4 : 0, F = (a, b) => [a, b, z, a * K, b * K, a, b, m, 4], C = (a, b) => [a, b, H, a * K + FR, b * K, a, b, level.zone[i] ? 10 : 1, 5]; face(F(x, y), F(e, y), F(e, y + 1), F(x, y + 1)); face(C(x, y), C(x, y + 1), C(e, y + 1), C(e, y)); x = e;
    }
    this.roomCount = v.length / 9;
    for (const [x, y, d, kind, r1, r2] of level.art) {          // 落書き
      const [dx, dy] = DIR[d], sx = dx ? 0 : 1, sy = dx ? 1 : 0, w = .75 + r1 * .5, c = [x + .5 + dx * .497 + sx * (r2 - .5) * .5, y + .5 + dy * .497 + sy * (r2 - .5) * .5], z = 2.2 + r1 * .8, flip = d === 0 || d === 3 ? -1 : 1, o = (y * N * 4 + x * 4 + d) * 2;
      const Q = (a, b) => { const px = c[0] + sx * a * w * flip, py = c[1] + sy * a * w * flip, t = sx ? px - x : py - y; return [px, py, z + b * w, faces[o] + t * K + .5, faces[o + 1] + (z + b * w) / H * (HT - 1) + .5, (kind % 4 + .5 + a * .49) / 4, ((kind >> 2) + .5 - b * .49) / 4, 8, d]; }; face(Q(-1, -1), Q(1, -1), Q(1, 1), Q(-1, 1));
    }
    this.artCount = v.length / 9 - this.roomCount; if (!this.room) { this.room = gl.createVertexArray(); this.roomBuf = gl.createBuffer(); this.format(this.room, this.roomBuf); } gl.bindBuffer(gl.ARRAY_BUFFER, this.roomBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    this.faces = this.texture(N * 4, N, gl.RG16UI, gl.RG_INTEGER, gl.UNSIGNED_SHORT, faces); this.wallTex = this.texture(W, wallRows, gl.RGBA32F, gl.RGBA, gl.FLOAT, wp);
    const T = () => this.target(W, AH, gl.RGBA32F, gl.RGBA, gl.FLOAT, false), U = () => this.target(W, AH, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT); this.acc = [T(), T()]; this.light = U(); this.spare = U();
    this.phase = 0; this.sample = 0; this.row = 0; this.lines = 64; this.count = 0; this.turn = null; this.marks([]);
  }
  static get PHASES() { return [8, 12, 24, 48, 96, 192, 448]; }
  get scene() { return { uGrid: this.grid, uFaces: this.faces, uLight: this.light.tex, uK: this.K, uHT: this.HT, uAtlas: this.atlas }; }
  get baked() { return this.phase >= Gfx.PHASES.length; }
  get ready() { return this.phase >= 5; }
  get progress() { const P = Gfx.PHASES; let s = 0; for (let i = 0; i < Math.min(this.phase, 5); i++) s += P[i]; if (this.phase < 5) s += this.sample + this.row / this.atlas[1] * 4; return Math.min(1, s / P.slice(0, 5).reduce((a, b) => a + b)); }
  /** 光の計算を、1コマぶん（lines行）だけ進める */
  bake(lines) {
    if (this.baked) return; const gl = this.gl, LOOPS = 4, total = this.atlas[1], n = Math.min(lines, total - this.row), old = this.acc[0], now = this.acc[1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, now.fb); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, this.row, this.atlas[0], n);
    this.use("bake", Object.assign(this.scene, { uAcc: old.tex, uWall: this.wallTex, uMix: LOOPS / (this.sample + LOOPS), uIndex: this.count, uLoops: LOOPS, uFloorRows: this.floorRows })); this.quad(now); gl.disable(gl.SCISSOR_TEST);
    this.row += n; if (this.row < total) return; this.row = 0; this.acc.reverse(); this.sample += LOOPS; this.count += LOOPS;
    if (this.sample < Gfx.PHASES[this.phase]) return;
    this.use("resolve", Object.assign(this.scene, { uAcc: this.acc[0].tex, uWall: this.wallTex, uFloorRows: this.floorRows })); this.quad(this.spare); [this.light, this.spare] = [this.spare, this.light]; this.phase++; this.sample = 0;
    if (this.baked) { this.acc.forEach(t => this.drop(t)); this.drop(this.spare); this.acc = []; this.spare = null; }
  }
  /** 床にはった矢印のテープ */
  marks(list) {
    const v = [], [W, AH] = this.atlas, K = this.K; for (const [x, y, a] of list) { const c = Math.cos(a), s = Math.sin(a), Q = (p, q) => { const X = x + (c * p - s * q) * .55, Y = y + (s * p + c * q) * .55; return [X, Y, .004, X * K / W, Y * K / AH, (1.5 + p * .49) / 4, (2.5 - q * .49) / 4, 9, 4]; }, A = Q(-1, -1), B = Q(1, -1), C = Q(1, 1), D = Q(-1, 1); for (const p of [A, B, C, A, C, D]) v.push(...p); }
    const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.markBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); this.markCount = v.length / 9;
  }

  // ---- 1コマを描く
  resize(w, h) {
    const q = this.quality, s = Math.min(1, q.tall / h) * q.scale, W = Math.max(160, Math.round(w * s)), Ht = Math.max(120, Math.round(h * s)), key = [W, Ht, q.msaa, w, h].join(); if (key === this.sizes) return; this.sizes = key;
    const gl = this.gl; this.canvas.width = Math.min(w, Math.round(w * Math.min(1, 1200 / h))); this.canvas.height = Math.min(h, 1200); this.w = W; this.h = Ht;
    [this.hdr, this.graded, ...(this.mips || []), ...(this.meters || [])].forEach(t => this.drop(t)); if (this.msFb) { gl.deleteFramebuffer(this.msFb); gl.deleteRenderbuffer(this.msColor); gl.deleteRenderbuffer(this.msDepth); }
    this.hdr = this.target(W, Ht, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT); this.graded = this.target(W, Ht, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
    this.mips = []; for (let i = 0, a = W, b = Ht; i < 6; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); this.mips.push(this.target(a, b, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT)); } this.meters = [0, 1].map(() => this.target(1, 1, gl.R32F, gl.RED, gl.FLOAT, false));
    const samples = Math.min(q.msaa, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)[0] || 0); this.msFb = gl.createFramebuffer(); this.msColor = gl.createRenderbuffer(); this.msDepth = gl.createRenderbuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msColor); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA16F, W, Ht); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msColor);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msDepth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, W, Ht); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msDepth);
  }
  /** cam: {x,y,z,a,p,roll,fov}  world: {power,flick,torches,glows,shadows,draw} */
  frame(cam, world, dt) {
    const gl = this.gl, q = this.quality; this.time += dt; const asp = this.w / this.h, ty = Math.tan(cam.fov / 2), tx = ty * asp;
    const cp = Math.cos(cam.p), f = [Math.cos(cam.a) * cp, Math.sin(cam.a) * cp, Math.sin(cam.p)], r0 = [Math.sin(cam.a), -Math.cos(cam.a), 0], u0 = [r0[1] * f[2] - r0[2] * f[1], r0[2] * f[0] - r0[0] * f[2], r0[0] * f[1] - r0[1] * f[0]], cr = Math.cos(cam.roll), sr = Math.sin(cam.roll), r = r0.map((v, i) => v * cr + u0[i] * sr), u = u0.map((v, i) => v * cr - r0[i] * sr);
    const eye = [cam.x, cam.y, cam.z], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], n = .05, fz = 220, A = (fz + n) / (n - fz), B = 2 * fz * n / (n - fz), row = (v, k) => [v[0] / k, v[1] / k, v[2] / k, -dot(v, eye) / k], X = row(r, tx), Y = row(u, ty), Z = [-f[0], -f[1], -f[2], dot(f, eye)], P = [Z[0] * A, Z[1] * A, Z[2] * A, Z[3] * A + B], Wv = Z.map(v => -v), vp = new Float32Array(16);
    for (let c = 0; c < 4; c++) { vp[c * 4] = X[c]; vp[c * 4 + 1] = Y[c]; vp[c * 4 + 2] = P[c]; vp[c * 4 + 3] = Wv[c]; }
    const basis = [r, u, f.map(v => -v)], old = this.turn || basis, turn = new Float32Array(9); for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) turn[c * 3 + k] = dot(old[k], basis[c]); this.turn = basis;
    const lit = this.lit = Object.assign(this.scene, { uVP: vp, uEye: eye, uPower: world.power, uFlick: world.flick, uTime: this.time, uTorches: world.torches.n, uShade: Math.min(world.torches.n, q.shade), uTP: world.torches.pos, uTD: world.torches.dir, uBP: world.torches.bounce, uGlows: world.glows.n, uGP: world.glows.pos, uGC: world.glows.col });
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFb); gl.viewport(0, 0, this.w, this.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthFunc(gl.LEQUAL);
    world.draw(this);                          // 箱・管・人
    this.use("room", lit); this.set({ uMat: this.mat, uArt: this.artTex, uOcc: world.shadows.data, uOccs: world.shadows.n, uMirror: q.mirror });
    gl.bindVertexArray(this.room); gl.drawArrays(gl.TRIANGLES, 0, this.roomCount); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2); gl.drawArrays(gl.TRIANGLES, this.roomCount, this.artCount); if (this.markCount) { gl.bindVertexArray(this.markVao); gl.drawArrays(gl.TRIANGLES, 0, this.markCount); } gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.hdr.fb); gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    let src = this.hdr; this.mips.forEach((m, i) => { this.use("down", { uT: src.tex, uPx: [1 / src.w, 1 / src.h], uFirst: i ? 0 : 1 }); this.quad(m); src = m; });
    this.use("meter", { uT: this.mips[4].tex, uOld: this.meters[0].tex, uStep: 1 - Math.exp(-dt * 1.7) }); this.quad(this.meters[1]); this.meters.reverse();
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); for (let i = this.mips.length - 1; i > 0; i--) { this.use("up", { uT: this.mips[i].tex, uPx: [1 / this.mips[i].w, 1 / this.mips[i].h], uGain: .85 }); this.quad(this.mips[i - 1]); } gl.disable(gl.BLEND);
    this.use("grade", { uT: this.hdr.tex, uBloom: this.mips[0].tex, uMeter: this.meters[0].tex, uTurn: turn, uTan: [tx, ty], uGain: q.gain, uFade: world.fade, uBlur: q.blur * Math.min(1, .011 / Math.max(dt, .004)), uWarm: world.warm }); this.quad(this.graded);
    this.use("tape", { uT: this.graded.tex, uSize: [this.canvas.width, this.canvas.height], uTime: this.time % 1000, uAmount: q.tape, uGlitch: world.glitch }); gl.viewport(0, 0, this.canvas.width, this.canvas.height); this.quad(null);
  }
  /** 箱を1つ描く。向きは壁の向き d か、角度 */
  box(c, half, d, color, o = {}) {
    const gl = this.gl, a = typeof d === "number" ? d : 0; if (this.now !== this.program.box) { this.use("box", this.lit); this.set({ uArt: this.artTex }); } const t = o.tile === undefined ? 0 : o.tile, keep = this.unit;
    this.set({ uC: c, uS: half, uX: [Math.cos(a), Math.sin(a), 0], uY: [-Math.sin(a), Math.cos(a), 0], uColor: color, uEmit: o.emit || [0, 0, 0], uGloss: o.gloss || 0, uStyle: o.style || 0, uTile: [t % 4 / 4 + .004, (t >> 2) / 4 + .004, .242, .242] }); this.unit = keep; gl.bindVertexArray(this.cube); gl.drawArrays(gl.TRIANGLES, 0, 36);
  }
  /** 管をためておき、flush でまとめて描く */
  tube(a, b, ra, rb, c, gloss) { if (this.tubes >= 900) return; this.tubeData.set([a[0], a[1], a[2], ra, b[0], b[1], b[2], rb, c[0], c[1], c[2], gloss], this.tubes++ * 12); }
  flush() { if (!this.tubes) return; const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.tubeBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.tubeData, 0, this.tubes * 12); this.use("tube", this.lit); gl.bindVertexArray(this.tubeVao); gl.drawArraysInstanced(gl.TRIANGLES, 0, this.tubeCount, this.tubes); this.tubes = 0; }
  body(at, a, joints, ends, head, face, band, lamp) { const gl = this.gl; this.use("body", this.lit); this.set({ uC: at, uA: [Math.cos(a), Math.sin(a)], uJ: joints, uK2: ends, uHead: head, uFace: face, uBand: band, uLamp: lamp }); gl.bindVertexArray(this.cube); gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.drawArrays(gl.TRIANGLES, 0, 36); gl.disable(gl.CULL_FACE); }
}
