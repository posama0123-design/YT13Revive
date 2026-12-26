// 音。録音は使わず、すべてその場で作る。
"use strict";
class Sound {
  constructor() { this.ctx = null; this.volume = .8; }
  start() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return; const c = this.ctx = new A(), rate = c.sampleRate;
    this.out = c.createGain(); this.out.gain.value = this.volume; const press = c.createDynamicsCompressor(); press.threshold.value = -16; press.ratio.value = 5; this.out.connect(press); press.connect(c.destination);
    const noise = this.noise = c.createBuffer(1, rate * 2, rate), n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    const room = c.createBuffer(2, rate * 1.9, rate); for (let k = 0; k < 2; k++) { const d = room.getChannelData(k); let l = 0; for (let i = 0; i < d.length; i++) { const t = i / d.length; l += (Math.random() * 2 - 1 - l) * (.5 - .4 * t); d[i] = l * Math.pow(1 - t, 3.2) * (i < 900 ? .4 : 1); } }
    this.echo = c.createConvolver(); this.echo.buffer = room; const wet = c.createGain(); wet.gain.value = .55; this.echo.connect(wet); wet.connect(this.out);
    // 蛍光灯のうなり: 低い音と、ジーという高い音
    this.hum = c.createGain(); this.hum.gain.value = 0; this.hum.connect(this.out); const low = c.createBiquadFilter(); low.type = "lowpass"; low.frequency.value = 520; low.connect(this.hum);
    for (const [f, g, type] of [[100, .10, "sawtooth"], [200.6, .06, "sawtooth"], [50, .09, "sine"], [300.3, .03, "square"]]) this.tone(f, g, type, low);
    const buzz = c.createBiquadFilter(), bg = c.createGain(); buzz.type = "bandpass"; buzz.frequency.value = 5200; buzz.Q.value = 6; bg.gain.value = .045; this.loop(buzz); const am = c.createGain(); am.gain.value = .5; const lfo = c.createOscillator(); lfo.frequency.value = 100; const lg = c.createGain(); lg.gain.value = .5; lfo.connect(lg); lg.connect(am.gain); lfo.start(); buzz.connect(am); am.connect(bg); bg.connect(this.hum);
    // 部屋の空気と、テープのサーという音
    const air = c.createBiquadFilter(), ag = this.air = c.createGain(); air.type = "lowpass"; air.frequency.value = 190; ag.gain.value = .16; this.loop(air); air.connect(ag); ag.connect(this.out);
    const hiss = c.createBiquadFilter(), hg = this.hiss = c.createGain(); hiss.type = "highpass"; hiss.frequency.value = 3800; hg.gain.value = .006; this.loop(hiss); hiss.connect(hg); hg.connect(this.out);
    // 怪物の気配（場所つき）
    this.beasts = [0, 1].map(k => {
      const p = c.createPanner(); p.panningModel = "HRTF"; p.distanceModel = "inverse"; p.refDistance = 3; p.rolloffFactor = 1.5; p.connect(this.out); p.connect(this.echo); const g = c.createGain(); g.gain.value = 0; g.connect(p); const shape = c.createWaveShaper(), curve = new Float32Array(257); for (let i = 0; i < 257; i++) curve[i] = Math.tanh((i / 128 - 1) * 5); shape.curve = curve; const f = c.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 420; f.Q.value = 1.1; shape.connect(f); f.connect(g);
      const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = 47 + k * 6; const m = c.createOscillator(), mg = c.createGain(); m.type = "square"; m.frequency.value = 7.3; mg.gain.value = 16; m.connect(mg); mg.connect(o.frequency); m.start(); o.connect(shape); o.start(); const ng = c.createGain(); ng.gain.value = .5; this.loop(ng); ng.connect(shape); return { p, g, f, m, o };
    });
  }
  tone(f, g, type, to) { const c = this.ctx, o = c.createOscillator(), v = c.createGain(); o.type = type; o.frequency.value = f; v.gain.value = g; o.connect(v); v.connect(to); o.start(); return v; }
  loop(to) { const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.connect(to); s.start(0, Math.random()); return s; }
  loud(v) { this.volume = v; if (this.ctx) this.out.gain.value = v; }
  /** 毎コマ: 聞く人の場所と、灯りや怪物までの近さ */
  update(me, lamp, things, danger) {
    const c = this.ctx; if (!c) return; const t = c.currentTime, L = c.listener, f = [Math.cos(me.a), 0, -Math.sin(me.a)];
    if (L.positionX) { L.positionX.value = me.x; L.positionY.value = 0; L.positionZ.value = -me.y; L.forwardX.value = f[0]; L.forwardY.value = 0; L.forwardZ.value = f[2]; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0; } else { L.setPosition(me.x, 0, -me.y); L.setOrientation(f[0], 0, f[2], 0, 1, 0); }
    this.hum.gain.setTargetAtTime(lamp * .55, t, .06); this.hiss.gain.setTargetAtTime(.006 + danger * .05, t, .1);
    this.beasts.forEach((b, i) => { const g = things[i]; if (!g) return b.g.gain.setTargetAtTime(0, t, .2); if (b.p.positionX) { b.p.positionX.value = g[0]; b.p.positionY.value = 1; b.p.positionZ.value = -g[1]; } else b.p.setPosition(g[0], 1, -g[1]); const s = g[3]; b.g.gain.setTargetAtTime(s === 2 ? 1.5 : s ? .9 : .32 * (.5 + .5 * Math.sin(t * .9 + i)), t, .15); b.f.frequency.setTargetAtTime(s === 2 ? 900 : s ? 640 : 330, t, .2); b.m.frequency.setTargetAtTime(s === 2 ? 17 : 5.3, t, .2); });
  }
  place(at) { const c = this.ctx, p = c.createPanner(); p.panningModel = "HRTF"; p.distanceModel = "inverse"; p.refDistance = 2.5; p.rolloffFactor = 1.4; if (p.positionX) { p.positionX.value = at[0]; p.positionY.value = 0; p.positionZ.value = -at[1]; } else p.setPosition(at[0], 0, -at[1]); p.connect(this.out); p.connect(this.echo); return p; }
  burst(to, { type = "lowpass", f = 400, q = 1, len = .1, g = .5, at = 0, to2 = null }) {
    const c = this.ctx, t = c.currentTime + at, s = c.createBufferSource(), b = c.createBiquadFilter(), v = c.createGain(); s.buffer = this.noise; b.type = type; b.frequency.setValueAtTime(f, t); if (to2) b.frequency.exponentialRampToValueAtTime(to2, t + len); b.Q.value = q; v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + .006); v.gain.exponentialRampToValueAtTime(.0008, t + len); s.connect(b); b.connect(v); v.connect(to); s.start(t, Math.random() * 1.5, len + .05);
  }
  beep(to, { f = 440, f2 = null, len = .15, g = .2, type = "sine", at = 0 }) { const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), v = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + len); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + .01); v.gain.exponentialRampToValueAtTime(.0006, t + len); o.connect(v); v.connect(to); o.start(t); o.stop(t + len + .05); }
  step(at, run, hard) { if (!this.ctx) return; const to = at ? this.place(at) : this.out, g = (run ? .42 : .20) * (at ? 1.5 : 1); this.burst(to, { f: hard ? 900 : 260 + Math.random() * 80, len: .09, g }); this.burst(to, { type: "bandpass", f: hard ? 2600 : 1500 + Math.random() * 500, q: .7, len: .06, g: g * (hard ? .35 : .18), at: .012 }); if (hard) this.burst(this.echo, { f: 1200, len: .05, g: g * .5 }); }
  play(name, at) {
    if (!this.ctx) return; const o = at ? this.place(at) : this.out, R = Math.random;
    switch (name) {
      case "scream": for (let k = 0; k < 6; k++) this.beep(o, { f: 260 + R() * 900, f2: 90 + R() * 260, len: 1.1 + R() * .7, g: .16, type: k % 2 ? "sawtooth" : "square", at: R() * .08 }); this.burst(o, { type: "bandpass", f: 2600, q: 2, len: 1.5, g: 1.1, to2: 500 }); break;
      case "catch": this.burst(this.out, { f: 5000, len: .7, g: 1.2, to2: 120 }); for (let k = 0; k < 5; k++) this.beep(this.out, { f: 900 + R() * 1500, f2: 60 + R() * 80, len: .8, g: .16, type: "sawtooth" }); break;
      case "breaker": this.burst(o, { f: 700, len: .22, g: 2 }); this.beep(o, { f: 70, f2: 38, len: .8, g: .9, at: .02 }); this.beep(o, { f: 100, len: 1.6, g: .25, type: "sawtooth", at: .2 }); for (let k = 0; k < 4; k++) this.burst(o, { type: "highpass", f: 3000, len: .05, g: .4, at: .1 + R() * .5 }); break;
      case "dark": this.beep(this.out, { f: 220, f2: 24, len: 1.8, g: .3, type: "sawtooth" }); this.burst(this.out, { f: 1800, len: 1.2, g: .5, to2: 70, at: 1.1 }); break;
      case "bright": this.burst(this.out, { type: "highpass", f: 2500, len: .08, g: .4 }); this.beep(this.out, { f: 60, f2: 100, len: .9, g: .3, type: "sawtooth" }); break;
      case "open": this.beep(this.echo, { f: 392, len: 1.2, g: .3 }); this.beep(this.echo, { f: 523, len: 1.6, g: .3, at: .3 }); this.burst(this.out, { f: 180, len: 1.4, g: .8 }); break;
      case "pick": this.beep(this.out, { f: 700, f2: 980, len: .12, g: .12 }); this.burst(this.out, { type: "bandpass", f: 2200, q: 3, len: .12, g: .3, at: .05 }); break;
      case "click": this.burst(o, { type: "highpass", f: 1800, len: .025, g: .35 }); break;
      case "tape": this.burst(o, { type: "bandpass", f: 3200, q: 1.4, len: .28, g: .5, to2: 5200 }); break;
      case "call": this.beep(o, { f: 880, len: .14, g: .22 }); this.beep(o, { f: 1175, len: .22, g: .22, at: .15 }); break;
      case "beat": this.beep(this.out, { f: 58, f2: 34, len: .16, g: .8 }); this.beep(this.out, { f: 52, f2: 32, len: .2, g: .55, at: .2 }); break;
      case "spark": this.burst(o, { type: "highpass", f: 4200, len: .03 + R() * .04, g: .5 }); break;
      case "bip": this.beep(o, { f: 1900, len: .07, g: .10, type: "square" }); break;
      case "up": this.beep(this.out, { f: 300, f2: 620, len: .35, g: .16 }); break;
    }
  }
}
