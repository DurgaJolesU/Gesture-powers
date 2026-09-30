// sound.js: audio for the powers.
// 1) If settings.useSoundFiles is true and a real file exists at the power's "sound" path, it is used.
// 2) Otherwise a sound-designed effect is synthesized with Web Audio (filtered noise + oscillators + envelopes).

const rnd = (a, b) => a + Math.random() * (b - a);

// ---------- tiny synth toolkit (runs on an OfflineAudioContext) ----------
function noiseBuf(c, dur) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function sweep(param, f, t, dur) {                   // f = [start, end] exponential, or a longer array = curve
  if (f.length > 2) param.setValueCurveAtTime(Float32Array.from(f), t, dur);
  else { param.setValueAtTime(f[0], t); param.exponentialRampToValueAtTime(Math.max(f[1], 1), t + dur); }
}
function env(param, t, dur, gain, a) {               // fast attack, exponential decay
  param.setValueAtTime(0.0001, t); param.linearRampToValueAtTime(gain, t + a); param.exponentialRampToValueAtTime(0.0001, t + dur);
}
/** Filtered noise voice: whooshes, cracks, rumble, splats. */
function nz(c, { t = 0, dur = 0.3, type = 'bandpass', f = [1000, 1000], q = 1, gain = 1, a = 0.004 }) {
  const s = c.createBufferSource(); s.buffer = noiseBuf(c, dur + 0.05);
  const flt = c.createBiquadFilter(); flt.type = type; flt.Q.value = q; sweep(flt.frequency, f, t, dur);
  const g = c.createGain(); env(g.gain, t, dur, gain, Math.min(a, dur * 0.9));
  s.connect(flt).connect(g).connect(c.destination); s.start(t);
}
/** Oscillator voice: booms, whines, bells, zaps. */
function osc(c, { t = 0, dur = 0.3, type = 'sine', f = [440, 440], gain = 1, a = 0.004 }) {
  const o = c.createOscillator(); o.type = type; sweep(o.frequency, f, t, dur);
  const g = c.createGain(); env(g.gain, t, dur, gain, Math.min(a, dur * 0.9));
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}
const crackles = (c, n, t0, t1, gain) => { for (let i = 0; i < n; i++) nz(c, { t: rnd(t0, t1), dur: 0.035, f: [rnd(1500, 4500), 1500], q: 2, gain: gain * rnd(0.4, 1) }); };

// ---------- one recipe per power (key = file name without extension) ----------
const RECIPES = {
  // Spider web: "thwip" + wet splat
  web: { dur: 0.9, build(c) {
    nz(c, { dur: 0.25, f: [6000, 1200], q: 3, gain: 0.8, a: 0.003 });
    osc(c, { dur: 0.22, f: [1800, 400], gain: 0.15 });
    nz(c, { t: 0.25, dur: 0.14, type: 'lowpass', f: [1400, 300], gain: 0.7 });
    osc(c, { t: 0.25, dur: 0.14, f: [200, 60], gain: 0.5 });
    crackles(c, 5, 0.3, 0.6, 0.15);
  } },
  // Iron Man: rising charge whine, blast with sub punch and metallic ring
  repulsor: { dur: 1.4, build(c) {
    osc(c, { dur: 0.35, type: 'sawtooth', f: [300, 2400], gain: 0.16, a: 0.33 });
    osc(c, { dur: 0.35, type: 'square', f: [150, 1200], gain: 0.06, a: 0.33 });
    nz(c, { t: 0.35, dur: 0.55, type: 'lowpass', f: [9000, 300], gain: 0.9, a: 0.002 });
    osc(c, { t: 0.35, dur: 0.4, f: [110, 40], gain: 0.9, a: 0.002 });
    osc(c, { t: 0.35, dur: 0.8, f: [1800, 1750], gain: 0.1 });
    osc(c, { t: 0.35, dur: 0.6, f: [2700, 2650], gain: 0.06 });
  } },
  // Hulk: whoosh, sub-boom, crack, rumble, debris rattle
  hulk: { dur: 2.0, build(c) {
    nz(c, { dur: 0.2, f: [300, 1500], gain: 0.3, a: 0.15 });
    osc(c, { t: 0.2, dur: 1.1, f: [120, 28], gain: 1, a: 0.003 });
    nz(c, { t: 0.2, dur: 1.2, type: 'lowpass', f: [500, 80], gain: 0.9, a: 0.003 });
    nz(c, { t: 0.2, dur: 0.07, type: 'highpass', f: [3000, 3000], gain: 0.6, a: 0.001 });
    nz(c, { t: 0.25, dur: 1.5, type: 'lowpass', f: [150, 60], gain: 0.7, a: 0.05 });
    for (let i = 0; i < 12; i++) nz(c, { t: rnd(0.5, 1.6), dur: 0.05, f: [rnd(400, 1800), 400], q: 3, gain: rnd(0.08, 0.2) });
  } },
  // Thor: thunder crack, electric zap, rolling rumble
  thor: { dur: 2.6, build(c) {
    nz(c, { dur: 0.09, type: 'highpass', f: [1500, 1500], gain: 1, a: 0.001 });
    osc(c, { dur: 0.5, type: 'sawtooth', f: [900, 150], gain: 0.22, a: 0.002 });
    nz(c, { t: 0.04, dur: 2.2, type: 'lowpass', f: [900, 70], gain: 1, a: 0.06 });
    osc(c, { t: 0.05, dur: 2.0, f: [55, 35], gain: 0.9, a: 0.05 });
    crackles(c, 14, 0.05, 0.8, 0.25);
  } },
  // Doctor Strange: swirling whoosh, chime arpeggio, drone, closing thump
  portal: { dur: 2.6, build(c) {
    nz(c, { dur: 2.2, f: [500, 2500, 600, 2800, 700, 3000, 900, 1800, 500], q: 5, gain: 0.5, a: 0.6 });
    [1, 1.25, 1.5, 2, 2.5, 3, 4].forEach((m, i) => osc(c, { t: i * 0.14, dur: 0.8, f: [660 * m, 660 * m], gain: 0.11 }));
    osc(c, { dur: 2.2, f: [110, 108], gain: 0.25, a: 0.6 });
    osc(c, { t: 1.95, dur: 0.4, f: [200, 60], gain: 0.5 });
  } },
  // Captain America: whoosh out, metal clang, whoosh back, catch
  shield: { dur: 1.8, build(c) {
    nz(c, { dur: 0.55, f: [700, 2500, 900], q: 2, gain: 0.6, a: 0.2 });
    [1, 2.32, 4.25, 6.63, 9.38].forEach((r, i) => osc(c, { t: 0.55, dur: [1.0, 0.7, 0.5, 0.35, 0.25][i], f: [620 * r, 620 * r], gain: [0.5, 0.35, 0.25, 0.15, 0.1][i], a: 0.001 }));
    nz(c, { t: 0.55, dur: 0.06, type: 'highpass', f: [2000, 2000], gain: 0.5, a: 0.001 });
    nz(c, { t: 0.6, dur: 0.5, f: [900, 2200, 700], q: 2, gain: 0.35, a: 0.2 });
    osc(c, { t: 1.1, dur: 0.14, f: [180, 90], gain: 0.6 });
    nz(c, { t: 1.1, dur: 0.1, type: 'lowpass', f: [800, 200], gain: 0.5 });
  } },
  // Fireball: crackle charge, roaring flight, explosion
  fireball: { dur: 2.4, build(c) {
    nz(c, { dur: 0.25, f: [3000, 3000], gain: 0.25, a: 0.2 }); crackles(c, 8, 0, 0.25, 0.2);
    nz(c, { t: 0.25, dur: 0.85, type: 'lowpass', f: [300, 2500], gain: 0.7, a: 0.5 });
    osc(c, { t: 1.05, dur: 0.9, f: [100, 30], gain: 1, a: 0.002 });
    nz(c, { t: 1.05, dur: 1.1, type: 'lowpass', f: [1500, 100], gain: 0.9, a: 0.002 });
    crackles(c, 16, 1.1, 2.0, 0.18);
  } },
  // Ice beam: freeze thump, icy hiss and whistle, glassy tinkles, shatter
  ice: { dur: 1.7, build(c) {
    osc(c, { dur: 0.3, f: [180, 60], gain: 0.5 });
    nz(c, { dur: 1.2, type: 'highpass', f: [3500, 7000], gain: 0.35, a: 0.12 });
    osc(c, { dur: 1.2, type: 'sawtooth', f: [2200, 3400], gain: 0.05, a: 0.2 });
    osc(c, { dur: 1.2, f: [1500, 1560], gain: 0.1, a: 0.15 });
    for (let i = 0; i < 10; i++) { const f = rnd(2600, 5200); osc(c, { t: i * 0.09 + rnd(0, 0.05), dur: 0.5, f: [f, f], gain: 0.09 }); }
    nz(c, { t: 1.15, dur: 0.45, f: [7000, 2500], q: 3, gain: 0.35 });
  } },
  // Heart: sparkling chime arpeggio with two soft heartbeat thumps
  heart: { dur: 2.0, build(c) {
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      osc(c, { t: i * 0.12, dur: 1.0, f: [f, f], gain: 0.2, a: 0.003 });
      osc(c, { t: i * 0.12, dur: 0.6, f: [f * 2.01, f * 2.01], gain: 0.06 });
    });
    osc(c, { t: 0.05, dur: 0.14, f: [110, 55], gain: 0.6 }); osc(c, { t: 0.22, dur: 0.16, f: [100, 50], gain: 0.5 });
    osc(c, { dur: 1.6, type: 'triangle', f: [523, 523], gain: 0.08, a: 0.4 });
  } },
  // Laser: three "pew" shots
  laser: { dur: 1.2, build(c) {
    [0, 0.14, 0.28].forEach((t) => {
      osc(c, { t, dur: 0.2, type: 'sawtooth', f: [2600, 260], gain: 0.35, a: 0.002 });
      osc(c, { t, dur: 0.16, type: 'square', f: [1300, 180], gain: 0.12, a: 0.002 });
      nz(c, { t, dur: 0.05, type: 'highpass', f: [2500, 2500], gain: 0.4, a: 0.001 });
    });
    nz(c, { t: 0.3, dur: 0.6, type: 'bandpass', f: [3000, 800], q: 2, gain: 0.08, a: 0.1 });
  } },
};

async function synth(name) {
  const r = RECIPES[name]; if (!r) return null;
  const c = new OfflineAudioContext(1, Math.ceil(44100 * r.dur), 44100);
  r.build(c);
  return c.startRendering();
}

// ---------- sound bank used by the app ----------
export class SoundBank {
  constructor() { this.ctx = null; this.buffers = new Map(); this.real = new Set(); this.loops = new Map(); this.vol = 0.85; this.muted = false; }

  /** Must run inside a user gesture (browser autoplay policy). */
  async unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
      this.master.gain.value = this.muted ? 0 : this.vol;
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /** Loads real files (if enabled and present) or renders the synthesized version. */
  async load(paths, useFiles = false) {
    await this.unlock(); if (!this.ctx) return;
    await Promise.all([...new Set(paths)].map(async (path) => {
      if (this.buffers.has(path)) return;
      if (useFiles) {
        try {
          const res = await fetch(path);
          if (res.ok) { this.buffers.set(path, await this.ctx.decodeAudioData(await res.arrayBuffer())); this.real.add(path); return; }
        } catch { /* fall back to synth */ }
      }
      const buf = await synth(path.split('/').pop().replace(/\.\w+$/, ''));   // looped powers have no recipe → null
      if (buf) this.buffers.set(path, buf);
    }));
  }

  play(path) {
    const b = this.buffers.get(path); if (!this.ctx || !b) return;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.master); s.start();
  }

  setVolume(v) { this.vol = v; if (this.master && !this.muted) this.master.gain.value = v; }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : this.vol; }

  /** Continuous hum for sustained powers (energy shield). */
  loopStart(path) {
    const c = this.ctx; if (!c || this.loops.has(path)) return;
    const out = c.createGain(); out.gain.value = 0; out.connect(this.master); const nodes = [];
    if (this.real.has(path)) {                                     // a real file loops if you provided one
      const s = c.createBufferSource(); s.buffer = this.buffers.get(path); s.loop = true; s.connect(out); s.start(); nodes.push(s);
    } else {                                                       // otherwise: layered oscillators with shimmer
      const add = (type, f, gain, lfoHz = 0, lfoDepth = 0) => {
        const o = c.createOscillator(); o.type = type; o.frequency.value = f;
        const g = c.createGain(); g.gain.value = gain;
        if (lfoHz) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = lfoHz; lg.gain.value = lfoDepth; l.connect(lg).connect(g.gain); l.start(); nodes.push(l); }
        o.connect(g).connect(out); o.start(); nodes.push(o);
      };
      add('sine', 80, 0.5); add('sawtooth', 160, 0.1); add('sine', 480, 0.1, 6.25, 0.08);
      add('triangle', 1200, 0.05, 3.1, 0.04); add('sine', 1830, 0.03, 7.3, 0.03);
      const up = c.createOscillator(), ug = c.createGain(); up.type = 'sawtooth';                  // "power-up" sweep on activation
      up.frequency.setValueAtTime(200, c.currentTime); up.frequency.exponentialRampToValueAtTime(900, c.currentTime + 0.35);
      ug.gain.setValueAtTime(0.12, c.currentTime); ug.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.4);
      up.connect(ug).connect(out); up.start(); up.stop(c.currentTime + 0.45);
    }
    out.gain.linearRampToValueAtTime(1, c.currentTime + 0.25);
    this.loops.set(path, { out, nodes });
  }

  loopStop(path) {
    const l = this.loops.get(path); if (!l) return;
    const t = this.ctx.currentTime;
    l.out.gain.cancelScheduledValues(t); l.out.gain.setValueAtTime(l.out.gain.value, t); l.out.gain.linearRampToValueAtTime(0, t + 0.25);
    setTimeout(() => l.nodes.forEach((n) => { try { n.stop(); } catch { /* already stopped */ } }), 300);
    this.loops.delete(path);
  }
}