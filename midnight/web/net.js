// 部屋への出入りと通信。探検者とオペレーターの両方の画面で使う。
// iOS 9でも動くよう、古い書き方(ES5)だけで書いている。
function Midnight(role, on) {
  var panel = document.getElementById("lobby"), ws = null, room = "", last = null, retry = null, wanted = false;
  var peer = typeof PeerSocket !== "undefined", digits = peer ? 6 : 4;   // サーバーなしの版では、相手のブラウザと直接つなぐ
  function el(tag, text, parent) {
    var e = document.createElement(tag);
    if (text) e.appendChild(document.createTextNode(text));
    if (parent) parent.appendChild(e);
    return e;
  }
  function button(text, parent, press) {
    var b = el("button", text, parent);
    b.type = "button";
    b.onclick = press;
    return b;
  }
  function open(html) { panel.innerHTML = ""; panel.style.display = html ? "" : "none"; }

  function entrance(problem) {
    open(true);
    el("h1", role === "duo" ? "真夜中オペレーター2" : "真夜中オペレーター", panel);
    el("p", role === "duo" ? "ふたりの探検者。地図も監視室もありません。頼れるのは、相棒の声だけです。" : role === "play" ? "あなたは探検者。暗い建物の中を歩きます。" : "あなたはオペレーター。監視室から探検者を助けます。", panel);
    if (problem) el("p", problem, panel).className = "problem";
    var input = el("input", "", panel);
    input.type = "tel"; input.maxLength = digits; input.placeholder = "部屋番号（" + digits + "桁）"; input.setAttribute("aria-label", "部屋番号");
    var hash = location.hash.replace(/\D/g, "").slice(0, digits);
    input.value = hash;
    button("この部屋に入る", panel, function () {
      var code = input.value.replace(/\D/g, "");
      if (code.length === digits) join(code); else entrance(digits + "桁の部屋番号を入れてください");
    });
    button("新しい部屋を作る", panel, function () { join(""); }).className = "second";
    if (/MidnightApp/.test(navigator.userAgent)) button("接続先を変える", panel, function () { location.href = "midnight://server"; }).className = "link";
  }

  function join(code) {
    wanted = true;
    open(true);
    el("p", "つないでいます", panel);
    ws = peer ? new PeerSocket() : new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
    ws.onopen = function () { send({ t: "join", role: role, room: code }); };
    ws.onmessage = function (event) { receive(JSON.parse(event.data)); };
    ws.onclose = function () {
      if (!wanted) return;
      if (on.pause) on.pause();
      if (!room) return entrance("サーバーにつながりませんでした");
      open(true);
      el("p", "接続が切れました。つなぎ直しています", panel);
      clearTimeout(retry);
      retry = setTimeout(function () { join(room); }, 2000);
    };
  }

  function lobby(m, result) {
    open(true);
    if (result) {
      el("h1", result.win ? (result.last ? "全夜クリア！" : "脱出成功") : "全滅…", panel);
      el("p", result.win ? result.night + "日目の夜を" + Math.floor(result.time / 60) + "分" + result.time % 60 + "秒で抜け出しました。" +
        (result.last ? "見事な連携でした。" : "次の夜は広く、幽霊も増えます。") : (role === "duo" ? "助けが間に合いませんでした。" : "3回捕まってしまいました。") + "声をかけ合って、もう一度。", panel);
    } else el("h1", m.night + "日目の夜", panel);
    var number = el("p", "部屋番号 ", panel);
    el("b", room, number);
    var name = role === "duo" ? "相棒" : role === "play" ? "オペレーター" : "探検者";
    if (!m.full) {
      el("p", name + "を待っています。相手にこの部屋番号を伝えてください。", panel);
    } else {
      button(result && !result.win ? "もう一度" : "始める", panel, function () { send({ t: "start" }); });
    }
    if (on.help) on.help(panel, el);
  }

  function receive(m) {
    if (m.t === "error") { wanted = false; room = ""; ws.close(); return entrance(m.m); }
    if (m.t === "joined") { room = m.room; try { history.replaceState(null, "", "#" + room); } catch (e) {} return; }
    if (m.t === "lobby") {
      if (m.playing && m.full) return;          // 続きの画面はこの後の map で始まる
      if (m.playing) {
        if (on.pause) on.pause();
        open(true);
        el("h1", "一時停止", panel);
        el("p", "相手の接続が切れました。戻ってくるまで時間は止まっています。部屋番号 " + room, panel);
        return;
      }
      lobby(m, last);
      last = null;
      return;
    }
    if (m.t === "end") { last = m; if (on.pause) on.pause(); }
    if (m.t === "map" || m.t === "s") { if (panel.style.display !== "none") open(false); }
    if (on[m.t]) on[m.t](m);
  }
  function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
  entrance("");
  return { send: send };
}
