// アイコンと壁紙。画像ファイルは使わず、すべてこの場で描く（Appleの絵は使っていない）。
var Art = (function () {
  "use strict";
  var A = {}, TAU = Math.PI * 2;
  function canvas(w, h, k) { var c = document.createElement("canvas"); c.width = w * k; c.height = h * k; var g = c.getContext("2d"); g.scale(k, k); return { el: c, g: g }; }
  function fill(g, a, b, h) { var f = g.createLinearGradient(0, 0, 0, h || 57); f.addColorStop(0, a); f.addColorStop(1, b); return f; }
  function round(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function circle(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); }
  function text(g, s, x, y, size, color, weight) { g.font = (weight || "bold") + " " + size + "px Helvetica, 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', sans-serif"; g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s, x, y); }
  function line(g, points, color, width) { g.strokeStyle = color; g.lineWidth = width; g.lineCap = g.lineJoin = "round"; g.beginPath(); for (var i = 0; i < points.length; i += 2) g[i ? "lineTo" : "moveTo"](points[i], points[i + 1]); g.stroke(); }
  function handset(g, s) { g.save(); g.scale(s, s); g.beginPath(); g.moveTo(5.2, 3.6); g.lineTo(8.4, 3); g.lineTo(10.4, 8); g.lineTo(8, 9.9); g.bezierCurveTo(9.4, 12.8, 11.2, 14.6, 14.1, 16); g.lineTo(16, 13.6); g.lineTo(21, 15.6); g.lineTo(20.4, 18.8); g.bezierCurveTo(20, 20.4, 19, 21, 17.6, 21); g.bezierCurveTo(9.8, 20.6, 3.4, 14.2, 3, 6.4); g.bezierCurveTo(3, 5, 3.6, 4, 5.2, 3.6); g.closePath(); g.fill(); g.restore(); }
  var GREEN = ["#8ee06f", "#1f9a16"], BLUE = ["#7cc0f7", "#1b62c9"], GRAY = ["#d5d9de", "#7b838d"], DARK = ["#5a5e66", "#121417"], WHITE = ["#ffffff", "#d9dde2"];

  // 絵の中で小さく使う音符
  function note(g, c) { line(g, [23, 40, 23, 17, 39, 13, 39, 36], c, 4); line(g, [23, 22, 39, 18], c, 5); g.fillStyle = c; g.save(); g.translate(19, 41); g.scale(1.25, 1); circle(g, 0, 0, 5); g.restore(); g.fill(); g.save(); g.translate(35, 37); g.scale(1.25, 1); circle(g, 0, 0, 5); g.restore(); g.fill(); }

  // それぞれのアイコンの絵。57×57の中に描く。最後の false は、上からのツヤをかけない印
  var DRAW = {
    phone: [GREEN, function (g) { g.fillStyle = "#fff"; g.translate(6, 6); handset(g, 1.88); }],
    mail: [BLUE, function (g) { g.fillStyle = "#fff"; round(g, 8, 16, 41, 27, 3); g.fill(); line(g, [9, 17, 28.5, 33, 48, 17], "#7fa6d6", 2); line(g, [9, 42, 23, 29], "#c3d5ec", 1.4); line(g, [48, 42, 34, 29], "#c3d5ec", 1.4); }],
    web: [["#b9e0fb", "#2f7fd4"], function (g) { circle(g, 28.5, 28.5, 21); g.fillStyle = fill(g, "#4aa3ec", "#0f4fa8"); g.fill(); g.strokeStyle = "#eef3f7"; g.lineWidth = 3; g.stroke(); for (var i = 0; i < 24; i++) { var a = i * TAU / 24, r = i % 6 ? 18 : 16; line(g, [28.5 + Math.cos(a) * r, 28.5 + Math.sin(a) * r, 28.5 + Math.cos(a) * 19.4, 28.5 + Math.sin(a) * 19.4], "rgba(255,255,255,.7)", .8); } g.translate(28.5, 28.5); g.rotate(Math.PI / 4); g.fillStyle = "#e8402a"; g.beginPath(); g.moveTo(0, -16); g.lineTo(4, 0); g.lineTo(-4, 0); g.fill(); g.fillStyle = "#fff"; g.beginPath(); g.moveTo(0, 16); g.lineTo(4, 0); g.lineTo(-4, 0); g.fill(); }],
    ipod: [["#ffb45a", "#e0600a"], function (g) { round(g, 17, 7, 23, 43, 4); g.fillStyle = "#fbfbfb"; g.fill(); g.fillStyle = "#38414d"; g.fillRect(20, 11, 17, 13); circle(g, 28.5, 37, 9); g.fillStyle = "#c9cdd2"; g.fill(); circle(g, 28.5, 37, 3.4); g.fillStyle = "#fbfbfb"; g.fill(); }],
    sms: [GREEN, function (g) { g.fillStyle = "#fff"; g.save(); g.translate(28.5, 26); g.scale(1, .78); circle(g, 0, 0, 20.5); g.restore(); g.fill(); g.beginPath(); g.moveTo(16, 36); g.lineTo(13, 48); g.lineTo(27, 41); g.fill(); [19, 28.5, 38].forEach(function (x) { circle(g, x, 26, 2.8); g.fillStyle = "#37a528"; g.fill(); }); }],
    calendar: [WHITE, function (g) { var d = new Date(); g.fillStyle = fill(g, "#e2574c", "#a81a12", 17); g.fillRect(0, 0, 57, 17); text(g, ["日", "月", "火", "水", "木", "金", "土"][d.getDay()] + "曜日", 28.5, 9, 10.5, "#fff"); text(g, String(d.getDate()), 28.5, 38, 35, "#26292d"); }, false],
    photos: [["#b7e3fb", "#4f9ed6"], function (g) { g.fillStyle = "#3f9b34"; g.fillRect(0, 42, 57, 15); line(g, [28.5, 57, 28.5, 30], "#2c7a22", 3); g.translate(28.5, 25); for (var i = 0; i < 12; i++) { g.save(); g.rotate(i * TAU / 12); g.fillStyle = i % 2 ? "#ffd21c" : "#f7b500"; g.beginPath(); g.save(); g.scale(.42, 1); g.arc(0, -11.5, 8.6, 0, TAU); g.restore(); g.fill(); g.restore(); } circle(g, 0, 0, 7.4); g.fillStyle = "#6b3e14"; g.fill(); }],
    camera: [GRAY, function (g) { round(g, 6, 15, 45, 30, 5); g.fillStyle = fill(g, "#5b6067", "#17191c"); g.fill(); g.fillStyle = "#17191c"; g.fillRect(19, 10, 18, 7); circle(g, 28.5, 30, 12.5); g.fillStyle = "#cfd3d8"; g.fill(); circle(g, 28.5, 30, 10); g.fillStyle = fill(g, "#0e2748", "#3f7fc4"); g.fill(); circle(g, 25, 26, 3); g.fillStyle = "rgba(255,255,255,.75)"; g.fill(); }],
    video: [["#c4a27a", "#6b4a2a"], function (g) { round(g, 7, 9, 43, 34, 5); g.fillStyle = "#3a2817"; g.fill(); round(g, 11, 13, 29, 26, 4); g.fillStyle = fill(g, "#e9f1f4", "#94aab4"); g.fill(); g.fillStyle = "#5b3d20"; g.beginPath(); g.moveTo(21, 19); g.lineTo(33, 26); g.lineTo(21, 33); g.fill(); [18, 26].forEach(function (y) { circle(g, 45, y, 2.2); g.fillStyle = "#d8c19f"; g.fill(); }); line(g, [17, 44, 15, 50], "#3a2817", 3); line(g, [40, 44, 42, 50], "#3a2817", 3); }],
    maps: [["#e6ecd2", "#bccb9c"], function (g) { g.fillStyle = "#9fc6ee"; g.beginPath(); g.moveTo(0, 38); g.quadraticCurveTo(24, 32, 30, 57); g.lineTo(0, 57); g.fill(); line(g, [0, 16, 57, 30], "#fff", 7); line(g, [38, 0, 27, 57], "#f7cf52", 7); g.fillStyle = "#e23b2e"; g.beginPath(); g.arc(36, 19, 8, Math.PI, 0); g.lineTo(36, 39); g.fill(); circle(g, 36, 19, 3); g.fillStyle = "#7a130b"; g.fill(); }],
    weather: [BLUE, function (g) { circle(g, 28.5, 24, 13); g.fillStyle = fill(g, "#fff07a", "#ffb400", 40); g.fill(); text(g, "23°", 29.5, 46, 15, "#fff"); }],
    voice: [["#9da4ad", "#2b2f35"], function (g) { round(g, 21, 7, 15, 28, 7.5); g.fillStyle = fill(g, "#fdfdfd", "#8d9299", 34); g.fill(); [13, 18, 23].forEach(function (y) { line(g, [22, y, 35, y], "#6d7178", 1.2); }); g.strokeStyle = "#e6e8ea"; g.lineWidth = 2.6; g.beginPath(); g.arc(28.5, 27, 13, 0, Math.PI); g.stroke(); line(g, [28.5, 40, 28.5, 48], "#e6e8ea", 2.6); line(g, [20, 49, 37, 49], "#e6e8ea", 2.6); }],
    memo: [["#fff9b0", "#f3e476"], function (g) { g.fillStyle = fill(g, "#8d5f35", "#5a3617", 13); g.fillRect(0, 0, 57, 13); for (var y = 22; y < 57; y += 8) line(g, [0, y, 57, y], "#c9bd62", 1); line(g, [11, 13, 11, 57], "#dc9a86", 1); line(g, [17, 27, 40, 27], "#6a4a1c", 2); line(g, [17, 35, 46, 35], "#6a4a1c", 2); line(g, [17, 43, 32, 43], "#6a4a1c", 2); }, false],
    clock: [DARK, function (g) { circle(g, 28.5, 28.5, 22); g.fillStyle = "#fafafa"; g.fill(); for (var i = 0; i < 12; i++) { var a = i * TAU / 12; line(g, [28.5 + Math.sin(a) * 18, 28.5 - Math.cos(a) * 18, 28.5 + Math.sin(a) * 20, 28.5 - Math.cos(a) * 20], "#333", 1.6); } line(g, [28.5, 28.5, 20, 19], "#111", 3); line(g, [28.5, 28.5, 41, 21], "#111", 2.2); line(g, [28.5, 33, 28.5, 13], "#d2231a", 1); circle(g, 28.5, 28.5, 2); g.fillStyle = "#d2231a"; g.fill(); }],
    calculator: [["#6b625a", "#1d1916"], function (g) { var s = ["−", "+", "×", "="], c = ["#7c7168", "#7c7168", "#7c7168", "#f08a22"]; for (var i = 0; i < 4; i++) { var x = 6 + (i % 2) * 23, y = 6 + (i >> 1) * 23; round(g, x, y, 22, 22, 4); g.fillStyle = fill(g, c[i], i === 3 ? "#d25c00" : "#3b332c", 50); g.fill(); text(g, s[i], x + 11, y + 11.5, 19, "#fff"); } }],
    settings: [["#b5bcc5", "#59616b"], function (g) { function gear(x, y, r, n, c) { g.save(); g.translate(x, y); g.fillStyle = c; for (var i = 0; i < n; i++) { g.rotate(TAU / n); g.fillRect(-r * .17, -r * 1.24, r * .34, r * .5); } circle(g, 0, 0, r); g.fill(); circle(g, 0, 0, r * .45); g.fillStyle = "#6c747e"; g.fill(); g.restore(); } gear(24, 31, 15, 10, "#33383f"); gear(43, 15, 8, 8, "#454b53"); }],
    store: [["#8fd0f5", "#1767b5"], function (g) { circle(g, 28.5, 28.5, 19.5); g.strokeStyle = "#fff"; g.lineWidth = 3.4; g.stroke(); round(g, 19, 25, 19, 14, 2); g.fillStyle = "#fff"; g.fill(); g.lineWidth = 2.6; g.beginPath(); g.arc(28.5, 25, 5.5, Math.PI, 0); g.stroke(); }],
    music: [["#c79cf0", "#6a21b0"], function (g) { circle(g, 28.5, 28.5, 19.5); g.strokeStyle = "#fff"; g.lineWidth = 3.4; g.stroke(); line(g, [25, 37, 25, 20, 37, 17, 37, 34], "#fff", 3); circle(g, 22, 37, 3.8); g.fillStyle = "#fff"; g.fill(); circle(g, 34, 34, 3.8); g.fill(); }],
    compass: [["#3f444b", "#0c0d0f"], function (g) { circle(g, 28.5, 28.5, 22); g.strokeStyle = "#cfd3d8"; g.lineWidth = 2; g.stroke(); text(g, "N", 28.5, 13, 9, "#fff"); g.translate(28.5, 30); g.rotate(.6); g.fillStyle = "#e23b2e"; g.beginPath(); g.moveTo(0, -15); g.lineTo(4.5, 0); g.lineTo(-4.5, 0); g.fill(); g.fillStyle = "#eee"; g.beginPath(); g.moveTo(0, 15); g.lineTo(4.5, 0); g.lineTo(-4.5, 0); g.fill(); }],
    contacts: [["#c99a63", "#7c5026"], function (g) { round(g, 12, 6, 36, 45, 3); g.fillStyle = "#f7f2e6"; g.fill(); circle(g, 30, 22, 7.5); g.fillStyle = "#8f959c"; g.fill(); g.beginPath(); g.arc(30, 44, 13, Math.PI, 0); g.fill(); [13, 22, 31, 40].forEach(function (y, i) { g.fillStyle = ["#e2574c", "#f0a52b", "#5aa84a", "#4a86cf"][i]; g.fillRect(48, y - 3, 5, 7); }); }],
    music6: [["#ffb75e", "#e2620c"], function (g) { note(g, "#fff"); }],
    reminders: [["#fdfdfb", "#dcdcd4"], function (g) { g.fillStyle = fill(g, "#56595f", "#2b2d31", 12); g.fillRect(0, 0, 57, 11); [19, 31, 43].forEach(function (y, i) { round(g, 8, y - 4, 9, 9, 2); g.strokeStyle = "#7c8188"; g.lineWidth = 1.4; g.stroke(); if (i < 2) line(g, [10, y, 12.5, y + 3, 18, y - 5], "#1f7fe0", 2.2); line(g, [23, y + 1, 49 - i * 6, y + 1], "#8d9299", 2.2); }); }, false],
    games: [["#3d3a36", "#0f0e0d"], function (g) { [["#f2b01e", 18, 18], ["#d8372b", 39, 18], ["#3f9ae0", 18, 39], ["#5fb23a", 39, 39]].forEach(function (c) { round(g, c[1] - 9, c[2] - 9, 18, 18, 4); g.fillStyle = fill(g, "#fff", c[0], c[2] + 4); g.fill(); g.strokeStyle = "#d9b873"; g.lineWidth = 1; g.stroke(); }); g.fillStyle = "#fff"; g.beginPath(); g.moveTo(15, 13); g.lineTo(23, 18); g.lineTo(15, 23); g.fill(); circle(g, 39, 18, 4); g.fill(); g.fillRect(14, 35, 8, 8); line(g, [35, 35, 43, 43], "#fff", 2.6); line(g, [43, 35, 35, 43], "#fff", 2.6); }],
    pass: [["#3a3d42", "#0e0f11"], function (g) { [["#3f9ae0", 10], ["#5fb23a", 19], ["#f0a52b", 28], ["#efeae0", 37]].forEach(function (c) { round(g, 8, c[1], 41, 34, 3); g.fillStyle = fill(g, "#fff", c[0], c[1] + 9); g.fill(); g.fillStyle = c[0]; g.fillRect(8, c[1] + 4, 41, 30); }); g.fillStyle = "#1a1b1e"; g.fillRect(0, 50, 57, 7); }],
    face: [["#f3f4f6", "#aab0b8"], function (g) { round(g, 8, 17, 28, 24, 5); g.fillStyle = fill(g, "#7be05a", "#219a16", 48); g.fill(); g.beginPath(); g.moveTo(38, 26); g.lineTo(49, 18); g.lineTo(49, 40); g.lineTo(38, 32); g.fill(); }],
    movies: [["#6cc4f0", "#1565ad"], function (g) { round(g, 8, 22, 41, 25, 3); g.fillStyle = "#1b1d20"; g.fill(); g.save(); g.translate(8, 20); g.rotate(-.18); g.fillStyle = "#f4f4f4"; g.fillRect(0, -7, 41, 8); g.fillStyle = "#1b1d20"; [3, 14, 25, 36].forEach(function (x) { g.beginPath(); g.moveTo(x, -7); g.lineTo(x + 5, -7); g.lineTo(x + 1, 1); g.lineTo(x - 4, 1); g.fill(); }); g.restore(); [30, 37].forEach(function (y) { line(g, [14, y, 42, y], "#8a8f96", 1.6); }); }],
    netphone: [["#5fbf8c", "#1d6a45"], function (g) { round(g, 9, 30, 39, 18, 5); g.fillStyle = "#eef1ef"; g.fill(); for (var i = 0; i < 8; i++) { round(g, 15 + (i % 4) * 7.6, 34 + (i >> 2) * 6, 4.6, 3.6, 1); g.fillStyle = "#1d5f3d"; g.fill(); } g.strokeStyle = "#eef1ef"; g.lineWidth = 5.6; g.beginPath(); g.arc(28.5, 31, 17, Math.PI * 1.17, Math.PI * 1.83); g.stroke(); round(g, 7, 20, 11, 7, 2.5); g.fillStyle = "#eef1ef"; g.fill(); round(g, 39, 20, 11, 7, 2.5); g.fill(); }],
    midnight: [["#3b2b08", "#0b0700"], function (g) { g.fillStyle = "rgba(255,182,61,.45)"; g.beginPath(); g.moveTo(28.5, 52); g.lineTo(8, 9); g.lineTo(49, 9); g.fill(); g.fillStyle = "#f1efe6"; g.beginPath(); g.arc(28.5, 21, 8.5, Math.PI, 0); g.lineTo(37, 38); g.lineTo(34, 35); g.lineTo(31, 38); g.lineTo(28.5, 35); g.lineTo(26, 38); g.lineTo(23, 35); g.lineTo(20, 38); g.fill(); g.fillStyle = "#0b0700"; circle(g, 25.5, 21, 1.7); g.fill(); circle(g, 31.5, 21, 1.7); g.fill(); circle(g, 28.5, 27, 1.8); g.fill(); }],
    record: [["#4a4b50", "#141416"], function (g) { round(g, 16, 6, 25, 45, 5); g.strokeStyle = "#f2f2f7"; g.lineWidth = 2.6; g.stroke(); circle(g, 28.5, 28.5, 8.4); g.fillStyle = "#ff3b30"; g.fill(); }],
    talk: [["#9aa7e6", "#4754a8"], function (g) { g.fillStyle = "#fff"; round(g, 8, 13, 33, 21, 8); g.fill(); g.beginPath(); g.moveTo(15, 32); g.lineTo(13, 42); g.lineTo(26, 33); g.fill(); round(g, 25, 27, 24, 16, 7); g.fillStyle = "#dfe3fb"; g.fill(); g.beginPath(); g.moveTo(43, 41); g.lineTo(46, 49); g.lineTo(34, 42); g.fill(); }],
    bird: [["#a9e1f9", "#2a9fd6"], function (g) { g.fillStyle = "#fff"; circle(g, 27, 32, 12.5); g.fill(); circle(g, 38, 21, 7.6); g.fill(); g.beginPath(); g.moveTo(44, 19); g.lineTo(52, 22); g.lineTo(44, 25); g.fill(); g.beginPath(); g.moveTo(6, 22); g.quadraticCurveTo(14, 46, 34, 40); g.lineTo(27, 22); g.quadraticCurveTo(16, 30, 6, 22); g.fill(); circle(g, 39.5, 19.5, 1.5); g.fillStyle = "#2a6f97"; g.fill(); }]
  };

  /// フォルダ: 中のアイコンを小さく並べる
  A.folder = function (names) {
    var c = canvas(57, 57, 2), g = c.g; round(g, 1, 1, 55, 55, 10); g.fillStyle = fill(g, "rgba(170,178,188,.55)", "rgba(60,66,74,.65)"); g.fill(); g.strokeStyle = "rgba(235,240,245,.85)"; g.lineWidth = 1.6; g.stroke();
    names.slice(0, 9).forEach(function (n, i) { g.drawImage(A.icon(n), 7.5 + (i % 3) * 14.8, 7.5 + Math.floor(i / 3) * 14.8, 12.4, 12.4); }); return c.el;
  };
  /// 更新画面などで使う、番号つきのしるし
  A.mark = function (n) { var c = canvas(64, 64, 2), g = c.g; round(g, 1, 1, 62, 62, 12); g.fillStyle = fill(g, "#6a7280", "#1c2026", 64); g.fill(); round(g, 13, 13, 38, 38, 9); g.strokeStyle = "#e8eaed"; g.lineWidth = 4; g.stroke(); text(g, String(n), 32, 33, 24, "#e8eaed"); return c.el; };
  A.camera = function () { var c = canvas(30, 26, 2), g = c.g; round(g, 1, 5, 28, 19, 3); g.fillStyle = "#c9ccd0"; g.fill(); g.fillRect(10, 1, 10, 6); circle(g, 15, 14.5, 6.4); g.fillStyle = "#33363a"; g.fill(); circle(g, 15, 14.5, 3.6); g.fillStyle = "#c9ccd0"; g.fill(); return c.el; };

  A.icon = function (name) {
    var c = canvas(57, 57, 2), g = c.g, d = DRAW[name];
    round(g, 0, 0, 57, 57, 10); g.clip();
    g.fillStyle = fill(g, d[0][0], d[0][1]); g.fillRect(0, 0, 57, 57);
    g.save(); d[1](g); g.restore();
    if (d[2] !== false) {   // 当時のアイコンの特徴だった、上半分の丸いツヤ
      g.fillStyle = fill(g, "rgba(255,255,255,.62)", "rgba(255,255,255,.1)", 32);
      g.beginPath(); g.ellipse ? g.ellipse(28.5, -6, 52, 33, 0, 0, TAU) : g.arc(28.5, -34, 62, 0, TAU); g.fill();
    }
    round(g, .5, .5, 56, 56, 9.5); g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 1; g.stroke();
    return c.el;
  };

  A.battery = function (level, charging, dark) {
    var c = canvas(23, 11, 2), g = c.g, col = dark ? "#2d3642" : "#fff";
    round(g, .75, .75, 19, 9.5, 2); g.strokeStyle = col; g.lineWidth = 1.3; g.stroke(); g.fillStyle = col; g.fillRect(20.5, 3.4, 2, 4.2);
    g.fillStyle = level <= .2 && !charging ? "#e5281e" : charging ? "#5fd12c" : col; g.fillRect(2.4, 2.4, 15.7 * Math.max(.05, level), 6.2);
    if (charging) { g.fillStyle = dark ? "#fff" : "#000"; g.beginPath(); g.moveTo(11.5, 1.5); g.lineTo(6.6, 6.2); g.lineTo(9.6, 6.2); g.lineTo(8.4, 9.6); g.lineTo(13.4, 4.8); g.lineTo(10.4, 4.8); g.fill(); }
    c.el.style.width = "23px"; c.el.style.height = "11px";
    return c.el;
  };
  A.wifi = function (dark) { var c = canvas(15, 11, 2), g = c.g; g.strokeStyle = g.fillStyle = dark ? "#2d3642" : "#fff"; g.lineWidth = 1.9; [3.6, 6.6, 9.6].forEach(function (r) { g.beginPath(); g.arc(7.5, 10.6, r, Math.PI * 1.25, Math.PI * 1.75); g.stroke(); }); circle(g, 7.5, 9.6, 1.3); g.fill(); c.el.style.width = "15px"; c.el.style.height = "11px"; return c.el; };
  A.plane = function (dark) { var c = canvas(13, 11, 2), g = c.g; text(g, "✈", 6.5, 6, 12, dark ? "#2d3642" : "#fff"); c.el.style.width = "13px"; c.el.style.height = "11px"; return c.el; };
  A.loupe = function (color) { var c = canvas(13, 13, 2); circle(c.g, 5.2, 5.2, 3.9); c.g.strokeStyle = color; c.g.lineWidth = 1.7; c.g.stroke(); line(c.g, [8.2, 8.2, 11.6, 11.6], color, 2.2); return c.el; };

  A.dial = function (h, m, night) {
    var c = canvas(68, 68, 2), g = c.g; circle(g, 34, 34, 32); g.fillStyle = night ? fill(g, "#3c4148", "#0c0d0f", 68) : fill(g, "#ffffff", "#dfe3e8", 68); g.fill(); g.strokeStyle = "#8b9097"; g.lineWidth = 2; g.stroke();
    var ink = night ? "#fff" : "#1a1c1f"; for (var i = 1; i <= 12; i++) { var a = i * TAU / 12; text(g, String(i), 34 + Math.sin(a) * 25, 34 - Math.cos(a) * 25, 8, ink); }
    var x = (h % 12 + m / 60) * TAU / 12, y = m * TAU / 60; line(g, [34, 34, 34 + Math.sin(x) * 13, 34 - Math.cos(x) * 13], ink, 3); line(g, [34, 34, 34 + Math.sin(y) * 20, 34 - Math.cos(y) * 20], ink, 2); circle(g, 34, 34, 2.4); g.fillStyle = "#d2231a"; g.fill(); return c.el;
  };

  // 気象庁の天気コード: 100番台=晴れ、200番台=くもり、300番台=雨、400番台=雪
  A.sky = function (code) {
    var c = canvas(36, 36, 2), g = c.g, n = +code, sun = n < 200 || n === 201 || n === 210 || n === 211 || n === 311, cloud = n > 100, wet = (n >= 300 && n < 400) || [102, 103, 106, 107, 108, 112, 113, 114, 118, 119, 202, 203, 206, 212, 213, 214, 218].indexOf(n) >= 0, snow = n >= 400 || [104, 105, 115, 116, 117, 204, 205, 215, 216, 217].indexOf(n) >= 0;
    if (sun) { circle(g, cloud ? 13 : 18, cloud ? 13 : 18, cloud ? 7.5 : 10); g.fillStyle = fill(g, "#fff07a", "#ffb400", 30); g.fill(); for (var i = 0; i < 8 && !cloud; i++) { var a = i * TAU / 8; line(g, [18 + Math.cos(a) * 12.5, 18 + Math.sin(a) * 12.5, 18 + Math.cos(a) * 15.5, 18 + Math.sin(a) * 15.5], "#ffd23a", 2); } }
    if (cloud) { g.fillStyle = fill(g, "#ffffff", "#c3ccd6", 30); circle(g, 13, 21, 6.5); g.fill(); circle(g, 21, 17.5, 8); g.fill(); circle(g, 28, 22, 5.5); g.fill(); g.fillRect(13, 20, 15, 7.5); }
    if (wet) [12, 19, 26].forEach(function (x) { line(g, [x, 29, x - 2, 34], "#8fd0ff", 2); });
    if (snow) [12, 19, 26].forEach(function (x) { circle(g, x, 32, 1.9); g.fillStyle = "#fff"; g.fill(); });
    return c.el;
  };

  // 壁紙。乱数の種を固定して、いつも同じ絵になるようにする
  A.walls = ["しずく", "夕焼け", "夜の街", "草原", "青い光", "木目", "さざ波"];
  A.wall = function (n, w, h) {
    var c = canvas(320, 480, w / 320), g = c.g, seed = n * 977 + 13, i, x, y, r; function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; } if (h) c.el.height = h;
    if (h) g.scale(w / 320, w / 320);
    if (n === 0) { g.fillStyle = fill(g, "#8fa9b5", "#3b5563", 480); g.fillRect(0, 0, 320, 480); for (i = 0; i < 260; i++) { x = rnd() * 320; y = rnd() * 480; r = 1.5 + Math.pow(rnd(), 4) * 17; var d = g.createRadialGradient(x - r * .3, y - r * .4, r * .1, x, y, r); d.addColorStop(0, "rgba(255,255,255,.75)"); d.addColorStop(.35, "rgba(190,215,225,.28)"); d.addColorStop(.85, "rgba(20,40,52,.35)"); d.addColorStop(1, "rgba(235,248,252,.55)"); circle(g, x, y, r); g.fillStyle = d; g.fill(); } }
    else if (n === 1) { var s = g.createLinearGradient(0, 0, 0, 480); s.addColorStop(0, "#1b2350"); s.addColorStop(.45, "#a8456b"); s.addColorStop(.68, "#ff9a4d"); s.addColorStop(.7, "#5a3148"); s.addColorStop(1, "#120d1f"); g.fillStyle = s; g.fillRect(0, 0, 320, 480); circle(g, 160, 316, 34); g.save(); g.beginPath(); g.rect(0, 0, 320, 335); g.clip(); circle(g, 160, 322, 34); g.fillStyle = "#ffe2a0"; g.fill(); g.restore(); for (i = 0; i < 46; i++) { y = 338 + rnd() * 120; x = 160 + (rnd() - .5) * (y - 320) * 1.1; line(g, [x, y, x + 6 + rnd() * 22, y], "rgba(255,190,120,.4)", 1.3); } }
    else if (n === 2) { g.fillStyle = fill(g, "#050917", "#26305c", 480); g.fillRect(0, 0, 320, 480); for (i = 0; i < 90; i++) { circle(g, rnd() * 320, rnd() * 260, rnd() * 1.1); g.fillStyle = "rgba(255,255,255,.7)"; g.fill(); } for (var k = 0; k < 2; k++) for (x = -8; x < 320; x += 26 + rnd() * 18) { r = (k ? 90 : 170) + rnd() * 120; g.fillStyle = k ? "#0a0d1c" : "#161c3a"; var bw = 28 + rnd() * 24; g.fillRect(x, 480 - r, bw, r); for (y = 488 - r; y < 474; y += 9) for (i = 4; i < bw - 5; i += 7) if (rnd() < .33) { g.fillStyle = rnd() < .8 ? "#ffd98a" : "#9fd6ff"; g.fillRect(x + i, y, 3, 4); } } }
    else if (n === 3) { g.fillStyle = fill(g, "#4d9be0", "#d9effb", 300); g.fillRect(0, 0, 320, 480); for (i = 0; i < 26; i++) { circle(g, 40 + rnd() * 250, 90 + rnd() * 70, 10 + rnd() * 22); g.fillStyle = "rgba(255,255,255,.5)"; g.fill(); } g.fillStyle = fill(g, "#7cc04a", "#2f7a1e", 480); g.beginPath(); g.moveTo(0, 300); g.quadraticCurveTo(120, 230, 320, 310); g.lineTo(320, 480); g.lineTo(0, 480); g.fill(); for (i = 0; i < 420; i++) { x = rnd() * 320; y = 330 + rnd() * 150; line(g, [x, y, x + (rnd() - .5) * 5, y - 6 - rnd() * 10], rnd() < .5 ? "rgba(190,230,120,.5)" : "rgba(30,90,20,.45)", 1); } }
    else if (n === 4) { g.fillStyle = fill(g, "#0a1a3d", "#03060f", 480); g.fillRect(0, 0, 320, 480); for (i = 0; i < 9; i++) { g.strokeStyle = "rgba(" + (60 + i * 14) + "," + (140 + i * 10) + ",255,.2)"; g.lineWidth = 5 + rnd() * 12; g.beginPath(); y = 160 + i * 20; g.moveTo(-10, y + rnd() * 60); g.bezierCurveTo(90, y - 150, 210, y + 190, 330, y - 60 + rnd() * 80); g.stroke(); } }
    else if (n === 6) { g.fillStyle = fill(g, "#a9bccb", "#3e6079", 480); g.fillRect(0, 0, 320, 480); [[110, 170, 1], [255, 330, .75], [60, 410, .6], [270, 60, .5]].forEach(function (p) { for (i = 0; i < 26; i++) { r = 6 + i * 9 * p[2]; var f = 1 - i / 27; g.save(); g.translate(p[0], p[1]); g.scale(1, .62); circle(g, 0, 0, r); g.restore(); g.strokeStyle = i % 2 ? "rgba(255,255,255," + .5 * f + ")" : "rgba(18,46,68," + .42 * f + ")"; g.lineWidth = 3.4 * p[2]; g.stroke(); } }); }
    else { g.fillStyle = "#8a5a2e"; g.fillRect(0, 0, 320, 480); for (i = 0; i < 170; i++) { x = rnd() * 320; g.strokeStyle = rnd() < .5 ? "rgba(60,32,10,.22)" : "rgba(210,150,90,.18)"; g.lineWidth = .6 + rnd() * 2.6; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + rnd() * 16 - 8, 160, x + rnd() * 16 - 8, 320, x + rnd() * 8 - 4, 480); g.stroke(); } [80, 160, 240].forEach(function (v) { line(g, [v, 0, v, 480], "rgba(30,14,2,.6)", 2); }); }
    return c.el;
  };
  A.canvas = canvas; A.line = line; A.circle = circle; A.round = round; A.text = text;
  return A;
})();
