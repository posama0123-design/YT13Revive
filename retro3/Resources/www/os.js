// Retro OS 3 の土台: ロック画面、ホーム画面、検索、アプリの開閉、警告、設定の保存。
// iPhone 4s (iOS 9) で動くよう、古い書き方(ES5)だけで書いている。
var OS = (function () {
  "use strict";
  var S = { apps: {} }, $ = function (id) { return document.getElementById(id); };
  var native = /RetroNative/.test(navigator.userAgent), current = null, page = 1, locked = true, editing = false, leave = null;
  var pages, order, power = { level: 1, charging: false }, icons = {};

  // ---- 保存と、iPhoneアプリへの合図
  S.load = function (key, other) { try { var v = JSON.parse(localStorage.getItem("retro3-" + key)); return v === null ? other : v; } catch (e) { return other; } };
  S.save = function (key, value) { try { localStorage.setItem("retro3-" + key, JSON.stringify(value)); } catch (e) {} };
  S.native = native;
  S.call = function (what) {
    if (!native) return false;
    var f = document.createElement("iframe"); f.style.display = "none"; f.src = "retro://" + what; document.body.appendChild(f);
    setTimeout(function () { document.body.removeChild(f); }, 0);
    return true;
  };
  var audio = null;
  S.beep = function (f, sec, vol) { var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; audio = audio || new AC(); var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime; o.frequency.value = f; g.gain.setValueAtTime(vol, t); g.gain.linearRampToValueAtTime(0, t + sec); o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + sec); };
  S.sound = function (name) { if (!S.load("sound", true)) return; if (!S.call("sound/" + name)) S.beep(name === "tick" ? 1500 : name === "lock" ? 700 : 950, .04, .03); };

  // ---- 部品
  S.el = function (tag, cls, text, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; if (parent) parent.appendChild(e); return e; };
  var lastTouch = 0;
  function point(e) { var t = e.changedTouches ? e.changedTouches[0] : e, r = $("screen").getBoundingClientRect(), k = r.width / 320; return { x: (t.clientX - r.left) / k, y: (t.clientY - r.top) / k }; }
  /// 指とマウスを同じように扱う。h.down が false を返したら追いかけない
  S.track = function (el, h) {
    function start(e) {
      var touch = e.type === "touchstart"; if (touch) lastTouch = Date.now(); else if (Date.now() - lastTouch < 900 || e.button) return;
      var from = point(e), now = from; if (h.down && h.down(from, e) === false) return;
      function move(ev) { now = point(ev); if (h.move) h.move(now, from, ev); }
      function up(ev) { document.removeEventListener(touch ? "touchmove" : "mousemove", move, false); document.removeEventListener(touch ? "touchend" : "mouseup", up, false); document.removeEventListener("touchcancel", up, false); if (h.up) h.up(now, from, ev.type === "touchcancel"); }
      document.addEventListener(touch ? "touchmove" : "mousemove", move, false); document.addEventListener(touch ? "touchend" : "mouseup", up, false); document.addEventListener("touchcancel", up, false);
    }
    el.addEventListener("touchstart", start, false); el.addEventListener("mousedown", start, false);
  };
  S.tap = function (el, fn, instant) {
    var on = false;
    S.track(el, {
      down: function () { on = true; el.className += " down"; if (instant) fn(); },
      move: function (p, from) { if (on && Math.abs(p.x - from.x) + Math.abs(p.y - from.y) > 12) { on = false; el.className = el.className.replace(/ down/g, ""); } },
      up: function (p, from, cancelled) { el.className = el.className.replace(/ down/g, ""); if (on && !cancelled && !instant) fn(); on = false; }
    });
    return el;
  };
  S.button = function (parent, cls, text, fn) { return S.tap(S.el("div", cls, text, parent), fn); };

  /// 画面1枚。title と、左右のボタン { text, go, back } を渡す
  S.pane = function (cls, title, left, right) {
    var app = $("app"); app.innerHTML = "";
    var p = S.el("div", "pane " + (cls || ""), null, app), nav = null;
    if (title !== null) {
      nav = S.el("div", "nav", null, p); S.el("h1", "", title, nav);
      if (left) S.button(nav, "btn left" + (left.back ? " back" : "") + (left.cls || ""), left.text, left.go);
      if (right) S.button(nav, "btn right " + (right.cls || ""), right.text, right.go);
    }
    p.nav = nav; p.body = S.el("div", "body", null, p); if (title === null) p.body.style.top = 0;
    return p;
  };
  S.group = function (parent, rows, head, foot) {
    if (head) S.el("div", "head", head, parent);
    var g = S.el("div", "group", null, parent);
    rows.forEach(function (r) {
      var row = S.el("div", "row" + (r.more ? " more" : "") + (r.check ? " check" : ""), r.text, g);
      if (r.value !== undefined) S.el("span", "", r.value, row);
      if (r.toggle) { var t = S.el("div", "toggle" + (S.load(r.toggle, r.first) ? " on" : ""), null, row), i = S.el("i", "", null, t); S.el("em", "", "オン", i); S.el("u", "", "", i); S.el("s", "", "オフ", i); S.tap(t, function () { var v = !S.load(r.toggle, r.first); S.save(r.toggle, v); t.className = "toggle" + (v ? " on" : ""); if (r.go) r.go(v); }); }
      else if (r.go) S.tap(row, r.go);
    });
    if (foot) S.el("div", "foot", foot, parent);
    return g;
  };
  S.alert = function (title, message, buttons, input) {
    var a = $("alert"), field; a.innerHTML = ""; a.className = "on";
    var b = S.el("div", "box", null, a); S.el("h2", "", title, b); if (message) S.el("p", "", message, b);
    if (input !== undefined) { field = S.el("input", "", null, b); field.value = input; field.type = "text"; setTimeout(function () { field.focus(); }, 350); }
    (buttons || [{ text: "OK" }]).forEach(function (x) { S.button(b, "ok", x.text, function () { a.className = ""; if (field) field.blur(); if (x.go) x.go(field && field.value); }); });
  };

  // ---- ステータスバー
  var weekday = ["日曜日", "月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日"];
  S.two = function (n) { return (n < 10 ? "0" : "") + n; };
  function look() { return locked ? "" : current && S.apps[current].bar || (current ? "light" : "solid"); }
  S.status = function () {
    var d = new Date(), time = d.getHours() + ":" + S.two(d.getMinutes()), dark = look() === "light", c = $("carrier"), b = $("battery"), plane = S.load("plane", false);
    $("status").className = look(); c.innerHTML = ""; b.innerHTML = "";
    if (plane) c.appendChild(Art.plane(dark)); else c.appendChild(document.createTextNode("iPhone"));
    if (!plane) c.appendChild(Art.wifi(dark));
    if (S.load("percent", false)) b.appendChild(document.createTextNode(Math.round(power.level * 100) + "%"));
    b.appendChild(Art.battery(power.level, power.charging, dark));
    $("clock").textContent = locked ? "" : time; $("lock-time").textContent = time;
    $("lock-date").textContent = d.getMonth() + 1 + "月" + d.getDate() + "日 " + weekday[d.getDay()];
  };
  S.power = function (level, charging) { power = { level: level, charging: charging }; S.status(); };

  // ---- ホーム画面
  function place(el, slot) { el.style.left = 4 + (slot % 4) * 78.5 + "px"; el.style.top = 12 + Math.floor(slot / 4) * 86 + "px"; }
  function icon(id, slot, parent, dock) {
    var app = S.apps[id], e = S.el("div", "icon", null, parent); e.appendChild(icons[id] = icons[id] || Art.icon(app.icon)); S.el("b", "", app.name, e); e.slot = slot; e.app = id;
    if (dock) { e.style.left = 4 + slot * 78.5 + "px"; e.style.top = "8px"; } else place(e, slot);
    var timer = 0, moved = false, base;
    S.track(e, {
      down: function (p) { moved = false; if (!editing) e.className = "icon down"; clearTimeout(timer); base = { x: e.offsetLeft, y: e.offsetTop }; timer = setTimeout(function () { if (!moved && !editing) { edit(true); e.className = "icon"; } if (!dock && !moved) e.className = "icon held"; }, editing ? 60 : 800); },
      move: function (p, from) {
        if (Math.abs(p.x - from.x) + Math.abs(p.y - from.y) > 10) { moved = true; if (e.className !== "icon held") { clearTimeout(timer); e.className = "icon"; } }
        if (e.className === "icon held") {
          e.style.left = base.x + p.x - from.x + "px"; e.style.top = base.y + p.y - from.y + "px";
          var col = Math.max(0, Math.min(3, Math.round((e.offsetLeft - 4) / 78.5))), row = Math.max(0, Math.min(3, Math.round((e.offsetTop - 12) / 86))), list = order[page - 1], to = Math.min(list.length - 1, row * 4 + col), at = list.indexOf(id);
          if (to !== at) { list.splice(at, 1); list.splice(to, 0, id); Array.prototype.forEach.call(parent.children, function (o) { o.slot = list.indexOf(o.app); if (o !== e) place(o, o.slot); }); }
        }
      },
      up: function (p, from, cancelled) { clearTimeout(timer); var held = e.className === "icon held"; e.className = "icon"; if (held) { place(e, e.slot); S.save("order", order); return; } if (!moved && !editing && !cancelled) S.open(id); }
    });
    return e;
  }
  function edit(on) { editing = on; $("home").className = on ? "moving" : ""; }
  function build() {
    var box = $("pages"); box.innerHTML = ""; $("dock").innerHTML = ""; pages = order.length + 1; box.style.width = pages * 320 + "px";
    var s = S.el("div", "page", null, box); s.id = "search"; var input = S.el("input", "", null, s), found; input.type = "search"; input.placeholder = "iPhoneを検索"; s.appendChild(Art.loupe("#8a9099")); found = S.el("div", "", null, s); found.id = "found";
    input.addEventListener("input", function () { search(input.value, found); }, false);
    order.forEach(function (list, i) { var p = S.el("div", "page", null, box); p.style.left = (i + 1) * 320 + "px"; list.forEach(function (id, slot) { icon(id, slot, p); }); });
    S.dock.forEach(function (id, i) { icon(id, i, $("dock"), true); });
    go(page, true);
  }
  function search(q, found) {
    found.innerHTML = ""; q = q.trim().toLowerCase(); if (!q) return;
    function row(id, text, note, fn) { var r = S.el("div", "", text, found); r.appendChild(Art.icon(S.apps[id].icon)); if (note) S.el("small", "", note, r); S.tap(r, fn); }
    Object.keys(S.apps).forEach(function (id) { if ((S.apps[id].name + " " + id).toLowerCase().indexOf(q) >= 0) row(id, S.apps[id].name, "", function () { S.open(id); }); });
    S.load("memos", []).forEach(function (m, i) { if (m.text.toLowerCase().indexOf(q) >= 0) row("memo", m.text.split("\n")[0].slice(0, 14) || "新規メモ", "メモ", function () { S.open("memo", i); }); });
    if (!found.children.length) S.el("div", "", "見つかりません", found).style.paddingLeft = "12px";
  }
  function shift(x, slide) { var b = $("pages"); b.className = slide ? "slide" : ""; b.style.webkitTransform = b.style.transform = "translate3d(" + x + "px,0,0)"; }
  function go(n, quiet) {
    page = Math.max(0, Math.min(pages - 1, n)); shift(-page * 320, !quiet);
    var d = $("dots"), i; d.innerHTML = ""; var l = Art.loupe("#fff"); l.className = page ? "" : "on"; d.appendChild(l); for (i = 1; i < pages; i++) S.el("i", page === i ? "on" : "", null, d);
    if (page) { var f = document.querySelector("#search input"); if (f) f.blur(); }
  }
  function swipe() {
    var t0 = 0, sideways = false;
    S.track($("pages"), {
      down: function () { t0 = Date.now(); sideways = false; },
      move: function (p, from, e) { if (document.querySelector(".held")) return; var dx = p.x - from.x; if (Math.abs(dx) > 8) sideways = true; if (sideways) { if (e.cancelable) e.preventDefault(); if (page === 0 && dx > 0 || page === pages - 1 && dx < 0) dx /= 3; shift(dx - page * 320); } },
      up: function (p, from) { if (!sideways) return; var dx = p.x - from.x, quick = Date.now() - t0 < 300 && Math.abs(dx) > 30; go(page + (dx < -110 || quick && dx < 0 ? 1 : dx > 110 || quick && dx > 0 ? -1 : 0)); }
    });
    S.tap($("dots"), function () { go(page + 1 < pages ? page + 1 : 1); });
  }

  // ---- アプリの開閉
  S.open = function (id, argument) {
    var app = S.apps[id], box = $("app"); if (editing) return;
    if (app.other) {   // iPhoneに入っている本物のアプリを開く
      if (!S.call("open/" + app.other)) S.alert(app.name, "iPhone 4sのアプリ版では、\nここから本物のアプリが開きます。");
      return;
    }
    current = id; box.innerHTML = ""; app.open(argument); box.style.visibility = "visible"; box.offsetWidth; box.className = "open"; $("home").className = "away"; S.status();
  };
  S.onLeave = function (fn) { leave = fn; };
  S.home = function () {
    $("alert").className = ""; if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (locked) return;
    if (editing) return edit(false);
    if (!current) return go(page === 1 ? 0 : 1);   // 当時と同じく、ホームでもう一度押すと検索へ
    if (leave) leave(); leave = null; current = null; $("app").className = ""; $("home").className = ""; S.status();
    setTimeout(function () { if (!current) { $("app").innerHTML = ""; $("app").style.visibility = "hidden"; } }, 380);
  };

  // ---- ロック
  S.wallpaper = function () { $("lock").style.backgroundImage = "url(" + Art.wall(S.load("wall", 0), 640).toDataURL("image/jpeg", .9) + ")"; };
  S.lock = function () { $("alert").className = ""; locked = true; knob(0); $("lock").className = ""; S.status(); };
  function knob(x, slide) { var k = $("knob"); k.style.transition = slide ? "left .2s" : ""; k.style.left = 3 + x + "px"; $("slide-text").style.opacity = Math.max(0, 1 - x / 70); }
  function unlock() { S.sound("unlock"); locked = false; $("lock").className = "gone"; S.status(); setTimeout(function () { if (!locked) $("lock").className = "off"; }, 360); }

  S.start = function () {
    if (native) document.documentElement.className = "native";
    order = S.load("order", null);
    // 並べ替えた後でアプリが増減しても、全部のアイコンが1回ずつ出るようにする
    var all = [].concat.apply([], S.layout), kept = order && [].concat.apply([], order); if (!kept || kept.slice().sort().join() !== all.slice().sort().join()) order = S.layout;
    build(); swipe(); S.wallpaper(); S.status(); setInterval(S.status, 5000);
    S.track($("knob"), { move: function (p, from, e) { if (e.cancelable) e.preventDefault(); knob(Math.max(0, Math.min(206, p.x - from.x))); }, up: function (p, from) { if (p.x - from.x > 190) unlock(); else knob(0, true); } });
    S.tap($("home-button"), S.home);
    var before = 0; S.tap($("status"), function () { var n = Date.now(); if (n - before < 450) S.home(); before = n; });   // 本体のホームボタンが使えないときの代わり
    document.addEventListener("touchmove", function (e) { var n = e.target; while (n && n.nodeType === 1) { var o = getComputedStyle(n).overflowY; if ((o === "auto" || o === "scroll" || n.tagName === "TEXTAREA") && n.scrollHeight > n.clientHeight) return; n = n.parentNode; } if (e.cancelable) e.preventDefault(); }, false);
    setTimeout(function () { $("boot").className = "gone"; setTimeout(function () { $("boot").style.display = "none"; }, 520); }, 1300);
    S.call("ready");
  };
  S.state = function () { return { app: current, page: page, locked: locked, editing: editing }; };
  return S;
})();
