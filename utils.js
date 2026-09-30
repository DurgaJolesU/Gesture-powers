// utils.js: shared helpers (math, easing, FPS meter, saved settings, lighting check)

export const TAU = Math.PI * 2;
export const $ = (id) => document.getElementById(id);
export const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

// ---------- math ----------
export const rand = (a, b) => a + Math.random() * (b - a);
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Maps v from [lo..hi] to [0..1], clamped. Turns a raw measurement into a soft yes/no score. */
export const ramp = (v, lo, hi) => clamp01((v - lo) / (hi - lo));
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** Cosine of the angle between vectors a→b and c→d (1 = same direction). */
export const cosAng = (a, b, c, d) => {
  const ux = b.x - a.x, uy = b.y - a.y, vx = d.x - c.x, vy = d.y - c.y;
  return (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
};

// ---------- easing ----------
export const easeOut = (t) => 1 - (1 - t) * (1 - t);
export const easeIn = (t) => t * t;
export const easeOutBack = (u) => 1 + 2.70158 * Math.pow(u - 1, 3) + 1.70158 * Math.pow(u - 1, 2);

/** Where a ray from o along unit vector d leaves the w×h canvas. */
export function rayToEdge(o, d, w, h, margin = 0) {
  let t = Infinity;
  if (d.x > 1e-6) t = Math.min(t, (w - margin - o.x) / d.x); else if (d.x < -1e-6) t = Math.min(t, (margin - o.x) / d.x);
  if (d.y > 1e-6) t = Math.min(t, (h - margin - o.y) / d.y); else if (d.y < -1e-6) t = Math.min(t, (margin - o.y) / d.y);
  t = Math.max(0, t === Infinity ? 0 : t);
  return { x: o.x + d.x * t, y: o.y + d.y * t };
}

export const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// ---------- FPS meter ----------
export class FpsMeter {
  constructor() { this.n = 0; this.t = performance.now(); this.value = 0; }
  /** Call once per frame; returns true when `value` was refreshed (every 500 ms). */
  tick(now) {
    this.n++;
    if (now - this.t < 500) return false;
    this.value = Math.round((this.n * 1000) / (now - this.t)); this.n = 0; this.t = now; return true;
  }
}

// ---------- saved user preferences (localStorage; wrapped because it can be blocked) ----------
const KEY = 'gesturePowers.v2';
export const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
export const savePrefs = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ } };
export const clearPrefs = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } };

// ---------- lighting check: average brightness (0..255) of a tiny copy of the video frame ----------
let bctx = null;
export function measureBrightness(video) {
  if (!bctx) {
    const c = document.createElement('canvas'); c.width = 32; c.height = 18;
    bctx = c.getContext('2d', { willReadFrequently: true });
  }
  bctx.drawImage(video, 0, 0, 32, 18);
  const d = bctx.getImageData(0, 0, 32, 18).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return sum / (d.length / 4);
}