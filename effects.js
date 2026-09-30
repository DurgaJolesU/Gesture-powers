// effects.js: particle system + one class per superpower.
// Effect contract: constructor(manager, anchors, power); update(dt) → false when finished; draw(ctx).
// Coordinates are video pixels. The canvas is mirrored by CSS, so never draw text here.

import { TAU, rand, lerp, clamp, easeOut, easeIn, easeOutBack, rayToEdge } from './utils.js';

// "r,g,b" colour strings (used for cached glow sprites)
const COL = {
  white: '255,255,255', cyan: '0,220,255', blue: '50,120,255', red: '255,40,60', orange: '255,140,30',
  yellow: '255,220,90', green: '90,255,100', dust: '170,150,120', pink: '255,90,160', ice: '190,240,255',
};

// One pre-rendered soft glow sprite per colour: much cheaper than shadowBlur.
const glowCache = new Map();
function glowSprite(rgb) {
  let c = glowCache.get(rgb);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${rgb},1)`); grad.addColorStop(0.25, `rgba(${rgb},.55)`); grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64); glowCache.set(rgb, c);
  }
  return c;
}
function glowAt(c, rgb, x, y, r, a = 1) { c.globalAlpha = clamp(a, 0, 1); c.drawImage(glowSprite(rgb), x - r, y - r, r * 2, r * 2); }

// =============================== PARTICLE SYSTEM ===============================
export class ParticleSystem {
  constructor(max = 1200) { this.max = max; this.p = []; }

  emit(o) {
    if (this.p.length >= this.max) return;                       // hard cap keeps FPS stable
    this.p.push({
      x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0, gx: o.gx || 0, gy: o.gy || 0, drag: o.drag ?? 0.98,
      life: o.life || 0.6, age: 0, size: o.size || 8, sizeEnd: o.sizeEnd ?? 0, alpha: o.alpha ?? 1, color: o.color || COL.white,
    });
  }

  /** Radial burst. Options: speed[], life[], size[], color (string | array), angle, spread, gy, drag, alpha. */
  burst(x, y, n, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = (o.angle ?? 0) + rand(-1, 1) * (o.spread ?? Math.PI), s = rand(...(o.speed || [100, 400]));
      this.emit({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, gx: o.gx, gy: o.gy, drag: o.drag,
        life: rand(...(o.life || [0.4, 0.9])), size: rand(...(o.size || [6, 14])), sizeEnd: o.sizeEnd, alpha: o.alpha,
        color: Array.isArray(o.color) ? o.color[(Math.random() * o.color.length) | 0] : (o.color || COL.white),
      });
    }
  }

  update(dt) {
    let j = 0;
    for (const q of this.p) {
      q.age += dt;
      if (q.age >= q.life) continue;                             // dead → dropped (in-place compaction, no GC spikes)
      const d = Math.pow(q.drag, dt * 60);                       // frame-rate independent drag
      q.vx = q.vx * d + q.gx * dt; q.vy = q.vy * d + q.gy * dt;
      q.x += q.vx * dt; q.y += q.vy * dt; this.p[j++] = q;
    }
    this.p.length = j;
  }

  draw(c) {
    c.globalCompositeOperation = 'lighter';                      // additive blending = neon glow
    for (const q of this.p) {
      const t = q.age / q.life, s = lerp(q.size, q.sizeEnd, t);
      if (s >= 0.5) glowAt(c, q.color, q.x, q.y, s, q.alpha * (1 - t));
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }
}

// =============================== EFFECTS ===============================

/* 🤙 Spider-Man: three web strands shoot out, stick, and leave a web splat */
class WebShot {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.dur = 1.7; this.o = { ...d.palm };
    const base = Math.atan2(d.dir.y, d.dir.x), L = m.w * 0.5;
    this.ends = [-0.14, 0, 0.14].map((off, i) => {
      const a = base + off, len = L * (i === 1 ? 1 : 0.8);
      return { x: clamp(this.o.x + Math.cos(a) * len, 30, m.w - 30), y: clamp(this.o.y + Math.sin(a) * len, 30, m.h - 30) };
    });
    this.R = Math.max(d.size * 1.1, 70 * m.k); m.sound.play(p.sound);
  }
  update(dt) { this.t += dt; return this.t < this.dur; }
  strand(c, x1, y1, x2, y2, a, k) {
    for (const [w, col, al] of [[7 * k, '255,40,80', 0.25], [2.2 * k, '255,255,255', 0.95]]) {
      c.strokeStyle = `rgba(${col},${al * a})`; c.lineWidth = w;
      c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 + 18 * k, x2, y2); c.stroke();
    }
  }
  splat(c, x, y, g, a, k) {
    const R = this.R * easeOut(g), N = 10;
    for (const [w, col, al] of [[6 * k, '255,40,80', 0.2], [1.6 * k, '255,255,255', 0.9]]) {
      c.strokeStyle = `rgba(${col},${al * a})`; c.lineWidth = w; c.beginPath();
      for (let i = 0; i < N; i++) { const an = (i / N) * TAU; c.moveTo(x, y); c.lineTo(x + Math.cos(an) * R, y + Math.sin(an) * R); }   // spokes
      for (const f of [0.35, 0.65, 1]) {                                                                                              // sagging rings
        const r = R * f;
        for (let i = 0; i < N; i++) {
          const a1 = (i / N) * TAU, a2 = ((i + 1) / N) * TAU, am = (a1 + a2) / 2;
          if (i === 0) c.moveTo(x + Math.cos(a1) * r, y + Math.sin(a1) * r);
          c.quadraticCurveTo(x + Math.cos(am) * r * 0.86, y + Math.sin(am) * r * 0.86, x + Math.cos(a2) * r, y + Math.sin(a2) * r);
        }
      }
      c.stroke();
    }
  }
  draw(c) {
    const k = this.m.k, fly = clamp(this.t / 0.25, 0, 1), fade = this.t > 1.2 ? 1 - (this.t - 1.2) / (this.dur - 1.2) : 1;
    c.lineCap = 'round'; c.globalCompositeOperation = 'lighter';
    this.ends.forEach((e, i) => {
      const ex = lerp(this.o.x, e.x, easeOut(fly)), ey = lerp(this.o.y, e.y, easeOut(fly));
      this.strand(c, this.o.x, this.o.y, ex, ey, fade, k);
      if (fly < 1) glowAt(c, COL.white, ex, ey, 16 * k, 1);
      else if (i === 1) this.splat(c, e.x, e.y, clamp((this.t - 0.25) / 0.25, 0, 1), fade, k);
    });
    c.globalAlpha = 1;
  }
}

/* ✋ Iron Man: converging charge ring, then blast with lens flare, shock rings, sparks */
class Repulsor {
  constructor(m, d, p) { this.m = m; this.o = { ...d.palm }; this.t = 0; this.R = Math.max(d.size * 1.3, 80 * m.k); this.blasted = false; m.sound.play(p.sound); }
  update(dt) {
    this.t += dt;
    if (!this.blasted && this.t >= 0.35) {                       // blast lines up with the sound
      this.blasted = true;
      this.m.particles.burst(this.o.x, this.o.y, 70, { speed: [250, 1000], life: [0.3, 0.8], size: [5, 12], color: [COL.cyan, COL.white, COL.blue], drag: 0.94 });
      this.m.addShake(10); this.m.flash(0.35, COL.cyan);
    }
    return this.t < 1.5;
  }
  draw(c) {
    const { x, y } = this.o, R = this.R, k = this.m.k;
    c.globalCompositeOperation = 'lighter';
    if (this.t < 0.35) {
      const u = this.t / 0.35;
      c.strokeStyle = `rgba(${COL.cyan},${0.4 + 0.6 * u})`; c.lineWidth = 4 * k; c.globalAlpha = 1;
      c.beginPath(); c.arc(x, y, R * (1.6 - 1.2 * u), 0, TAU); c.stroke();
      glowAt(c, COL.cyan, x, y, R * (0.3 + 0.9 * u), 0.5 + 0.5 * u);
    } else {
      const u = (this.t - 0.35) / 1.15, a = 1 - u;
      glowAt(c, COL.white, x, y, R * 2 * (1 - u * 0.5), a); glowAt(c, COL.cyan, x, y, R * 4 * (0.5 + u), a * 0.7);
      c.globalAlpha = a;
      c.drawImage(glowSprite(COL.cyan), x - R * 6, y - R * 0.18, R * 12, R * 0.36);        // horizontal lens streak
      c.drawImage(glowSprite(COL.cyan), x - R * 0.12, y - R * 3, R * 0.24, R * 6);         // vertical lens streak
      for (const delay of [0, 0.15]) {                                                     // shock rings
        c.strokeStyle = `rgba(${delay ? COL.white : COL.cyan},${a})`; c.lineWidth = (8 - 6 * u) * k;
        c.beginPath(); c.arc(x, y, R * (0.5 + Math.max(0, u - delay) * 5), 0, TAU); c.stroke();
      }
    }
    c.globalAlpha = 1;
  }
}

/* ✊ Hulk: fist slams the ground → shockwaves, cracks, debris, big screen shake */
class HulkSmash {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.x = d.palm.x; this.y0 = d.palm.y; this.gy = m.h * 0.9; this.imp = 0.2; this.hit = false;
    this.cracks = [-1, 1].flatMap((side) => Array.from({ length: 4 }, () => {        // jagged crack polylines
      let x = this.x, y = this.gy, ang = (side > 0 ? 0 : Math.PI) + rand(-0.4, 0.4), len = 0;
      const pts = [[x, y]], max = rand(0.2, 0.5) * m.w;
      while (len < max) {
        const sl = rand(25, 60) * m.k; ang += rand(-0.5, 0.5);
        x += Math.cos(ang) * sl; y = clamp(y + Math.sin(ang) * sl * 0.5, this.gy - 40 * m.k, this.gy + 60 * m.k);
        pts.push([x, y]); len += sl;
      }
      return pts;
    }));
    m.sound.play(p.sound);
  }
  update(dt) {
    this.t += dt; const m = this.m;
    if (this.t < this.imp) {
      m.particles.burst(this.x, lerp(this.y0, this.gy, easeIn(this.t / this.imp)), 5, { speed: [30, 200], life: [0.2, 0.4], size: [10, 22], color: COL.green });
    } else if (!this.hit) {
      this.hit = true;
      m.particles.burst(this.x, this.gy, 70, { angle: -Math.PI / 2, spread: 1.3, speed: [300, 1100], life: [0.7, 1.4], size: [6, 14], color: [COL.green, COL.dust, COL.white], gy: 1500 });
      m.particles.burst(this.x, this.gy, 45, { angle: -Math.PI / 2, spread: Math.PI, speed: [60, 400], life: [0.8, 1.6], size: [20, 45], color: COL.dust, alpha: 0.5, gy: -60, drag: 0.95 });
      m.addShake(28); m.flash(0.4, COL.green);
    }
    return this.t < 2.0;
  }
  draw(c) {
    const { x, gy } = this, k = this.m.k, t = this.t, since = t - this.imp;
    c.globalCompositeOperation = 'lighter';
    if (t < this.imp) glowAt(c, COL.green, x, lerp(this.y0, gy, easeIn(t / this.imp)), 70 * k, 1);
    else {
      for (let j = 0; j < 3; j++) {                                                    // expanding ground shockwaves
        const u = clamp((since - j * 0.12) / 0.9, 0, 1); if (u <= 0 || u >= 1) continue;
        const rx = u * this.m.w * 0.7;
        c.globalAlpha = 1 - u; c.strokeStyle = `rgb(${COL.green})`; c.lineWidth = (14 - 10 * u) * k;
        c.beginPath(); c.ellipse(x, gy, rx, rx * 0.14, 0, 0, TAU); c.stroke();
      }
      const reveal = easeOut(clamp(since / 0.5, 0, 1)), fade = since > 1.2 ? 1 - (since - 1.2) / 0.6 : 1;
      c.lineJoin = 'round';
      for (const pts of this.cracks) {                                                 // cracks grow outward
        const n = Math.max(2, Math.floor(pts.length * reveal));
        for (const [w, col] of [[9 * k, COL.green], [2.5 * k, COL.white]]) {
          c.globalAlpha = clamp(fade, 0, 1) * (w > 5 ? 0.35 : 0.95); c.strokeStyle = `rgb(${col})`; c.lineWidth = w;
          c.beginPath(); pts.slice(0, n).forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py))); c.stroke();
        }
      }
      glowAt(c, COL.green, x, gy, 120 * k * (1 - clamp(since / 0.6, 0, 1)), 1);
    }
    c.globalAlpha = 1;
  }
}

/* ☝️ Thor: fractal lightning from the sky to your fingertip, with branches and flicker */
function makeBolt(a, b, disp, levels) {                          // midpoint displacement
  let pts = [a, b];
  for (let l = 0; l < levels; l++) {
    const next = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1], dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, o = rand(-disp, disp);
      next.push(p, { x: (p.x + q.x) / 2 - (dy / len) * o, y: (p.y + q.y) / 2 + (dx / len) * o });
    }
    next.push(pts[pts.length - 1]); pts = next; disp *= 0.55;
  }
  return pts;
}
class ThorLightning {
  constructor(m, d, p) { this.m = m; this.t = 0; this.regen = 0; this.tip = { ...d.index }; this.build(); m.sound.play(p.sound); m.flash(0.6, '200,220,255'); m.addShake(16); }
  build() {                                                      // new random bolt shape = flicker
    const k = this.m.k, top = { x: this.tip.x + rand(-120, 120) * k, y: -10 };
    const main = makeBolt(top, this.tip, 150 * k, 6), paths = [main];
    for (let i = 0; i < 3; i++) {
      const s = main[(main.length * rand(0.2, 0.8)) | 0];
      paths.push(makeBolt(s, { x: s.x + rand(-220, 220) * k, y: s.y + rand(80, 260) * k }, 50 * k, 4));
    }
    this.paths = paths.map((pts) => { const p2 = new Path2D(); pts.forEach((q, i) => (i ? p2.lineTo(q.x, q.y) : p2.moveTo(q.x, q.y))); return p2; });
  }
  update(dt) {
    this.t += dt; this.regen += dt;
    if (this.t < 0.5 && this.regen > 0.05) {
      this.regen = 0; this.build();
      this.m.particles.burst(this.tip.x, this.tip.y, 8, { speed: [100, 500], life: [0.2, 0.5], size: [3, 8], color: [COL.white, COL.cyan] });
    }
    return this.t < 0.9;
  }
  draw(c) {
    const k = this.m.k, a = this.t < 0.5 ? 1 : 1 - (this.t - 0.5) / 0.4;
    c.globalCompositeOperation = 'lighter'; c.lineJoin = 'round'; c.lineCap = 'round';
    this.paths.forEach((path, i) => {
      for (const [w, col, al] of [[16 * k, COL.blue, 0.25], [7 * k, COL.cyan, 0.6], [2.5 * k, COL.white, 1]]) {
        c.globalAlpha = al * a; c.strokeStyle = `rgb(${col})`; c.lineWidth = w * (i === 0 ? 1 : 0.5); c.stroke(path);
      }
    });
    glowAt(c, COL.cyan, this.tip.x, this.tip.y, 90 * k, a); c.globalAlpha = 1;
  }
}

/* ✌️ Doctor Strange: spinning sorcery portal with sparks, dashed rings and a hexagram */
class Portal {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.dur = 2.6; this.R = clamp(d.size * 1.7, 90 * m.k, m.h * 0.32);
    this.c = { x: clamp(d.palm.x + d.dir.x * d.size * 2.4, this.R, m.w - this.R), y: clamp(d.palm.y + d.dir.y * d.size * 2.4, this.R, m.h - this.R) };
    m.sound.play(p.sound);
  }
  get open() { const t = this.t; return t < 0.5 ? easeOutBack(t / 0.5) : t > this.dur - 0.5 ? clamp(1 - (t - (this.dur - 0.5)) / 0.5, 0, 1) : 1; }
  update(dt) {
    this.t += dt; const o = this.open, r = this.R * o;
    if (o > 0.1) for (let i = 0; i < 8; i++) {                   // sparks fly tangentially off the rim
      const a = rand(0, TAU);
      this.m.particles.emit({ x: this.c.x + Math.cos(a) * r, y: this.c.y + Math.sin(a) * r, vx: -Math.sin(a) * 220 + rand(-60, 60), vy: Math.cos(a) * 220 + rand(-60, 60), life: rand(0.4, 0.9), size: rand(4, 9) * this.m.k, color: Math.random() < 0.5 ? COL.orange : COL.yellow, drag: 0.96 });
    }
    return this.t < this.dur;
  }
  draw(c) {
    const { x, y } = this.c, k = this.m.k, o = this.open, r = this.R * o, t = this.t;
    if (r < 2) return;
    const g = c.createRadialGradient(x, y, r * 0.1, x, y, r);
    g.addColorStop(0, 'rgba(20,6,0,.8)'); g.addColorStop(1, 'rgba(255,120,20,.3)');
    c.globalAlpha = clamp(o, 0, 1); c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = `rgb(${COL.orange})`; c.lineWidth = 6 * k; c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
    c.strokeStyle = `rgb(${COL.yellow})`; c.lineWidth = 2.5 * k; c.setLineDash([14 * k, 10 * k]); c.lineDashOffset = -t * 120;
    c.beginPath(); c.arc(x, y, r * 0.9, 0, TAU); c.stroke();
    c.lineWidth = 2 * k; c.setLineDash([3 * k, 12 * k]); c.lineDashOffset = t * 90;
    c.beginPath(); c.arc(x, y, r * 0.7, 0, TAU); c.stroke(); c.setLineDash([]);
    c.lineWidth = 1.6 * k; c.strokeStyle = `rgba(${COL.orange},.8)`;                       // rotating hexagram
    for (const off of [0, Math.PI / 3]) {
      c.beginPath();
      for (let i = 0; i < 3; i++) { const an = t * 0.8 + off + (i * TAU) / 3; c.lineTo(x + Math.cos(an) * r * 0.55, y + Math.sin(an) * r * 0.55); }
      c.closePath(); c.stroke();
    }
    c.globalAlpha = 1;
  }
}

/* 👍 Captain America: spinning shield flies out, clangs, returns */
class ShieldThrow {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.dur = 1.25; this.o = { ...d.palm }; this.pos = { ...d.palm }; this.clang = false; this.scale = 1;
    this.tg = { x: d.palm.x < m.w / 2 ? m.w * 0.86 : m.w * 0.14, y: clamp(d.palm.y - m.h * 0.1, m.h * 0.15, m.h * 0.8) };
    this.r = clamp(d.size * 0.9, 50 * m.k, 110 * m.k); m.sound.play(p.sound);
  }
  update(dt) {
    this.t += dt; const m = this.m; let a, b, e, arc;
    if (this.t < 0.55) { const u = this.t / 0.55; a = this.o; b = this.tg; e = easeOut(u); arc = -Math.sin(Math.PI * u) * m.h * 0.12; }
    else { const u = clamp((this.t - 0.6) / 0.55, 0, 1); a = this.tg; b = this.o; e = easeIn(u); arc = Math.sin(Math.PI * u) * m.h * 0.1; }
    this.pos = { x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e) + arc };
    this.scale = 1 + 0.35 * Math.sin(Math.PI * clamp(this.t / 1.15, 0, 1));            // bigger mid-flight = closer to camera
    m.particles.burst(this.pos.x, this.pos.y, 3, { speed: [10, 80], life: [0.2, 0.5], size: [6, 14], color: [COL.blue, COL.white] });
    if (this.t >= 0.55 && !this.clang) {
      this.clang = true;
      m.particles.burst(this.tg.x, this.tg.y, 40, { speed: [200, 800], life: [0.2, 0.6], size: [4, 10], color: [COL.white, COL.yellow] });
      m.addShake(8); m.flash(0.15, COL.white);
    }
    return this.t < this.dur;
  }
  draw(c) {
    const { x, y } = this.pos, r = this.r * this.scale, k = this.m.k;
    c.globalCompositeOperation = 'lighter'; glowAt(c, COL.blue, x, y, r * 1.8, 0.6); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    c.translate(x, y); c.scale(1, 0.45 + 0.55 * Math.abs(Math.cos(this.t * 16))); c.rotate(this.t * 10);   // fake 3D spin
    for (const [f, col] of [[1, '#c8102e'], [0.78, '#f4f4f4'], [0.56, '#c8102e'], [0.36, '#0a3a8a']]) { c.fillStyle = col; c.beginPath(); c.arc(0, 0, r * f, 0, TAU); c.fill(); }
    c.strokeStyle = '#cfd8e6'; c.lineWidth = 3 * k; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
    c.fillStyle = '#fff'; c.beginPath();
    for (let i = 0; i < 10; i++) { const rr = i % 2 ? r * 0.13 : r * 0.32, an = -Math.PI / 2 + (i * Math.PI) / 5; c.lineTo(Math.cos(an) * rr, Math.sin(an) * rr); }
    c.closePath(); c.fill();
  }
}

/* 👌 Fireball: charges between your fingers, flies where the hand points, explodes */
class Fireball {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.boom = false;
    this.o = { x: (d.thumb.x + d.index.x) / 2, y: (d.thumb.y + d.index.y) / 2 }; this.pos = { ...this.o };
    this.r0 = Math.max(d.size * 0.45, 30 * m.k); this.r = 0;
    const L = Math.max(m.h * 0.55, 200 * m.k);
    this.end = { x: clamp(this.o.x + d.dir.x * L, 60, m.w - 60), y: clamp(this.o.y + d.dir.y * L, 60, m.h - 60) };
    m.sound.play(p.sound);
  }
  update(dt) {
    this.t += dt; const m = this.m, C = 0.25, T = 0.8;
    if (this.t < C) this.r = this.r0 * easeOut(this.t / C);
    else if (this.t < C + T) {
      const u = (this.t - C) / T, e = easeIn(u) * 0.85 + u * 0.15;
      this.pos = { x: lerp(this.o.x, this.end.x, e), y: lerp(this.o.y, this.end.y, e) }; this.r = this.r0 * (1 + 1.6 * u);
      m.particles.burst(this.pos.x, this.pos.y, 6, { speed: [20, 120], life: [0.3, 0.7], size: [this.r * 0.3, this.r * 0.7], color: [COL.orange, COL.red, COL.yellow], gy: -120, drag: 0.95 });
    } else if (!this.boom) {
      this.boom = true;
      m.particles.burst(this.pos.x, this.pos.y, 100, { speed: [150, 900], life: [0.4, 1.0], size: [8, 22], color: [COL.orange, COL.red, COL.yellow, COL.white], drag: 0.94, gy: 120 });
      m.addShake(12); m.flash(0.35, COL.orange);
    }
    return this.t < C + T + 0.6;
  }
  draw(c) {
    c.globalCompositeOperation = 'lighter'; const f = 1 + rand(-0.08, 0.08), { x, y } = this.pos;
    if (!this.boom) {
      glowAt(c, COL.red, x, y, this.r * 2.4 * f, 0.6); glowAt(c, COL.orange, x, y, this.r * 1.6 * f, 0.9);
      glowAt(c, COL.yellow, x, y, this.r * f, 1); glowAt(c, COL.white, x, y, this.r * 0.5, 1);
    } else {
      const u = clamp((this.t - 1.05) / 0.6, 0, 1), R = this.r0 * 2.6;
      c.globalAlpha = 1 - u; c.strokeStyle = `rgb(${COL.orange})`; c.lineWidth = 10 * this.m.k * (1 - u);
      c.beginPath(); c.arc(x, y, R * (0.5 + u * 3), 0, TAU); c.stroke();
      glowAt(c, COL.orange, x, y, R * 2.5 * (1 - u * 0.5), 1 - u);
    }
    c.globalAlpha = 1;
  }
}

/* 🤞 Ice beam: freezing beam from the crossed fingertips along the finger direction, ends in a snowflake */
class IceBeam {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.dur = 1.6; this.o = { ...d.index }; this.aim = { ...d.aim };
    this.end = rayToEdge(this.o, this.aim, m.w, m.h, 20 * m.k); this.hit = false;
    m.sound.play(p.sound); m.flash(0.15, COL.cyan);
  }
  get grow() { return clamp(this.t / 0.18, 0, 1); }
  update(dt) {
    this.t += dt; const g = this.grow, k = this.m.k, e = easeOut(g);
    if (this.t < 1.0) for (let i = 0; i < 4; i++) {              // ice shards drifting off the beam
      const u = Math.random() * e;
      this.m.particles.emit({ x: lerp(this.o.x, this.end.x, u) + rand(-12, 12) * k, y: lerp(this.o.y, this.end.y, u) + rand(-12, 12) * k, vx: rand(-60, 60), vy: rand(-60, 60), gy: 90, life: rand(0.4, 0.9), size: rand(3, 8) * k, color: Math.random() < 0.5 ? COL.white : COL.ice });
    }
    if (g >= 1 && !this.hit) {
      this.hit = true;
      this.m.particles.burst(this.end.x, this.end.y, 50, { speed: [80, 500], life: [0.4, 1.0], size: [4, 10], color: [COL.white, COL.ice, COL.cyan], gy: 200 });
      this.m.addShake(6);
    }
    return this.t < this.dur;
  }
  draw(c) {
    const k = this.m.k, a = this.t > 0.9 ? 1 - (this.t - 0.9) / 0.7 : 1, e = easeOut(this.grow);
    const hx = lerp(this.o.x, this.end.x, e), hy = lerp(this.o.y, this.end.y, e), wob = 1 + 0.08 * Math.sin(this.t * 40);
    c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
    for (const [w, col, al] of [[30 * k, COL.blue, 0.22], [14 * k, COL.cyan, 0.55], [5 * k, COL.white, 1]]) {
      c.globalAlpha = al * a; c.strokeStyle = `rgb(${col})`; c.lineWidth = w * wob;
      c.beginPath(); c.moveTo(this.o.x, this.o.y); c.lineTo(hx, hy); c.stroke();
    }
    glowAt(c, COL.ice, this.o.x, this.o.y, 60 * k, a);                                    // muzzle glow
    if (this.grow >= 1) {                                                                 // frost snowflake at the impact
      const s = easeOut(clamp((this.t - 0.18) / 0.3, 0, 1)), L = 70 * k * s, rot = this.t * 0.6;
      c.strokeStyle = `rgba(${COL.ice},${a})`; c.lineWidth = 2.5 * k;
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const an = rot + (i * TAU) / 6, cx = Math.cos(an), cy = Math.sin(an);
        c.moveTo(this.end.x, this.end.y); c.lineTo(this.end.x + cx * L, this.end.y + cy * L);
        for (const f of [0.5, 0.75]) {                                                    // side branches
          const bx = this.end.x + cx * L * f, by = this.end.y + cy * L * f;
          for (const s2 of [-1, 1]) { const ba = an + s2 * 0.7; c.moveTo(bx, by); c.lineTo(bx + Math.cos(ba) * L * 0.25, by + Math.sin(ba) * L * 0.25); }
        }
      }
      c.stroke(); glowAt(c, COL.cyan, this.end.x, this.end.y, 80 * k * s, a * 0.7);
    }
    c.globalAlpha = 1;
  }
}

/* 🫶 Heart storm: a beating heart between your hands and hearts floating upward */
const HEART = new Path2D('M 0 0.9 C -1.4 -0.1 -0.9 -1.1 0 -0.5 C 0.9 -1.1 1.4 -0.1 0 0.9 Z');   // unit heart shape
class HeartBurst {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.dur = 2.8; this.c = { ...d.palm }; this.hearts = []; this.acc = 0;
    this.R = clamp((d.span || 200 * m.k) * 0.4, 60 * m.k, m.h * 0.28);
    m.sound.play(p.sound); m.flash(0.12, COL.pink);
    m.particles.burst(this.c.x, this.c.y, 50, { speed: [100, 500], life: [0.5, 1.2], size: [5, 12], color: [COL.pink, COL.white, COL.red] });
  }
  update(dt) {
    this.t += dt; const k = this.m.k;
    if (this.t < 1.6) {
      this.acc += dt * 28;
      while (this.acc >= 1) {
        this.acc--;
        this.hearts.push({ x: this.c.x + rand(-1, 1) * this.R * 1.4, y: this.c.y + rand(-0.4, 0.4) * this.R, vx: rand(-40, 40) * k, vy: -rand(80, 220) * k,
          size: rand(10, 30) * k, rot: rand(-0.5, 0.5), vr: rand(-1, 1), age: 0, life: rand(1.2, 2.2), ph: rand(0, TAU), col: ['#ff5aa0', '#ff2a6d', '#ff8fc0', '#ffffff'][(Math.random() * 4) | 0] });
      }
    }
    for (const h of this.hearts) { h.age += dt; h.x += (h.vx + Math.sin(h.age * 4 + h.ph) * 40 * k) * dt; h.y += h.vy * dt; h.rot += h.vr * dt; }
    this.hearts = this.hearts.filter((h) => h.age < h.life);
    return this.t < this.dur;
  }
  draw(c) {
    const { x, y } = this.c, R = this.R, k = this.m.k;
    const intro = easeOutBack(clamp(this.t / 0.4, 0, 1)), fade = this.t > 2.0 ? 1 - (this.t - 2.0) / 0.8 : 1;
    const beat = 1 + 0.1 * Math.sin(this.t * 9), s = R * 0.8 * intro * beat;
    c.globalCompositeOperation = 'lighter'; glowAt(c, COL.pink, x, y, R * 2 * intro, 0.5 * fade);
    c.globalCompositeOperation = 'source-over';
    c.save(); c.translate(x, y); c.scale(s, s); c.globalAlpha = clamp(fade, 0, 1) * 0.9;
    c.fillStyle = '#ff3d81'; c.fill(HEART); c.lineWidth = 0.05; c.strokeStyle = '#fff'; c.stroke(HEART); c.restore();
    for (const h of this.hearts) {
      c.save(); c.translate(h.x, h.y); c.rotate(h.rot); c.scale(h.size, h.size);
      c.globalAlpha = clamp(1 - h.age / h.life, 0, 1) * 0.95; c.fillStyle = h.col; c.fill(HEART); c.restore();
    }
    c.globalAlpha = 1;
  }
}

/* ✍️ Laser bullets: three-round burst from the index fingertip along the finger direction */
class LaserBullet {
  constructor(m, d, p) {
    this.m = m; this.t = 0; this.o = { ...d.index }; this.aim = { ...d.aim };
    this.end = rayToEdge(this.o, this.aim, m.w, m.h, 10 * m.k);
    this.L = Math.hypot(this.end.x - this.o.x, this.end.y - this.o.y); this.speed = 3200 * m.k;
    this.shots = [0, 0.14, 0.28].map((t0) => ({ t0, fired: false, hit: false }));
    this.dur = 0.28 + this.L / this.speed + 0.5; m.sound.play(p.sound);
  }
  update(dt) {
    this.t += dt; const m = this.m;
    for (const s of this.shots) {
      if (!s.fired && this.t >= s.t0) {                                             // muzzle flash
        s.fired = true; m.particles.burst(this.o.x, this.o.y, 12, { speed: [100, 500], life: [0.15, 0.35], size: [4, 9], color: [COL.red, COL.white, COL.orange], angle: Math.atan2(this.aim.y, this.aim.x), spread: 0.6 });
        m.addShake(3);
      }
      if (s.fired && !s.hit && (this.t - s.t0) * this.speed >= this.L) {           // impact
        s.hit = true; m.particles.burst(this.end.x, this.end.y, 30, { speed: [100, 700], life: [0.2, 0.6], size: [4, 10], color: [COL.red, COL.orange, COL.white] });
        m.addShake(5);
      }
    }
    return this.t < this.dur;
  }
  draw(c) {
    const k = this.m.k; c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
    const at = (d) => ({ x: this.o.x + this.aim.x * d, y: this.o.y + this.aim.y * d });
    for (const s of this.shots) {
      if (!s.fired) continue;
      const d = (this.t - s.t0) * this.speed;
      if (d < this.L + 220 * k) {
        const head = at(Math.min(d, this.L)), tail = at(Math.max(0, Math.min(d, this.L) - 220 * k));
        for (const [w, col, al] of [[14 * k, COL.red, 0.3], [6 * k, COL.orange, 0.7], [2.5 * k, COL.white, 1]]) {
          c.globalAlpha = al; c.strokeStyle = `rgb(${col})`; c.lineWidth = w;
          c.beginPath(); c.moveTo(tail.x, tail.y); c.lineTo(head.x, head.y); c.stroke();
        }
        glowAt(c, COL.red, head.x, head.y, 22 * k, 1);
      }
      if (s.hit) {                                                                   // impact ring
        const age = this.t - (s.t0 + this.L / this.speed);
        if (age < 0.4) { c.globalAlpha = 1 - age / 0.4; c.strokeStyle = `rgb(${COL.orange})`; c.lineWidth = 4 * k;
          c.beginPath(); c.arc(this.end.x, this.end.y, 20 * k + age * 400 * k, 0, TAU); c.stroke(); }
      }
    }
    c.globalAlpha = 1;
  }
}
/* 🖐️🖐️ Energy shield: a sustained hex-grid dome between both palms. It follows your hands while held and fades out when released. */
class EnergyShield {
  constructor(m, d, p) {
    this.m = m; this.p = p; this.t = 0; this.idle = 0; this.dying = 0; this.d = d;
    this.R = 60 * m.k; this.c = { ...d.palm };
    this.sustainKey = p.effect;                       // lets the manager find/refresh this instance
    m.sound.loopStart(p.sound); m.flash(0.15, COL.cyan);
  }
  feed(d) { this.d = d; this.idle = 0; }              // called every frame while both palms are open
  update(dt) {
    this.t += dt; this.idle += dt;
    const k = this.m.k, f = Math.min(1, dt * 10);     // smoothing factor: dome glides after the hands
    this.R = lerp(this.R, clamp(this.d.span * 0.62, 80 * k, Math.min(this.m.w, this.m.h) * 0.48), f);
    this.c.x = lerp(this.c.x, this.d.palm.x, f); this.c.y = lerp(this.c.y, this.d.palm.y, f);
    this.dying = this.idle > 0.2 ? this.dying + dt : 0;         // no update for 200 ms → start fading out
    if (!this.dying) {                                          // sparks crawling off the rim
      const a = rand(0, TAU);
      this.m.particles.emit({ x: this.c.x + Math.cos(a) * this.R, y: this.c.y + Math.sin(a) * this.R, vx: rand(-40, 40), vy: rand(-40, 40), life: 0.5, size: 8 * k, color: COL.cyan });
    }
    return this.dying < 0.3;
  }
  dispose() { this.m.sound.loopStop(this.p.sound); }             // stop the hum
  draw(c) {
    const { x: cx, y: cy } = this.c, R = this.R, k = this.m.k, hs = R / 4.5;
    const alpha = clamp(this.t / 0.25, 0, 1) * (1 - this.dying / 0.3);
    c.globalCompositeOperation = 'lighter'; c.globalAlpha = alpha;
    const g = c.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
    g.addColorStop(0, 'rgba(0,140,255,.02)'); g.addColorStop(0.8, 'rgba(0,170,255,.18)'); g.addColorStop(1, 'rgba(120,230,255,.45)');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill();

    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.clip(); c.lineWidth = 1.6 * k;   // hex grid clipped to the dome
    for (let q = -8; q <= 8; q++) for (let r = -8; r <= 8; r++) {
      const hx = cx + hs * 1.5 * q, hy = cy + hs * 1.732 * (r + q / 2), dd = Math.hypot(hx - cx, hy - cy);
      if (dd > R + hs) continue;
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 3 - dd * 0.02 + q * 0.3);                // shimmer wave
      c.strokeStyle = `rgba(90,220,255,${0.12 + 0.5 * pulse * (dd / R)})`; c.beginPath();
      for (let i = 0; i < 6; i++) { const an = (i * Math.PI) / 3; c.lineTo(hx + Math.cos(an) * hs * 0.94, hy + Math.sin(an) * hs * 0.94); }
      c.closePath(); c.stroke();
    }
    c.restore();

    c.strokeStyle = 'rgba(0,200,255,.8)'; c.lineWidth = 7 * k; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.stroke();   // rim
    c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 2 * k; c.stroke();
    const s = this.t * 2; c.lineWidth = 5 * k; c.beginPath(); c.arc(cx, cy, R, s, s + 1.1); c.stroke();               // sweeping highlight
    c.globalAlpha = 1;
  }
}

// Effect name in powers.json → class. Add your own here.
const REGISTRY = {
  web: WebShot, repulsor: Repulsor, hulkSmash: HulkSmash, thorLightning: ThorLightning, portal: Portal,
  shieldThrow: ShieldThrow, fireball: Fireball, iceBeam: IceBeam, heartBurst: HeartBurst, laserBullet: LaserBullet,energyShield:EnergyShield,
};

// =============================== MANAGER ===============================
export class EffectsManager {
  constructor(canvas, sound, S) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.sound = sound; this.S = S;
    this.particles = new ParticleSystem(1200);
    this.effects = [];this.sustained = new Map(); this.shake = 0; this.flashA = 0; this.flashCol = COL.white;
    this.resize(canvas.width, canvas.height);
  }
  resize(w, h) { this.canvas.width = w; this.canvas.height = h; this.w = w; this.h = h; this.k = w / 1280; }   // k scales sizes with resolution
  addShake(v) { if (this.S.shake !== false) this.shake = Math.max(this.shake, v); }
  flash(a, col) { this.flashA = Math.max(this.flashA, a); this.flashCol = col; }
  trigger(name, anchors, power) { const C = REGISTRY[name]; if (C) this.effects.push(new C(this, anchors, power)); }

    /** For effects that live while a gesture is held: create once, then refresh it every frame. */
  sustain(name, anchors, power) {
    const e = this.sustained.get(name);
    if (e) return e.feed(anchors);
    const C = REGISTRY[name]; if (!C) return;
    const n = new C(this, anchors, power); this.sustained.set(name, n); this.effects.push(n);
  }

  update(dt) {
    const alive = [];
    for (const e of this.effects) {
      if (e.update(dt) === false) { e.dispose?.(); if (e.sustainKey) this.sustained.delete(e.sustainKey); }   // clean up hum + registry
      else alive.push(e);
    }
    this.effects = alive;
    this.particles.update(dt);
    this.shake *= Math.pow(0.001, dt); if (this.shake < 0.3) this.shake = 0;
    this.flashA = Math.max(0, this.flashA - dt * 2.5);
  }
  /** Clears the canvas, lets main draw the hand landmarks, then draws all VFX on top. */
  draw(underlay) {
    const c = this.ctx; c.clearRect(0, 0, this.w, this.h);
    underlay?.(c);
    for (const e of this.effects) { c.save(); e.draw(c); c.restore(); }
    this.particles.draw(c);
    if (this.flashA > 0) { c.fillStyle = `rgba(${this.flashCol},${this.flashA})`; c.fillRect(0, 0, this.w, this.h); }
  }
}