// 内蔵アプリ。other があるものは、iPhoneに入っている本物のアプリを開くだけの入口。
(function () {
  "use strict";
  var el = OS.el, two = OS.two;
  function link(id, name, icon, bundle) { OS.apps[id] = { name: name, icon: icon, other: bundle }; }

  // ---------------------------------------------------------------- 電卓（掛け算と割り算を先に計算する）
  OS.apps.calculator = { name: "計算機", icon: "calculator", bar: "solid", open: function () {
    var p = OS.pane("calc", null), lcd = el("div", "lcd", "0", p.body), stack = [], text = "0", fresh = true, memory = 0, last = null, ops = {};
    function show(s) { lcd.textContent = s; lcd.style.fontSize = s.length > 11 ? "34px" : s.length > 9 ? "42px" : ""; }
    function pretty(n) { if (!isFinite(n)) return "エラー"; if (n !== 0 && (Math.abs(n) >= 1e9 || Math.abs(n) < 1e-8)) return n.toExponential(4).replace("e+", "e"); var s = String(+n.toPrecision(9)).split("."); s[0] = s[0].replace(/\B(?=(\d{3})+$)/g, ","); return s.join("."); }
    function typed() { var s = text.split("."); s[0] = s[0].replace(/\B(?=(\d{3})+$)/g, ","); show(s.join(".")); }
    function value() { return parseFloat(text); }
    function apply(a, op, b) { return op === "+" ? a + b : op === "−" ? a - b : op === "×" ? a * b : a / b; }
    function reduce(high) { while (stack.length >= 3 && (!high || /[×÷]/.test(stack[stack.length - 2]))) { var b = stack.pop(), op = stack.pop(), a = stack.pop(); stack.push(apply(a, op, b)); } }
    function mark(op) { Object.keys(ops).forEach(function (k) { ops[k].className = ops[k].className.replace(" on", "") + (k === op ? " on" : ""); }); }
    function set(n) { text = String(n); fresh = true; show(pretty(n)); }
    function press(k) {
      OS.sound("tick");
      if (/^[0-9]$/.test(k)) { if (fresh) { text = "0"; fresh = false; } if (text.replace(/[^0-9]/g, "").length < 9) text = text === "0" ? k : text === "-0" ? "-" + k : text + k; mark(); return typed(); }
      if (k === ".") { if (fresh) { text = "0"; fresh = false; } if (text.indexOf(".") < 0) text += "."; mark(); return typed(); }
      if (k === "C") { if (fresh || text === "0") { stack = []; last = null; mark(); } text = "0"; fresh = false; return show("0"); }
      if (k === "±") { if (fresh) return set(-value()); text = text.charAt(0) === "-" ? text.slice(1) : "-" + text; return typed(); }
      if (k === "mc") memory = 0; else if (k === "mr") set(memory); else if (k === "m+") { memory += value(); fresh = true; } else if (k === "m−") { memory -= value(); fresh = true; }
      else if (k === "=") {
        if (stack.length) { last = [stack[stack.length - 1], value()]; stack.push(value()); reduce(true); reduce(); set(stack[0]); stack = []; } else if (last) set(apply(value(), last[0], last[1]));
        mark();
      } else {
        if (fresh && stack.length && /[+−×÷]/.test(stack[stack.length - 1]) && ops[stack[stack.length - 1]].className.indexOf(" on") >= 0) stack.pop(); else stack.push(value());
        reduce(true); if (/[+−]/.test(k)) reduce();
        var n = stack[stack.length - 1]; stack.push(k); set(n); mark(k);
      }
    }
    var keys = ["mc", "m+", "m−", "mr", "C", "±", "÷", "×", "7", "8", "9", "−", "4", "5", "6", "+", "1", "2", "3", "=", "0", "", "."], cls;
    keys.forEach(function (k, i) {
      if (!k) return; cls = i < 4 ? "memory" : /[÷×−+±C]/.test(k) ? "dark" : k === "=" ? "equal" : "";
      var b = OS.tap(el("div", "key " + cls, k, p.body), function () { press(k); }, true);
      b.style.left = 9 + (i % 4) * 78 + "px"; b.style.top = 98 + Math.floor(i / 4) * 60 + "px"; if (k === "0") b.style.width = "146px";
      if (/^[+−×÷]$/.test(k)) ops[k] = b;
    });
  } };

  // ---------------------------------------------------------------- メモ
  OS.apps.memo = { name: "メモ", icon: "memo", open: function (at) {
    var memos = OS.load("memos", []);
    function day(t) { var d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? d.getHours() + ":" + two(d.getMinutes()) : d.getMonth() + 1 + "月" + d.getDate() + "日"; }
    function list() {
      OS.onLeave(null); memos = memos.filter(function (m) { return m.text.trim(); }).sort(function (a, b) { return b.at - a.at; }); OS.save("memos", memos);
      var p = OS.pane("memo", "メモ (" + memos.length + ")", null, { text: "+", cls: "plus", go: function () { memos.unshift({ text: "", at: Date.now() }); edit(0); } }); p.body.className += " paper plain";
      memos.forEach(function (m, i) { var r = OS.button(p.body, "row", m.text.split("\n")[0].slice(0, 15), function () { edit(i); }); el("span", "", day(m.at), r); });
    }
    function edit(i) {
      var m = memos[i], p = OS.pane("memo", m.text.split("\n")[0].slice(0, 8) || "新規メモ", { text: "メモ", back: true, go: function () { keep(); list(); } }, { text: "削除", go: function () { OS.alert("メモを削除しますか？", "", [{ text: "キャンセル" }, { text: "削除", go: function () { memos.splice(i, 1); list(); } }]); } });
      p.body.className += " paper"; var t = el("textarea", "", null, p.body); t.value = m.text;
      function keep() { if (t.value !== m.text) { m.text = t.value; m.at = Date.now(); } OS.save("memos", memos.filter(function (x) { return x.text.trim(); })); }
      t.addEventListener("input", keep, false); OS.onLeave(keep); if (!m.text) setTimeout(function () { t.focus(); }, 400);
    }
    if (at !== undefined && memos[at]) edit(at); else list();
  } };

  // ---------------------------------------------------------------- 時計
  // 夏時間: 米国は3月第2日曜〜11月第1日曜、欧州は3月最終日曜〜10月最終日曜
  function sunday(y, m, n) { var d = new Date(Date.UTC(y, m, 1)), first = (7 - d.getUTCDay()) % 7 + 1; if (n > 0) return Date.UTC(y, m, first + (n - 1) * 7); var end = new Date(Date.UTC(y, m + 1, 0)); return Date.UTC(y, m, end.getUTCDate() - end.getUTCDay()); }
  OS.offset = function (city, t) { var y = new Date(t).getUTCFullYear(), h = city[1]; if (city[2] === "us" && t >= sunday(y, 2, 2) + (2 - h) * 36e5 && t < sunday(y, 10, 1) + (1 - h) * 36e5) h++; if (city[2] === "eu" && t >= sunday(y, 2, -1) + 36e5 && t < sunday(y, 9, -1) + 36e5) h++; return h; };
  var CITIES = [["東京", 9], ["クパチーノ", -8, "us"], ["ニューヨーク", -5, "us"], ["ロンドン", 0, "eu"], ["パリ", 1, "eu"]], clock = { tab: 0, run: 0, total: 0, laps: [], end: 0, minutes: 3, seconds: 0 }, alarm = 0;
  setInterval(function () { if (clock.end && Date.now() >= clock.end) { clock.end = 0; var n = 0; clearInterval(alarm); alarm = setInterval(function () { OS.beep(n % 2 ? 1040 : 880, .25, .25); if (++n > 24) clearInterval(alarm); }, 300); OS.alert("タイマー", "時間になりました", [{ text: "OK", go: function () { clearInterval(alarm); } }]); if (OS.state().app === "clock") OS.apps.clock.open(); } }, 250);
  OS.apps.clock = { name: "時計", icon: "clock", open: function () {
    var tick = 0; function every(fn, ms) { clearInterval(tick); fn(); tick = setInterval(fn, ms); }
    function stop(ms, tenth) { var s = Math.floor(ms / 1000), h = Math.floor(s / 3600); return (h ? h + ":" : "") + two(Math.floor(s / 60) % 60) + ":" + two(s % 60) + (tenth ? "." + Math.floor(ms / 100) % 10 : ""); }
    function draw() {
      var p = OS.pane("", ["世界時計", "ストップウォッチ", "タイマー"][clock.tab]); p.body.style.bottom = "49px"; if (clock.tab) p.body.className += " stripe watch";
      var bar = el("div", "tabs", null, p); ["世界時計", "ストップウォッチ", "タイマー"].forEach(function (name, i) { var t = OS.button(bar, i === clock.tab ? "on" : "", "", function () { clock.tab = i; draw(); }), c = Art.canvas(30, 28, 2), g = c.g, k = i === clock.tab ? "#8fc6ff" : "#8a8a8a"; t.style.left = 3 + i * 105 + "px"; t.style.width = "104px"; Art.circle(g, 15, 15, 10); g.strokeStyle = k; g.lineWidth = 2.6; g.stroke(); if (i === 0) { g.beginPath(); g.moveTo(5, 15); g.lineTo(25, 15); g.moveTo(15, 5); g.quadraticCurveTo(7, 15, 15, 25); g.quadraticCurveTo(23, 15, 15, 5); g.lineWidth = 1.5; g.stroke(); } else { Art.line(g, [15, 15, i === 1 ? 15 : 10, i === 1 ? 8 : 9], k, 2.4); Art.line(g, [12, 2, 18, 2], k, 2.4); } t.appendChild(c.el); t.appendChild(document.createTextNode(name)); });
      if (clock.tab === 0) every(function () {
        p.body.innerHTML = ""; var t = Date.now(), home = -new Date(t).getTimezoneOffset() / 60;
        CITIES.forEach(function (c) { var o = OS.offset(c, t), d = new Date(t + o * 36e5), h = d.getUTCHours(), w = el("div", "world", null, p.body), here = new Date(t + home * 36e5).getUTCDate(), diff = d.getUTCDate() - here; w.appendChild(Art.dial(h, d.getUTCMinutes(), h < 6 || h >= 18)); el("b", "", c[0], w); el("small", "", (diff === 0 ? "今日" : diff === 1 || diff < -1 ? "明日" : "昨日") + (o === home ? "" : "、" + Math.abs(o - home) + "時間" + (o > home ? "進み" : "遅れ")), w); el("span", "", h + ":" + two(d.getUTCMinutes()), w); });
      }, 10000);
      if (clock.tab === 1) {
        var time = el("div", "time", "", p.body), a = el("div", "half", null, p.body), b = el("div", "half", null, p.body), laps = el("div", "laps", null, p.body); a.style.marginLeft = b.style.marginLeft = "10px";
        var total = function () { return clock.total + (clock.run ? Date.now() - clock.run : 0); };
        OS.button(a, "big " + (clock.run ? "red" : "green"), clock.run ? "停止" : "開始", function () { if (clock.run) { clock.total = total(); clock.run = 0; } else clock.run = Date.now(); draw(); }).style.margin = "0 0 12px";
        OS.button(b, "big", clock.run ? "ラップ" : "リセット", function () { if (clock.run) clock.laps.unshift(total()); else { clock.total = 0; clock.laps = []; } draw(); }).style.margin = "0 0 12px";
        clock.laps.forEach(function (l, i) { var r = el("div", "", stop(l - (clock.laps[i + 1] || 0), true), laps); el("b", "", "ラップ" + (clock.laps.length - i), r); });
        every(function () { time.textContent = stop(total(), true); }, 100);
      }
      if (clock.tab === 2) {
        if (clock.end) { var left = el("div", "time", "", p.body); every(function () { left.textContent = stop(Math.max(0, clock.end - Date.now() + 999)); }, 200); }
        else { clearInterval(tick); var w = el("div", "wheel", null, p.body); [["minutes", "分", 120], ["seconds", "秒", 60]].forEach(function (k) { var s = el("select", "", null, w), i; for (i = 0; i < k[2]; i++) { var o = el("option", "", i + k[1], s); o.value = i; } s.value = clock[k[0]]; s.addEventListener("change", function () { clock[k[0]] = +s.value; }, false); }); }
        OS.button(p.body, "big " + (clock.end ? "red" : "green"), clock.end ? "キャンセル" : "開始", function () { OS.beep(1, .01, .001); clock.end = clock.end ? 0 : Date.now() + Math.max(1, clock.minutes * 60 + clock.seconds) * 1000; draw(); });
      }
      OS.onLeave(function () { clearInterval(tick); });
    }
    draw();
  } };

  // ---------------------------------------------------------------- 天気（気象庁の予報）
  var AREAS = [["札幌", "016000"], ["仙台", "040000"], ["東京", "130000"], ["名古屋", "230000"], ["大阪", "270000"], ["広島", "340000"], ["福岡", "400000"], ["那覇", "471000"]];
  OS.forecast = function (d) {
    var short = d[0].timeSeries, week = d[1].timeSeries, days = {}, list;
    function day(t) { var k = t.slice(0, 10); return days[k] = days[k] || { date: k }; }
    week[0].timeDefines.forEach(function (t, i) { var x = day(t); x.code = week[0].areas[0].weatherCodes[i]; x.low = week[1].areas[0].tempsMin[i]; x.high = week[1].areas[0].tempsMax[i]; });
    short[0].timeDefines.forEach(function (t, i) { day(t).code = short[0].areas[0].weatherCodes[i]; });
    if (short[2]) short[2].timeDefines.forEach(function (t, i) { var x = day(t), v = short[2].areas[0].temps[i]; if (t.slice(11, 13) === "00") x.low = v; else x.high = v; });
    list = Object.keys(days).sort().map(function (k) { return days[k]; });
    return { text: short[0].areas[0].weathers[0].replace(/\s+/g, " "), place: short[0].areas[0].area.name, days: list };
  };
  OS.apps.weather = { name: "天気", icon: "weather", bar: "solid", open: function () {
    var p = OS.pane("sky", null); p.body.className += " sky";
    OS.areas = AREAS;
    function show(i) {
      OS.save("area", i); p.body.innerHTML = ""; var h = new Date().getHours(), c = el("div", "card" + (h < 6 || h >= 18 ? " night" : ""), null, p.body), now, days; el("h2", "", AREAS[i][0], c); now = el("div", "now", "読み込み中…", c); days = el("div", "days", null, c); el("div", "credit", "出典: 気象庁ホームページ", c);
      OS.button(p.body, "info", "◀  地域を選ぶ  ▶", function () { choose(); });
      OS.track(c, { up: function (a, b) { var dx = a.x - b.x; if (Math.abs(dx) > 60) show((i + (dx < 0 ? 1 : AREAS.length - 1)) % AREAS.length); } });
      var x = new XMLHttpRequest(); x.open("GET", "https://www.jma.go.jp/bosai/forecast/data/forecast/" + AREAS[i][1] + ".json"); x.timeout = 15000;
      x.onload = function () {
        var f; try { f = OS.forecast(JSON.parse(x.responseText)); } catch (e) { now.textContent = "予報を読めませんでした"; return; }
        now.textContent = f.place + "\n" + f.text; now.style.whiteSpace = "pre-line"; var t = f.days[0], k = f.days[0].high || (f.days[1] || {}).high; if (k) { var big = el("div", "temp", k + "°", c); el("small", "", t.high ? "今日の最高" : "明日の最高", big); }
        f.days.slice(0, 7).forEach(function (d) { var r = el("div", "day", ["日", "月", "火", "水", "木", "金", "土"][new Date(d.date + "T00:00:00+09:00").getDay()] + "曜日", days); if (d.code) r.appendChild(Art.sky(d.code)); el("span", "", d.high ? d.high + "°" : "--", r); el("em", "", d.low ? d.low + "°" : "--", r); });
      };
      x.onerror = x.ontimeout = function () { now.textContent = "インターネットにつながりません"; }; x.send();
    }
    function choose() { var q = OS.pane("", "地域", { text: "天気", back: true, go: function () { OS.apps.weather.open(); } }); q.body.className += " stripe"; OS.group(q.body, AREAS.map(function (a, i) { return { text: a[0], check: i === OS.load("area", 2), go: function () { OS.save("area", i); OS.apps.weather.open(); } }; })); }
    show(OS.load("area", 2));
  } };

  // ---------------------------------------------------------------- カレンダー
  OS.apps.calendar = { name: "カレンダー", icon: "calendar", open: function () {
    var now = new Date(), y = now.getFullYear(), m = now.getMonth(), pick = key(now);
    function key(d) { return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()); }
    function draw() {
      var events = OS.load("events", {}), p = OS.pane("", "カレンダー", { text: "今日", go: function () { y = now.getFullYear(); m = now.getMonth(); pick = key(now); draw(); } }, { text: "+", cls: "plus", go: add });
      var box = el("div", "month", null, p.body), title = el("div", "title", y + "年" + (m + 1) + "月", box), first = new Date(y, m, 1).getDay(), total = new Date(y, m + 1, 0).getDate(), rows = Math.ceil((first + total) / 7), i;
      [["◀", -1, "left"], ["▶", 1, "right"]].forEach(function (b) { var e = el("i", "", b[0], title); e.style[b[2]] = 0; OS.tap(e, function () { m += b[1]; if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } draw(); }); });
      var w = el("div", "week", null, box); ["日", "月", "火", "水", "木", "金", "土"].forEach(function (d) { el("b", "", d, w); });
      for (i = 0; i < rows * 7; i++) (function (d) { var k = key(d), c = el("div", "cell" + (d.getMonth() !== m ? " other" : "") + (k === key(now) ? " today" : "") + (k === pick ? " pick" : "") + (events[k] && events[k].length ? " has" : ""), String(d.getDate()), box); OS.tap(c, function () { pick = k; y = d.getFullYear(); m = d.getMonth(); draw(); }); })(new Date(y, m, i - first + 1));
      var list = el("div", "events plain", null, p.body); list.style.top = 44 + rows * 44 + "px";
      (events[pick] || []).forEach(function (t, n) { OS.button(list, "row", t, function () { OS.alert(t, "この予定を削除しますか？", [{ text: "キャンセル" }, { text: "削除", go: function () { events[pick].splice(n, 1); OS.save("events", events); draw(); } }]); }); });
      if (!(events[pick] || []).length) el("div", "row", "予定なし", list).style.color = "#999";
      function add() { var s = pick.split("-"); OS.alert("予定を追加", +s[1] + "月" + +s[2] + "日", [{ text: "キャンセル" }, { text: "追加", go: function (t) { if (t.trim()) { (events[pick] = events[pick] || []).push(t.trim().slice(0, 40)); OS.save("events", events); } draw(); } }], ""); }
    }
    draw();
  } };

  // ---------------------------------------------------------------- リマインダー（OS 6から）
  OS.apps.reminders = { name: "リマインダー", icon: "reminders", open: function () {
    function draw() {
      var list = OS.load("todo", []), p = OS.pane("remind", "リマインダー", list.some(function (x) { return x.done; }) ? { text: "整理", go: function () { OS.save("todo", list.filter(function (x) { return !x.done; })); draw(); } } : null, { text: "+", cls: "plus", go: function () { OS.alert("新規リマインダー", "", [{ text: "キャンセル" }, { text: "追加", go: function (t) { if (t.trim()) { list.push({ text: t.trim().slice(0, 40), done: false }); OS.save("todo", list); draw(); } } }], ""); } });
      if (!list.length) el("div", "empty", "＋を押すと、やることを追加できます。終わったら四角を押して印を付けます。", p.body);
      list.forEach(function (x) { var r = OS.button(p.body, "row" + (x.done ? " done" : ""), x.text, function () { x.done = !x.done; OS.save("todo", list); OS.sound("tick"); draw(); }); el("div", "box-mark", x.done ? "✓" : "", r); });
    }
    draw();
  } };

  // ---------------------------------------------------------------- 通知センターの中身（OS 6）
  function today() { var n = new Date(); return n.getFullYear() + "-" + two(n.getMonth() + 1) + "-" + two(n.getDate()); }
  OS.notices = function (box, open) {
    box.innerHTML = "";
    function head(id) { var h = el("div", "notice-head", null, box); h.appendChild(OS.icon(id)); h.appendChild(document.createTextNode(OS.title(id))); }
    var i = OS.load("area", 2), w = OS.button(box, "notice sky-row", "", function () { open("weather"); }), b = el("b", "", AREAS[i][0], w), s = el("small", "", "読み込み中…", w), x = new XMLHttpRequest(); b.title = "";
    x.open("GET", "https://www.jma.go.jp/bosai/forecast/data/forecast/" + AREAS[i][1] + ".json"); x.timeout = 12000; x.onerror = x.ontimeout = function () { s.textContent = "インターネットにつながりません"; };
    x.onload = function () { try { var f = OS.forecast(JSON.parse(x.responseText)), d = f.days[0], hot = d.high || (f.days[1] || {}).high; s.textContent = f.text.slice(0, 15); w.appendChild(Art.sky(d.code)); if (hot) el("span", "", hot + "°", w); } catch (e) { s.textContent = "予報を読めませんでした"; } }; x.send();
    var events = OS.load("events", {})[today()] || [], todo = OS.load("todo", []).filter(function (t) { return !t.done; });
    if (events.length) { head("calendar"); events.forEach(function (t) { var r = OS.button(box, "notice", t, function () { open("calendar"); }); el("small", "", "今日", r); }); }
    if (todo.length) { head("reminders"); todo.slice(0, 6).forEach(function (t) { OS.button(box, "notice", t.text, function () { open("reminders"); }); }); }
    if (!events.length && !todo.length) el("div", "notice", "新しい通知はありません", box).style.textAlign = "center";
  };
  OS.badges.reminders = function () { return OS.load("todo", []).filter(function (t) { return !t.done; }).length; };
  OS.badges.settings = function () { return OS.version === 3 ? 1 : 0; };   // OS 6への更新があることを知らせる

  // ---------------------------------------------------------------- 写真（壁紙）
  function walls(back) { var p = OS.pane("", "壁紙", back); el("div", "grid", null, p.body); Art.walls.forEach(function (n, i) { var c = Art.wall(i, 150, 150); p.body.firstChild.appendChild(c); OS.tap(c, function () { photo(i, back); }); }); }
  function photo(i, back) { var p = OS.pane("photo", Art.walls[i], { text: "壁紙", back: true, go: function () { walls(back); } }, { text: "設定", go: function () { OS.save("wall", i); OS.wallpaper(); OS.alert("壁紙", OS.version === 6 ? "ロック画面とホーム画面の\n壁紙にしました" : "ロック画面の壁紙にしました"); } }); p.style.top = 0; p.style.height = "480px"; p.nav.style.top = "20px"; p.insertBefore(Art.wall(i, 640), p.firstChild); p.body.style.display = "none"; }
  OS.apps.photos = { name: "写真", icon: "photos", open: function () { walls(null); } };

  // ---------------------------------------------------------------- 設定
  OS.apps.settings = { name: "設定", icon: "settings", open: function () {
    var back = { text: "設定", back: true, go: top };
    function top() {
      var p = OS.pane("", "設定"); p.body.className += " stripe";
      OS.group(p.body, [{ text: "機内モード", toggle: "plane", first: false, go: OS.status }, { text: "Wi-Fi", value: OS.load("plane", false) ? "オフ" : "接続中" }], null, "機内モードは表示だけで、通信は切れません。");
      OS.group(p.body, [{ text: "サウンド", toggle: "sound", first: true }, { text: "壁紙", more: true, value: Art.walls[OS.wall()], go: function () { walls(back); } }, { text: "バッテリー残量(%)", toggle: "percent", first: false, go: OS.status }]);
      OS.group(p.body, [{ text: "一般", more: true, value: OS.version === 3 ? "更新あり" : undefined, go: general }]);
      if (OS.native) OS.group(p.body, [{ text: "Retro OSを終了", go: function () { OS.alert("終了しますか？", "iOS 9のホーム画面に戻ります。", [{ text: "キャンセル" }, { text: "終了", go: function () { OS.call("quit"); } }]); } }], null, "ホームボタンを素早く2回押しても、iOS 9に戻れます。");
    }
    function general() {
      var p = OS.pane("", "一般", back); p.body.className += " stripe";
      OS.group(p.body, [{ text: "バージョン", value: OS.version === 6 ? "6.0" : "3.1" }, { text: "アプリ版", value: "0.2.0" }, { text: "内蔵アプリ", value: OS.shown().filter(function (k) { return !OS.apps[k].other; }).length }, { text: "メモ", value: OS.load("memos", []).length + "件" }], "情報", "昔のiPhoneを懐かしむために作った非公式の作品です。Appleとは関係ありません。");
      OS.group(p.body, [{ text: "ソフトウェア・アップデート", more: true, value: OS.version === 3 ? "1" : undefined, go: update }]);
      OS.group(p.body, [{ text: "ホーム画面の配置をリセット", go: function () { OS.save(OS.version === 6 ? "order6" : "order", null); location.reload(); } }]);
      OS.group(p.body, [{ text: "すべての内容を消去", go: function () { OS.alert("すべて消去しますか？", "メモ、予定、設定が消えます。元には戻せません。", [{ text: "キャンセル" }, { text: "消去", go: function () { Object.keys(localStorage).forEach(function (k) { if (k.indexOf("retro3-") === 0) localStorage.removeItem(k); }); location.reload(); } }]); } }]);
    }
    function update() {
      var up = OS.version === 3, to = up ? 6 : 3, p = OS.pane("", "アップデート", { text: "一般", back: true, go: general }); p.body.className += " stripe";
      if (!up) OS.group(p.body, [{ text: "お使いのRetro OSは最新です" }]);
      var g = el("div", "group", null, p.body), box = el("div", "update", null, g); box.appendChild(Art.mark(to)); el("b", "", "Retro OS " + to, box);
      el("p", "", up ? "壁紙つきのホーム画面、フォルダ、上から引き出す通知センター、アプリの切り替え、リマインダーが加わります。メモや予定はそのまま残ります。" : "2009年ごろの見た目に戻します。メモや予定は残ります。リマインダーは、OS 6に戻るとまた使えます。", box);
      OS.button(p.body, "big " + (up ? "green" : ""), up ? "今すぐインストール" : "Retro OS 3に戻す", function () { OS.alert(up ? "アップデートしますか？" : "OS 3に戻しますか？", up ? "Retro OS 6をインストールします。\nいつでもOS 3に戻せます。" : "いつでもまたOS 6にできます。", [{ text: "キャンセル" }, { text: up ? "インストール" : "戻す", go: function () { OS.upgrade(to); } }]); });
    }
    top();
  } };

  // ---------------------------------------------------------------- Safari（ページの表示はiPhoneアプリ側が受け持つ）
  OS.apps.safari = { name: "Safari", icon: "web", open: function () {
    var p = OS.pane("web", OS.load("page-title", "名称未設定")), field = el("input", "", null, p.nav), hole = el("div", "hole", OS.native ? "" : "ページの表示は、iPhone 4sのアプリ版で使えます。", p), bar = el("div", "bar", null, p); field.type = "url"; field.placeholder = "アドレスか検索する言葉"; field.value = OS.load("page", "");
    function visit() { var t = field.value.trim(); if (!t) return; if (!/^https?:\/\//.test(t)) t = /^[^\s]+\.[^\s]+$/.test(t) ? "http://" + t : "https://www.google.com/search?q=" + encodeURIComponent(t); field.blur(); OS.call("web/go/" + encodeURIComponent(t)); }
    field.addEventListener("keydown", function (e) { if (e.keyCode === 13) visit(); }, false); field.addEventListener("focus", function () { setTimeout(function () { field.setSelectionRange(0, 999); }, 50); }, false);
    [["◀", "back"], ["▶", "forward"], ["↻", "reload"], ["⌂", "home"]].forEach(function (b) { OS.button(bar, "", b[0], function () { if (b[1] === "home") { field.value = "https://www.google.com/"; visit(); } else OS.call("web/" + b[1]); }); });
    OS.webPage = function (title, url) { p.nav.firstChild.textContent = title || "名称未設定"; if (document.activeElement !== field) field.value = url; OS.save("page", url); OS.save("page-title", title); };
    setTimeout(function () { if (OS.state().app === "safari") { OS.call("web/show"); visit(); } }, 420); OS.onLeave(function () { OS.call("web/hide"); });
  } };

  // ---------------------------------------------------------------- 本物のアプリへの入口
  link("phone", "電話", "phone", "com.apple.mobilephone"); link("mail", "メール", "mail", "com.apple.mobilemail"); link("ipod", "iPod", "ipod", "com.apple.Music"); link("sms", "メッセージ", "sms", "com.apple.MobileSMS");
  link("camera", "カメラ", "camera", "com.apple.camera"); link("youtube", "YouTube", "video", "com.google.ios.youtube"); link("maps", "マップ", "maps", "com.apple.Maps"); link("voice", "ボイスメモ", "voice", "com.apple.VoiceMemos"); link("itunes", "iTunes", "music", "com.apple.MobileStore"); link("appstore", "App Store", "store", "com.apple.AppStore"); link("compass", "コンパス", "compass", "com.apple.compass"); link("contacts", "連絡先", "contacts", "com.apple.MobileAddressBook");
  link("netphone", "NetPhone", "netphone", "com.yt13revive.netphone"); link("midnight", "真夜中", "midnight", "com.yt13revive.midnight"); link("record", "画面録画", "record", "com.yt13revive.screenrec"); link("discord", "Discord", "talk", "com.hammerandchisel.discord"); link("twitter", "Twitter", "bird", "com.atebits.Tweetie2");
  link("facetime", "FaceTime", "face", "com.apple.facetime"); link("movies", "ビデオ", "movies", "com.apple.videos"); link("games", "Game Center", "games", "com.apple.gamecenter"); link("pass", "Passbook", "pass", "com.apple.Passbook");
  OS.apps.ipod.name6 = "ミュージック"; OS.apps.ipod.icon6 = "music6";
  OS.folders = { "@tools": { name: "ユーティリティ", items: ["calculator", "compass", "voice", "contacts"] }, "@mine": { name: "自作アプリ", items: ["netphone", "midnight", "record", "discord", "twitter"] } };
  OS.layouts = {}; OS.layouts[6] = [["sms", "calendar", "photos", "camera", "weather", "clock", "maps", "movies", "memo", "reminders", "youtube", "games", "itunes", "appstore", "pass", "settings"], ["@tools", "@mine", "facetime"]];
  OS.layouts[3] = [["sms", "calendar", "photos", "camera", "youtube", "maps", "weather", "voice", "memo", "clock", "calculator", "settings", "itunes", "appstore", "compass", "contacts"], ["netphone", "midnight", "record", "discord", "twitter"]];
  OS.dock = ["phone", "mail", "safari", "ipod"];
})();
