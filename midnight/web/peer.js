// サーバーなしで2人をつなぐ。部屋を作った人のブラウザがゲームを進め、相手のブラウザとWebRTCで直接やり取りする。
// net.js からは WebSocket と同じように見える。最初の引き合わせだけ、PeerJSの公開サーバーを借りる。
"use strict";
const PeerSocket = (() => {
  const BROKER = "wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4", PREFIX = "midnight2-duo-";
  const ICE = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
  const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");
  const number = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");

  /** 相手から届いた文字列は、英数字だけを通す（画面にそのまま表示しても安全にする） */
  function parse(text) {
    const safe = v => typeof v === "string" ? /^[\w-]{0,1500}$/.test(v) : v && typeof v === "object" ? Object.values(v).every(safe) : true;
    if (typeof text !== "string" || text.length > 20000) return null;
    try { const m = JSON.parse(text); return m && typeof m === "object" && safe(m) ? m : null; } catch (e) { return null; }
  }
  /** 裏に回ったタブでも遅くならない、一定間隔の合図 */
  function ticker(ms, tick) {
    try {
      const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`])), w = new Worker(url); w.onmessage = tick; return () => { w.terminate(); URL.revokeObjectURL(url); };
    } catch (e) { const t = setInterval(tick, ms); return () => clearInterval(t); }
  }

  /** 引き合わせ役のサーバーとの接続 */
  class Broker {
    constructor(id, on) { this.id = id; this.on = on; this.token = secret(); this.alive = true; this.connect(); }
    connect() {
      const ws = this.ws = new WebSocket(`${BROKER}&id=${this.id}&token=${this.token}`);
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } if (m.type === "OPEN") { this.opened = true; clearInterval(this.beat); this.beat = setInterval(() => this.send("HEARTBEAT"), 5000); } this.on(m); };
      ws.onclose = () => {
        clearInterval(this.beat); if (!this.alive) return;
        if (!this.opened) { this.alive = false; this.on({ type: "DEAD" }); } else setTimeout(() => this.alive && this.connect(), 3000);
      };
    }
    send(type, dst, payload) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ type, dst, payload })); }
    close() { this.alive = false; clearInterval(this.beat); this.ws.close(); }
  }

  /** 相手1人との直接の接続。on.open / on.message / on.close を呼ぶ */
  class Link {
    constructor(broker, dst, on, id = "dc_" + secret()) {
      this.on = on; this.broker = broker; this.id = id; this.dst = dst; this.ended = false; this.queue = Promise.resolve();
      const pc = this.pc = new RTCPeerConnection(ICE);
      pc.onicecandidate = e => e.candidate && this.signal("CANDIDATE", { candidate: e.candidate.toJSON() });
      pc.onconnectionstatechange = () => {
        clearTimeout(this.lost);
        if (pc.connectionState === "failed") this.close(); else if (pc.connectionState === "disconnected") this.lost = setTimeout(() => this.close(), 5000);
      };
      pc.ondatachannel = e => this.use(e.channel);
      this.limit = setTimeout(() => this.channel && this.channel.readyState === "open" || this.close(), 20000);
    }
    use(channel) {
      this.channel = channel; channel.onopen = () => this.on.open(); channel.onclose = () => this.close();
      channel.onmessage = e => { const m = parse(e.data); if (m) this.on.message(m); };
    }
    /** PeerJSの決まった形にして送る（違う形だと、引き合わせサーバーに切断される） */
    signal(type, payload) { this.broker.send(type, this.dst, Object.assign({ type: "data", connectionId: this.id }, payload)); }
    run(work) { this.queue = this.queue.then(() => this.ended || work()).catch(() => {}); }
    send(m) { const c = this.channel; if (c && c.readyState === "open" && c.bufferedAmount < 200000) c.send(JSON.stringify(m)); }
    close() { if (this.ended) return; this.ended = true; clearTimeout(this.limit); clearTimeout(this.lost); this.pc.close(); this.on.close(); }
  }

  /** ゲームの部屋。server.py の DuoRoom と同じ役目 */
  class Room {
    constructor(code, toHost) { this.code = code; this.night = 1; this.game = null; this.toHost = toHost; this.link = null; }
    get full() { return !!this.link; }
    tell(side, m) { if (side === "a") this.toHost(m); else if (this.link) this.link.send(m); }
    all(m) { this.tell("a", m); this.tell("b", m); }
    lobby() { this.all({ t: "lobby", night: this.night, playing: !!this.game, full: this.full, a: true, b: this.full }); }
    sendMap(side) { const p = this.game.players[side]; this.tell(side, Object.assign({ t: "map", x: p.x, y: p.y, side }, this.game.map())); }
    enter(link) { this.link = link; this.tell("b", { t: "joined", room: this.code, role: "b" }); this.lobby(); if (this.game) this.sendMap("b"); }
    leave(link) { if (this.link === link) { this.link = null; this.lobby(); } }
    begin() {
      if (this.game || !this.full) return;
      this.game = new Duo(this.night); this.sendMap("a"); this.sendMap("b");
      let last = performance.now();
      this.stop = ticker(66, () => { const now = performance.now(), dt = Math.min((now - last) / 1000, .2); last = now; if (this.full) this.tick(dt); });
    }
    tick(dt) {
      const g = this.game; if (!g) return;
      g.step(dt); const e = g.events; g.events = [];
      for (const side of ["a", "b"]) {
        this.tell(side, Object.assign({ t: "s", e }, g.view(side)));
        if (e.some(v => v[0] === "charm")) this.tell(side, { t: "fix", x: g.players[side].x, y: g.players[side].y });
      }
      if (!g.result) return;
      const win = g.result === "win"; this.stop();
      this.all({ t: "end", win, night: this.night, time: Math.floor(g.time), last: win && this.night === Duo.NIGHTS });
      if (win) this.night = this.night % Duo.NIGHTS + 1;
      this.game = null; this.lobby();
    }
    receive(side, m) {
      const g = this.game;
      if (m.t === "start") this.begin();
      else if (!g || !this.full) return;
      else if (m.t === "move") { if (!g.move(side, m.x, m.y, m.a, m.run)) this.tell(side, { t: "fix", x: g.players[side].x, y: g.players[side].y }); }
      else if (m.t === "use") g.use(side, m.k, m.on === undefined ? true : m.on);
    }
    close() { if (this.stop) this.stop(); if (this.link) this.link.close(); }
  }

  /** net.js に渡す、WebSocketの代わり */
  return class PeerSocket {
    constructor() { this.readyState = 1; this.links = new Map(); setTimeout(() => this.onopen && this.onopen()); this.bye = () => this.close(); addEventListener("pagehide", this.bye); }
    deliver(m) { if (this.readyState === 1) setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(m) })); }
    fail(m) { this.deliver({ t: "error", m }); }
    send(text) {
      const m = JSON.parse(text);
      if (m.t === "join") return m.room ? this.join(m.room) : this.host();
      if (this.room) this.room.receive("a", m); else if (this.link) this.link.send(m);
    }
    host() {
      const code = number();
      this.broker = new Broker(PREFIX + code, m => {
        if (m.type === "OPEN" && !this.room) { this.room = PeerSocket.room = new Room(code, x => this.deliver(x)); this.deliver({ t: "joined", room: code, role: "a" }); this.room.lobby(); }
        else if (m.type === "ID-TAKEN" && !this.room) { this.broker.close(); this.host(); }
        else if (m.type === "DEAD") this.fail("つなぎ役のサーバーに届きません。ネットの接続を確かめて、もう一度試してください");
        else if (this.room) this.answer(m);
      });
    }
    /** 部屋を作った側: 入ってきた相手に応答する */
    answer(m) {
      if (m.type === "OFFER" && m.payload) {
        if (this.links.size > 5) return;
        const src = m.src, link = new Link(this.broker, src, {
          open: () => { if (!this.room.full) return this.room.enter(link); link.send({ t: "full" }); setTimeout(() => link.close(), 1500); },
          message: x => { if (this.room.link === link) this.room.receive("b", x); }, close: () => { this.links.delete(src); this.room.leave(link); }
        }, m.payload.connectionId);
        this.links.set(src, link);
        link.run(async () => { await link.pc.setRemoteDescription(m.payload.sdp); await link.pc.setLocalDescription(); link.signal("ANSWER", { sdp: link.pc.localDescription }); });
      } else if (m.type === "CANDIDATE" && m.payload && this.links.has(m.src)) { const link = this.links.get(m.src); link.run(() => link.pc.addIceCandidate(m.payload.candidate)); }
    }
    /** 部屋に入る側 */
    join(code) {
      const dst = PREFIX + code; let opened = false;
      this.broker = new Broker(PREFIX + "guest-" + secret(), m => {
        if (m.type === "OPEN" && !this.link) {
          const link = this.link = new Link(this.broker, dst, {
            open: () => { opened = true; this.broker.close(); }, message: x => { if (x.t === "full") this.fail("部屋がいっぱいです"); else this.deliver(x); },
            close: () => { if (opened) this.close(); else this.fail("相手と直接つなげませんでした。もう一度試すか、別の回線（スマホのテザリングなど）で試してください"); }
          });
          link.use(link.pc.createDataChannel("game"));
          link.run(async () => { await link.pc.setLocalDescription(); link.signal("OFFER", { sdp: link.pc.localDescription, label: link.id, reliable: true, serialization: "json" }); });
        } else if (m.type === "ANSWER" && m.src === dst) {
          this.link.run(() => this.link.pc.setRemoteDescription(m.payload.sdp));
        } else if (m.type === "CANDIDATE" && m.src === dst) this.link.run(() => this.link.pc.addIceCandidate(m.payload.candidate));
        else if (m.type === "EXPIRE" && !opened) this.fail("部屋 " + code + " が見つかりません。番号と、相手が部屋を開いたままかを確かめてください");
        else if (m.type === "DEAD" && !opened) this.fail("つなぎ役のサーバーに届きません。ネットの接続を確かめて、もう一度試してください");
      });
    }
    close() {
      if (this.readyState === 3) return; this.readyState = 3; removeEventListener("pagehide", this.bye);
      if (this.room) this.room.close(); for (const l of [...this.links.values()]) l.close(); if (this.link) this.link.close(); if (this.broker) this.broker.close();
      setTimeout(() => this.onclose && this.onclose());
    }
  };
})();
