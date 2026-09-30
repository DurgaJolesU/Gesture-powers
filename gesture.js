// gesture.js: 21 landmarks → gesture scores.
// Technique: (1) measure how "extended" each finger is (0 curled … 1 straight) plus a few relations
// (pinch, finger crossing, heart shape); (2) compare those measurements with the templates in powers.json;
// (3) smooth and time the result in GestureTracker so effects fire once, cleanly.

import { dist, ramp, cosAng } from './utils.js';

export const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17],
];

// MediaPipe landmark indices [MCP, PIP, DIP, TIP] for each non-thumb finger
const FINGERS = { index: [5,6,7,8], middle: [9,10,11,12], ring: [13,14,15,16], pinky: [17,18,19,20] };

/** 0..1 extension for one finger: tip-to-wrist distance ratio + straightness of the PIP joint. */
function fingerExtension(P, [mcp, pip, , tip]) {
  const ratio = dist(P[tip], P[0]) / (dist(P[mcp], P[0]) || 1);
  const straight = cosAng(P[mcp], P[pip], P[pip], P[tip]);       // ≈1 straight, <0.2 curled
  return 0.5 * ramp(ratio, 1.05, 1.55) + 0.5 * ramp(straight, 0.15, 0.75);
}

/**
 * Are index and middle finger crossed (🤞)? Extend the two finger lines (knuckle→tip) and see whether they
 * intersect somewhere along the fingers. Spread fingers diverge and parallel fingers never meet.
 */
function crossedScore(P) {
  const a = P[5], b = P[8], c = P[9], d = P[12];
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const rxs = r.x * s.y - r.y * s.x;
  const sin = Math.abs(rxs) / ((Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y)) || 1);
  if (sin < 0.03) return 0;                                       // parallel
  const qp = { x: c.x - a.x, y: c.y - a.y };
  const t = (qp.x * s.y - qp.y * s.x) / rxs;                      // intersection position along index (0 = knuckle, 1 = tip)
  const u = (qp.x * r.y - qp.y * r.x) / rxs;                      // …and along middle
  const inside = (v) => Math.min(ramp(v, 0.15, 0.35), ramp(1.12 - v, 0, 0.12));
  return Math.min(inside(t), inside(u)) * ramp(sin, 0.04, 0.12);
}

/** All single-hand measurements (each 0..1). Template keys refer to these names. */
function measureHand(P) {
  const palm = dist(P[0], P[9]) || 1;                              // wrist→middle knuckle = scale unit (distance-independent)
  const f = {};
  for (const [name, idx] of Object.entries(FINGERS)) f[name] = fingerExtension(P, idx);
  f.thumb = 0.65 * ramp(dist(P[4], P[5]) / palm, 0.55, 0.9)        // thumb tip far from index knuckle…
          + 0.35 * ramp(cosAng(P[2], P[3], P[3], P[4]), 0.5, 0.9); // …and thumb straight
  f.pinch = ramp(0.5 - dist(P[4], P[8]) / palm, 0, 0.3);           // thumb tip touching index tip
  f.up = ramp((P[0].y - P[4].y) / palm, 0.3, 0.8);                 // thumb tip above wrist

  // How do index and middle finger relate? apart (✌️) / together (gun) / crossed (🤞)
  const dx = P[9].x - P[0].x, dy = P[9].y - P[0].y, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
  const side = (p) => (p.x - P[0].x) * -uy + (p.y - P[0].y) * ux;  // position across the hand
  const gap = Math.abs(side(P[8]) - side(P[12])) / palm;
  f.crossed = crossedScore(P);
  f.apart = ramp(gap, 0.28, 0.48) * (1 - f.crossed);
  f.together = ramp(0.42 - gap, 0, 0.2) * (1 - f.crossed);
  return { f, palm };
}

/** Two-hand measurements for the heart pose (thumb tips meet, index tips meet, gap between the pairs). */
/** Two-hand measurements: heart pose + "both palms open" (energy shield). */
function measurePair(A, B) {
  const P = A.points, Q = B.points, pal = (A.anchors.size + B.anchors.size) / 2 || 1;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const mt = mid(P[4], Q[4]), mi = mid(P[8], Q[8]);
  const open = (h) => (h.f.index + h.f.middle + h.f.ring + h.f.pinky) / 4;   // mean finger extension of one hand
  return {
    heartThumbs: ramp(0.65 - dist(P[4], Q[4]) / pal, 0, 0.35),
    heartIndex: ramp(0.65 - dist(P[8], Q[8]) / pal, 0, 0.35),
    heartHole: ramp(dist(mt, mi) / pal, 0.35, 0.8),
    heartUp: ramp((mt.y - mi.y) / pal, -0.1, 0.3),
    bothOpen: ramp(Math.min(open(A), open(B)), 0.3, 0.92),                    // BOTH hands must be open
  };
}

/** Template score: weighted mean of (1 - |measured - target|). Template value = target or [target, weight]. */
function score(f, tpl) {
  let sum = 0, wsum = 0;
  for (const [key, v] of Object.entries(tpl)) {
    const [target, w] = Array.isArray(v) ? v : [v, 1];
    if (f[key] === undefined) continue;
    sum += (1 - Math.abs(f[key] - target)) * w; wsum += w;
  }
  return wsum ? sum / wsum : 0;
}

/**
 * Analyse one hand.
 * @param lm normalized MediaPipe landmarks; w,h video size; handScore MediaPipe's own confidence;
 * @param defs the "powers" object from powers.json
 */
export function analyzeHand(lm, w, h, handScore = 0.95, defs = {}) {
  const P = lm.map((p) => ({ x: p.x * w, y: p.y * h }));          // pixel space so aspect ratio can't skew distances
  const { f, palm } = measureHand(P);
  const penalty = Math.min(1, 0.5 + handScore * 0.55);             // unsure detections lose confidence
  const scores = {};
  let best = { id: null, conf: 0 };
  for (const [id, d] of Object.entries(defs)) {
    if (d.enabled === false || d.hands === 2 || !d.template) continue;   // disabled powers never compete
    scores[id] = score(f, d.template) * penalty;
    if (scores[id] > best.conf) best = { id, conf: scores[id] };
  }
  const cx = (P[0].x + P[5].x + P[9].x + P[13].x + P[17].x) / 5, cy = (P[0].y + P[5].y + P[9].y + P[13].y + P[17].y) / 5;
  const dx = P[9].x - P[0].x, dy = P[9].y - P[0].y, dl = Math.hypot(dx, dy) || 1;
  const ax = P[8].x - P[5].x, ay = P[8].y - P[5].y, al = Math.hypot(ax, ay) || 1;
  // Anchors: where effects should appear / which way they point
  const anchors = {
    palm: { x: cx, y: cy }, wrist: P[0], size: palm,
    dir: { x: dx / dl, y: dy / dl },       // wrist → fingers
    aim: { x: ax / al, y: ay / al },       // index finger direction
    thumb: P[4], index: P[8], middle: P[12],
  };
  return { scores, best, anchors, points: P, f };
}

function pairAnchors(A, B) {
  const a = A.anchors, b = B.anchors, mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  return { palm: mid(a.palm, b.palm), span: dist(a.palm, b.palm), size: (a.size + b.size) / 2,
           dir: { x: 0, y: -1 }, aim: { x: 0, y: -1 }, thumb: mid(a.thumb, b.thumb), index: mid(a.index, b.index) };
}

/** Reduces landmark jitter: exponential smoothing, matching hands between frames by wrist position. */
export class HandSmoother {
  constructor(alpha = 0.65) { this.alpha = alpha; this.prev = []; }
  reset() { this.prev = []; }
  smooth(list) {
    const out = [], used = new Set();
    for (const lm of list) {
      let bi = -1, bd = 0.15;
      this.prev.forEach((p, i) => { if (used.has(i)) return; const d = Math.hypot(p[0].x - lm[0].x, p[0].y - lm[0].y); if (d < bd) { bd = d; bi = i; } });
      if (bi >= 0) {
        used.add(bi); const p = this.prev[bi];
        out.push(lm.map((q, i) => ({ x: p[i].x + (q.x - p[i].x) * this.alpha, y: p[i].y + (q.y - p[i].y) * this.alpha, z: q.z })));
      } else out.push(lm.map((q) => ({ x: q.x, y: q.y, z: q.z })));
    }
    this.prev = out; return out;
  }
}

/** Decides WHEN a power fires: smoothing, minimum confidence, hold frames, cooldown, hysteresis. */
/** Decides WHEN a power fires: smoothing, minimum confidence, hold frames, cooldown, hysteresis, sustain. */
export class GestureTracker {
  constructor(S, powers) { this.S = S; this.powers = powers; this.reset(); }

  reset() {
    this.smooth = {}; this.stable = {}; this.lastFire = {}; this.active = null; this.armed = false;
    for (const id of Object.keys(this.powers)) { this.smooth[id] = 0; this.stable[id] = 0; }
  }

  update(hands, now) {
    const S = this.S, ids = Object.keys(this.powers), target = {}, src = {};
    ids.forEach((id) => (target[id] = 0));
    for (const h of hands) for (const id in h.scores) if (h.scores[id] > target[id]) { target[id] = h.scores[id]; src[id] = h.anchors; }

    // Two-hand gestures (heart, energy shield). A clear one suppresses single-hand gestures (no repulsor while shielding).
    if (hands.length >= 2) {
      const pm = measurePair(hands[0], hands[1]);
      let two = 0;
      for (const id of ids) {
        const d = this.powers[id];
        if (d.hands !== 2 || d.enabled === false || !d.template) continue;
        target[id] = score(pm, d.template); src[id] = pairAnchors(hands[0], hands[1]); two = Math.max(two, target[id]);
      }
      if (two > 0.75) for (const id of ids) if (this.powers[id].hands !== 2) target[id] = 0;
    }

    // Exponential smoothing removes single-frame flicker
    let bestId = null, bestVal = 0;
    for (const id of ids) {
      this.smooth[id] += (target[id] - this.smooth[id]) * S.smoothing;
      if (this.smooth[id] > bestVal) { bestVal = this.smooth[id]; bestId = id; }
    }
    for (const id of ids) if (id !== bestId || bestVal < S.minConfidence) this.stable[id] = 0;

    const events = [];
    const cur = this.active, pc = cur ? this.powers[cur] : null;

    // A) A held SUSTAIN power keeps streaming events; the 0.1 hysteresis stops brief dips from dropping it
    const keep = pc && pc.mode === 'sustain' && pc.enabled !== false && src[cur] &&
                 this.smooth[cur] >= S.minConfidence - 0.1 && (bestId === cur || bestVal < S.minConfidence);
    if (keep) {
      events.push({ id: cur, mode: 'sustain', anchors: src[cur], first: false, confidence: this.smooth[cur] });
    } else if (bestId && bestVal >= S.minConfidence) {
      // B) A new gesture must stay best for holdFrames frames
      this.stable[bestId]++;
      const p = this.powers[bestId];
      if (this.stable[bestId] >= S.holdFrames && p.enabled !== false && src[bestId]) {
        const isNew = this.active !== bestId;
        if (isNew) { this.active = bestId; this.armed = true; }
        if (p.mode === 'sustain') {
          events.push({ id: bestId, mode: 'sustain', anchors: src[bestId], first: isNew, confidence: bestVal });
        } else if (this.armed && now - (this.lastFire[bestId] ?? -1e9) >= (p.cooldownMs ?? 800)) {
          events.push({ id: bestId, mode: 'burst', anchors: src[bestId], first: true, confidence: bestVal });
          this.lastFire[bestId] = now;
          this.armed = !!p.repeat;                                   // once per gesture unless repeat:true
        }
      }
    } else if (bestVal < S.minConfidence - 0.1) this.active = null;  // gesture released

    return { events, display: { id: bestVal > 0.3 ? bestId : null, value: bestVal }, hasHands: hands.length > 0 };
  }
}