/* Synthesised stadium audio: crowd bed, kicks, whistle, goal roar. */
(() => {
  'use strict';
  class Audio {
    constructor() { this.on = true; this.ctx = null; this.excite = 0; }
    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = this.on ? .9 : 0; this.master.connect(c.destination);
      const len = c.sampleRate * 3, buf = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); let last = 0; for (let i = 0; i < len; i++) { last = last * .97 + (Math.random() * 2 - 1) * .03; d[i] = last * 4 + (Math.random() * 2 - 1) * .05; } }
      this.noise = buf;
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = .5;
      this.crowd = c.createGain(); this.crowd.gain.value = .12;
      src.connect(bp).connect(this.crowd).connect(this.master); src.start();
      this.crowdFilter = bp;
    }
    resume() { this.init(); if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
    toggle(v) { this.on = v; if (this.master) this.master.gain.setTargetAtTime(v ? .9 : 0, this.ctx.currentTime, .05); }
    setExcitement(x) {
      if (!this.ctx) return;
      this.excite += (x - this.excite) * .05;
      const t = this.ctx.currentTime;
      this.crowd.gain.setTargetAtTime(.1 + this.excite * .22, t, .3);
      this.crowdFilter.frequency.setTargetAtTime(600 + this.excite * 500, t, .3);
    }
    kick(power = 10) {
      const c = this.ctx; if (!c || !this.on) return;
      const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(150 + power * 3, t); o.frequency.exponentialRampToValueAtTime(45, t + .12);
      g.gain.setValueAtTime(Math.min(.8, .15 + power / 40), t); g.gain.exponentialRampToValueAtTime(.001, t + .16);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + .18);
      this.burst(.04, 2500, .25 * Math.min(1, power / 20));
    }
    burst(dur, freq, vol, q = 1) {
      const c = this.ctx; if (!c) return;
      const t = c.currentTime, s = c.createBufferSource(); s.buffer = this.noise;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
      s.connect(f).connect(g).connect(this.master); s.start(t, Math.random() * 2); s.stop(t + dur + .02);
    }
    whistle(n = 0) {
      const c = this.ctx; if (!c || !this.on) return;
      const blasts = n === 2 ? [[0, .35], [.45, .35], [.9, .9]] : n === 1 ? [[0, .6]] : [[0, .25]];
      for (const [d, len] of blasts) {
        const t = c.currentTime + d;
        const o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain(), g = c.createGain();
        o.type = 'square'; o.frequency.value = 2650; lfo.frequency.value = 38; lg.gain.value = 120;
        lfo.connect(lg).connect(o.frequency);
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2700; f.Q.value = 3;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.16, t + .02); g.gain.setValueAtTime(.16, t + len - .05); g.gain.linearRampToValueAtTime(0, t + len);
        o.connect(f).connect(g).connect(this.master); o.start(t); lfo.start(t); o.stop(t + len + .05); lfo.stop(t + len + .05);
      }
    }
    roar(big = true) {
      const c = this.ctx; if (!c || !this.on) return;
      const t = c.currentTime, s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = .4;
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(big ? .7 : .3, t + .4); g.gain.exponentialRampToValueAtTime(.001, t + (big ? 5 : 1.8));
      s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + 5.2);
    }
    post() { const c = this.ctx; if (!c || !this.on) return; const t = c.currentTime; for (const fr of [1180, 1730, 2410]) { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = fr; g.gain.setValueAtTime(.12, t); g.gain.exponentialRampToValueAtTime(.001, t + .7); o.connect(g).connect(this.master); o.start(t); o.stop(t + .75); } this.roar(false); }
    net() { this.burst(.35, 400, .5, .5); }
    groan() { this.burst(1.2, 300, .35, .3); }
    ui() { const c = this.ctx; if (!c || !this.on) return; const t = c.currentTime, o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(.06, t); g.gain.exponentialRampToValueAtTime(.001, t + .08); o.connect(g).connect(this.master); o.start(t); o.stop(t + .1); }
  }
  window.PS.Audio = Audio;
})();
