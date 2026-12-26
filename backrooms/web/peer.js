// サーバーなしで4人までをつなぐ。部屋を作った人のブラウザがゲームを進め、ほかの人とWebRTCで直接やり取りする。
// 最初の引き合わせだけ、PeerJSの公開サーバーを借りる（真夜中オペレーター2と同じ方式）。
"use strict";
const Net = (() => {
  const BROKER = "wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4", PREFIX = "backrooms-tape-", MOST = 4;
  const ICE = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
  const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");
  const number = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  /** 名前やチャット。見えない文字を消して短くする（画面には必ず「文字」として出し、HTMLにはしない） */
  const words = (v, n) => typeof v === "string" ? Array.from(v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, "")).slice(0, n).join("").trim() : "";

  function parse(text) {
    if (typeof text !== "string" || text.length > 20000) return null;
    try { const m = JSON.parse(text); return m && typeof m === "object" && typeof m.t === "string" ? m : null; } catch (e) { return null; }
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

  /** ゲームの部屋。部屋を作った人のブラウザにだけある */
  class Room {
    constructor(code, name, toHost) { this.code = code; this.mode = 1; this.game = null; this.toHost = toHost; this.people = new Map([[0, { name, link: null, ready: false, said: 0 }]]); this.last = null; }
    tell(id, m) { const p = this.people.get(id); if (!p) return; if (id === 0) this.toHost(m); else p.link.send(m); }
    all(m) { for (const id of this.people.keys()) this.tell(id, m); }
    names() { return [...this.people].map(([id, p]) => [id, p.name]); }
    lobby() { this.all({ t: "lobby", names: this.names(), mode: this.mode, playing: !!this.game }); }
    enter(link, name) {
      let id = 1; while (this.people.has(id)) id++; if (id >= MOST) { link.send({ t: "full" }); setTimeout(() => link.close(), 1500); return; }
      link.id = id; this.people.set(id, { name: words(name, 10) || "ゲスト" + id, link, ready: false, said: 0 }); this.tell(id, { t: "joined", room: this.code, id }); this.lobby();
      if (this.game) { this.game.add(id, this.people.get(id).name); this.opening(id); } this.all({ t: "news", k: "in", n: this.people.get(id).name });
    }
    leave(link) { const p = this.people.get(link.id); if (!p || p.link !== link) return; this.people.delete(link.id); if (this.game) this.game.remove(link.id); this.lobby(); this.all({ t: "news", k: "out", n: p.name }); }
    opening(id) { const g = this.game, p = g.players.get(id); this.people.get(id).ready = false; this.tell(id, { t: "start", seed: g.seed, mode: g.mode, count: g.count, x: p.x, y: p.y, marks: g.marks }); }
    begin() {
      if (this.game) return; const g = this.game = new Rules(crypto.getRandomValues(new Uint32Array(1))[0], this.mode, Math.random, this.people.size); for (const [id, p] of this.people) g.add(id, p.name); this.lobby(); for (const id of this.people.keys()) this.opening(id);
      let last = performance.now(); const born = last; this.wait = true;
      this.stop = ticker(66, () => { const now = performance.now(), dt = Math.min((now - last) / 1000, .25); last = now; if (this.wait) { if ([...this.people.values()].every(p => p.ready) || now - born > 45000) { this.wait = false; this.all({ t: "go" }); } else return; } this.tick(dt); });
    }
    tick(dt) {
      const g = this.game; if (!g) return; g.step(dt); const e = g.events; g.events = []; if (e.some(v => v[0] === "mark")) this.all({ t: "marks", m: g.marks });
      this.all(Object.assign({ t: "s", e }, g.view())); if (!g.result) return;
      this.stop(); this.game = null; this.all({ t: "end", win: g.result === "win", time: Math.floor(g.time), mode: g.mode, done: g.done, need: g.power.length }); this.lobby();
    }
    receive(id, m) {
      const g = this.game, p = this.people.get(id); if (!p) return;
      switch (m.t) {
        case "start": return this.begin();
        case "mode": if (!this.game && [0, 1, 2].includes(m.m)) { this.mode = m.m; this.lobby(); } return;
        case "chat": { const w = words(m.m, 80), now = performance.now(); if (w && now - p.said > 400) { p.said = now; this.all({ t: "chat", id, n: p.name, m: w }); } return; }
        case "ready": p.ready = true; if (g && !this.wait) this.tell(id, { t: "go" }); return;
      }
      if (!g || !g.players.has(id)) return;
      if (m.t === "move") { if (!g.move(id, m)) { const q = g.players.get(id); this.tell(id, { t: "fix", x: q.x, y: q.y }); } }
      else if (m.t === "use") g.use(id, m.on); else if (m.t === "ping") g.ping(id); else if (m.t === "mark") g.mark(id, m.a);
    }
    close() { if (this.stop) this.stop(); for (const p of this.people.values()) if (p.link) p.link.close(); }
  }

  /** 画面側から見た通信。on(メッセージ) で受け取り、send で送る */
  return class Net {
    constructor(name, code, on) { this.on = on; this.name = name; this.links = new Map(); this.open = true; this.bye = () => this.close(); addEventListener("pagehide", this.bye); if (code) this.join(code); else this.host(); }
    static words(v, n) { return words(v, n); }
    deliver(m) { if (this.open) setTimeout(() => this.open && this.on(m)); }
    fail(m) { this.deliver({ t: "error", m }); }
    send(m) { if (this.room) this.room.receive(0, m); else if (this.link) this.link.send(m); }
    host() {
      const code = number();
      this.broker = new Broker(PREFIX + code, m => {
        if (m.type === "OPEN" && !this.room) { this.room = Net.room = new Room(code, words(this.name, 10) || "ホスト", x => this.deliver(x)); this.deliver({ t: "joined", room: code, id: 0 }); this.room.lobby(); }
        else if (m.type === "ID-TAKEN" && !this.room) { this.broker.close(); this.host(); }
        else if (m.type === "DEAD") { if (!this.room) this.fail("つなぎ役のサーバーに届きません。ネットの接続を確かめて、もう一度試してください"); }
        else if (this.room) this.answer(m);
      });
    }
    /** 部屋を作った側: 入ってきた人に応答する */
    answer(m) {
      if (m.type === "OFFER" && m.payload) {
        if (this.links.size > 8) return; const src = m.src; let known = false;
        const link = new Link(this.broker, src, { open: () => {}, message: x => { if (!known) { if (x.t === "hello") { known = true; this.room.enter(link, x.n); } } else this.room.receive(link.id, x); }, close: () => { this.links.delete(src); this.room.leave(link); } }, m.payload.connectionId);
        this.links.set(src, link); link.run(async () => { await link.pc.setRemoteDescription(m.payload.sdp); await link.pc.setLocalDescription(); link.signal("ANSWER", { sdp: link.pc.localDescription }); });
      } else if (m.type === "CANDIDATE" && m.payload && this.links.has(m.src)) { const link = this.links.get(m.src); link.run(() => link.pc.addIceCandidate(m.payload.candidate)); }
    }
    /** 部屋に入る側 */
    join(code) {
      const dst = PREFIX + code; let opened = false;
      this.broker = new Broker(PREFIX + "guest-" + secret(), m => {
        if (m.type === "OPEN" && !this.link) {
          const link = this.link = new Link(this.broker, dst, {
            open: () => { opened = true; this.broker.close(); link.send({ t: "hello", n: this.name }); }, message: x => { if (x.t === "full") { this.full = true; this.fail("部屋がいっぱいです（4人まで）"); } else this.deliver(x); },
            close: () => { if (this.full) return; if (opened) this.deliver({ t: "cut" }); else this.fail("相手と直接つなげませんでした。もう一度試すか、別の回線（スマホのテザリングなど）で試してください"); }
          });
          link.use(link.pc.createDataChannel("game")); link.run(async () => { await link.pc.setLocalDescription(); link.signal("OFFER", { sdp: link.pc.localDescription, label: link.id, reliable: true, serialization: "json" }); });
        } else if (m.type === "ANSWER" && m.src === dst) this.link.run(() => this.link.pc.setRemoteDescription(m.payload.sdp));
        else if (m.type === "CANDIDATE" && m.src === dst) this.link.run(() => this.link.pc.addIceCandidate(m.payload.candidate));
        else if (m.type === "EXPIRE" && !opened) this.fail("部屋 " + code + " が見つかりません。番号と、相手が部屋を開いたままかを確かめてください");
        else if (m.type === "DEAD" && !opened) this.fail("つなぎ役のサーバーに届きません。ネットの接続を確かめて、もう一度試してください");
      });
    }
    close() { if (!this.open) return; this.open = false; removeEventListener("pagehide", this.bye); if (this.room) this.room.close(); for (const l of [...this.links.values()]) l.close(); if (this.link) this.link.close(); if (this.broker) this.broker.close(); }
  };
})();