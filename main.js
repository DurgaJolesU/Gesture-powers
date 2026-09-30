// main.js: wires camera → MediaPipe → gestures → effects, plus UI, settings and graceful fallbacks.

import { Camera } from './camera.js';
import { GestureTracker, HandSmoother, analyzeHand, HAND_CONNECTIONS } from './gesture.js';
import { EffectsManager } from './effects.js';
import { SoundBank } from './sound.js';
import { $, esc, FpsMeter, loadPrefs, savePrefs, clearPrefs, measureBrightness, isMobile } from './utils.js';

const video = $('video'), canvas = $('overlay'), viewport = $('viewport'), stage = $('stage');
const camera = new Camera(video), sound = new SoundBank();
const renderFps = new FpsMeter(), aiFps = new FpsMeter();
const QUALITY = { low: 500, medium: 1200, high: 2400 };                     // particle caps

let config, tracker, effects, landmarker = null, smoother;
const S = {};                                                              // effective settings (JSON defaults + saved prefs)
let hands = [], ghost = [];                                                // current hands / last hands (fade-out on loss)
let lastSeen = 0, everSeen = false, lastVideoTime = -1, facing = 'user', busy = false, soundReady = null, lowFpsCount = 0, nowMs = 0;

const setStatus = (t) => ($('status').textContent = t);
const setHint = (t) => { const h = $('hint'); if (h.textContent !== t) h.textContent = t; };

// ------------------------------------------------------------------ boot
async function boot() {
  try { config = await (await fetch('powers.json')).json(); }
  catch { setStatus('Open with a local server (e.g. VS Code Live Server)'); return; }

  // Settings = JSON defaults, overridden by whatever the user saved last time
  const prefs = loadPrefs();
  Object.assign(S, config.settings, { showLandmarks: true, showSkeleton: true, sound: true, shake: true, mirror: true }, prefs.settings || {});
  for (const [id, p] of Object.entries(config.powers)) if (prefs.enabled && id in prefs.enabled) p.enabled = prefs.enabled[id];

  tracker = new GestureTracker(S, config.powers);
  smoother = new HandSmoother(S.landmarkSmoothing);
  effects = new EffectsManager(canvas, sound, S);
  effects.resize(1280, 720); applyQuality();
  sound.setVolume(S.masterVolume); sound.setMuted(!S.sound);
  camera.onEnded = () => { stopCamera(); setStatus('Camera disconnected'); };

  buildPowerList(); bindSettings(); wireUI(); updateConf({ display: { id: null, value: 0 }, hasHands: false });
  $('confTick').style.left = S.minConfidence * 100 + '%';
  requestAnimationFrame(loop);
}

const applyQuality = () => (effects.particles.max = QUALITY[S.quality] ?? 1200);
function persist() {
  const keys = ['minConfidence', 'holdFrames', 'masterVolume', 'quality', 'showLandmarks', 'showSkeleton', 'sound', 'shake', 'mirror'];
  savePrefs({ settings: Object.fromEntries(keys.map((k) => [k, S[k]])), enabled: Object.fromEntries(Object.entries(config.powers).map(([id, p]) => [id, p.enabled !== false])) });
}
const ensureSound = () => (soundReady ??= sound.load(Object.values(config.powers).map((p) => p.sound), S.useSoundFiles));

// ------------------------------------------------------------------ MediaPipe
async function ensureLandmarker() {
  if (landmarker) return;
  setStatus('Loading AI model…');
  const { FilesetResolver, HandLandmarker } = await import(S.visionBundleUrl);
  const fileset = await FilesetResolver.forVisionTasks(S.wasmPath);
  const make = (delegate) => HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: S.modelPath, delegate }, runningMode: 'VIDEO', numHands: S.maxHands,
    minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,   // slightly lenient = better in poor light
  });
  try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); }               // GPU first, CPU fallback
}

// ------------------------------------------------------------------ camera on/off
async function startCamera() {
  if (busy) return; busy = true;
  try {
    if ((await Camera.permission()) === 'denied') { setStatus('Camera blocked. Allow it in the address bar, then press Start'); return; }
    setStatus('Starting camera…');
    await ensureSound();                                           // audio unlock must happen inside the click
    const { width, height } = await camera.start(facing);
    canvas.width = width; canvas.height = height; effects.resize(width, height);
    viewport.style.setProperty('--ar', width / height);
    applyMirror();
    $('placeholder').hidden = true; $('btnCam').textContent = 'Camera off'; $('btnCam').classList.add('active');
    lastSeen = performance.now(); everSeen = false;
    await ensureLandmarker(); setStatus('Tracking');
  } catch (err) { camera.stop(); setStatus(Camera.describeError(err)); }
  finally { busy = false; }
}
function stopCamera() {
  camera.stop(); hands = []; ghost = []; tracker.reset(); smoother.reset(); lastVideoTime = -1;
  $('placeholder').hidden = false; $('btnCam').textContent = 'Camera on'; $('btnCam').classList.remove('active');
  setHint(''); setStatus('Camera off'); updateConf({ display: { id: null, value: 0 }, hasHands: false });
}
const toggleCamera = () => (camera.isOn ? stopCamera() : startCamera());
async function flipCamera() { facing = facing === 'user' ? 'environment' : 'user'; if (camera.isOn) { stopCamera(); await startCamera(); } else applyMirror(); }
const applyMirror = () => viewport.classList.toggle('mirror', facing === 'user' && S.mirror);

// ------------------------------------------------------------------ full screen (CSS fallback for iPhone Safari)
async function toggleFullscreen() {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  try {
    if (fsEl) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (stage.requestFullscreen || stage.webkitRequestFullscreen) await (stage.requestFullscreen || stage.webkitRequestFullscreen).call(stage);
    else stage.classList.toggle('fs');
  } catch { stage.classList.toggle('fs'); }
}
['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) =>
  document.addEventListener(ev, () => stage.classList.toggle('fs', !!(document.fullscreenElement || document.webkitFullscreenElement))));

// ------------------------------------------------------------------ detection (runs once per NEW video frame)
function detect(now) {
  let res;
  try { res = landmarker.detectForVideo(video, now); } catch { return; }    // never let one bad frame kill the loop
  const lms = smoother.smooth(res.landmarks || []);                          // landmark jitter reduction
  const hd = res.handedness || res.handednesses || [];
  hands = lms.map((lm, i) => analyzeHand(lm, canvas.width, canvas.height, hd[i]?.[0]?.score ?? 0.95, config.powers));
  if (hands.length) { lastSeen = now; everSeen = true; ghost = hands; }
  const out = tracker.update(hands, now);                                    // empty hands → confidence decays gracefully
  updateConf(out);
  out.events.forEach(fire);
}
function fire(ev) {
  const p = config.powers[ev.id];
  if (ev.mode === 'sustain') {                     // held gesture: refresh the effect every frame
    effects.sustain(p.effect, ev.anchors, p);
    if (ev.first) { showBanner(p); flashCard(ev.id); }
    return;
  }
  effects.trigger(p.effect, ev.anchors, p);        // one-shot gesture
  showBanner(p); flashCard(ev.id);
}

// ------------------------------------------------------------------ drawing the 21 landmarks + skeleton
function drawHands(c) {
  if (!S.showLandmarks && !S.showSkeleton) return;
  const lost = !hands.length;
  const list = lost ? (nowMs - lastSeen < 250 ? ghost : []) : hands;        // hold + fade the last pose for 250 ms after a loss
  const fade = lost ? 1 - (nowMs - lastSeen) / 250 : 1;
  const k = canvas.width / 1280;
  c.lineCap = 'round'; c.globalCompositeOperation = 'lighter';
  for (const h of list) {
    const hot = h.best.conf >= S.minConfidence, P = h.points, line = hot ? '255,42,77' : '0,212,255';   // hand glows red on a valid gesture
    if (S.showSkeleton) {
      c.strokeStyle = `rgba(${line},${0.3 * fade})`; c.lineWidth = 9 * k; c.beginPath();
      HAND_CONNECTIONS.forEach(([a, b]) => { c.moveTo(P[a].x, P[a].y); c.lineTo(P[b].x, P[b].y); }); c.stroke();
      c.strokeStyle = `rgba(${line},${0.95 * fade})`; c.lineWidth = 2.5 * k; c.beginPath();
      HAND_CONNECTIONS.forEach(([a, b]) => { c.moveTo(P[a].x, P[a].y); c.lineTo(P[b].x, P[b].y); }); c.stroke();
    }
    if (S.showLandmarks) {
      c.globalAlpha = fade;
      P.forEach((q, i) => {
        const tip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        c.fillStyle = tip ? '#fff' : hot ? '#00d4ff' : '#ff2a4d';
        c.beginPath(); c.arc(q.x, q.y, (tip ? 6 : 4) * k, 0, Math.PI * 2); c.fill();
      });
      c.globalAlpha = 1;
    }
  }
  c.globalCompositeOperation = 'source-over';
}

// ------------------------------------------------------------------ HUD / UI
function updateConf(out) {
  const p = config.powers[out.display.id], pct = Math.round(out.display.value * 100), ok = out.display.value >= S.minConfidence;
  $('confName').textContent = !out.hasHands && !ok ? 'Show a hand' : p ? `${p.emoji} ${p.gesture}${ok ? '' : ' (detecting…)'}` : 'Detecting…';
  $('confPct').textContent = (out.hasHands ? pct : 0) + '%';
  $('confBar').style.width = (out.hasHands ? pct : 0) + '%';
  $('confBar').classList.toggle('hot', ok);
}
let bannerTimer;
function showBanner(p) {
  const b = $('banner'); b.textContent = `${p.emoji} ${p.name}`; b.style.setProperty('--c', p.color);
  b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => b.classList.remove('show'), 1400);
}
function flashCard(id) {
  const el = document.querySelector(`.power[data-id="${id}"]`); if (!el) return;
  el.classList.remove('fired'); void el.offsetWidth; el.classList.add('fired');
}

/** Lost-hand and lighting guidance (checked twice a second). */
function updateHint(now) {
  if (!camera.isOn || !landmarker) return setHint('');
  const b = measureBrightness(video);
  if (b < 45) setHint('Low light: face a lamp or window');
  else if (b > 225) setHint('Too bright: reduce glare or backlight');
  else if (!hands.length && now - lastSeen > 2000) setHint(everSeen ? 'Hand lost: bring it back into view' : `Show your hand ${isMobile ? '' : '(30–80 cm from the camera) '}with the palm visible`);
  else setHint('');
}

// ------------------------------------------------------------------ power panel (from powers.json)
function buildPowerList() {
  const ul = $('powerList');
  for (const [id, p] of Object.entries(config.powers)) {
    const li = document.createElement('li');
    li.className = 'power' + (p.enabled === false ? ' off' : ''); li.dataset.id = id; li.style.setProperty('--c', p.color);
    li.innerHTML = `<span class="p-emoji">${esc(p.emoji)}</span>
      <div class="p-info"><b>${esc(p.name)}</b><small>${esc(p.gesture)} · ${esc(p.hero)}</small></div>
      <button class="p-test" title="Preview" aria-label="Preview ${esc(p.name)}">▶</button>
      <label class="switch"><input type="checkbox" ${p.enabled === false ? '' : 'checked'} aria-label="Enable ${esc(p.name)}"><span></span></label>`;
    li.querySelector('input').addEventListener('change', (e) => { p.enabled = e.target.checked; li.classList.toggle('off', !p.enabled); persist(); });
    li.querySelector('.p-test').addEventListener('click', () => preview(id));
    ul.appendChild(li);
  }
}

/** Fake hand so every power can be previewed without a camera. */
function demoAnchors() {
  const W = canvas.width, H = canvas.height, s = 110 * (W / 1280), palm = { x: W * 0.5, y: H * 0.62 };
  return { palm, wrist: { x: palm.x, y: palm.y + s }, size: s, span: W * 0.3, dir: { x: 0, y: -1 }, aim: { x: 0.35, y: -0.94 },
    thumb: { x: palm.x - s * 0.5, y: palm.y - s * 0.6 }, index: { x: W * 0.5, y: H * 0.5 }, middle: { x: palm.x + s * 0.2, y: palm.y - s * 1.6 } };
}
async function preview(id) {
  const p = config.powers[id]; await ensureSound(); const a = demoAnchors();
  showBanner(p); flashCard(id);
  if (p.mode === 'sustain') {                      // keep feeding the effect so it stays alive during the preview
    let n = 0; const iv = setInterval(() => { effects.sustain(p.effect, a, p); if (++n > 50) clearInterval(iv); }, 50);
  } else effects.trigger(p.effect, a, p);
}
// ------------------------------------------------------------------ settings panel
function bindSettings() {
  const sync = () => {
    $('sConf').value = Math.round(S.minConfidence * 100); $('oConf').textContent = Math.round(S.minConfidence * 100) + '%';
    $('sHold').value = S.holdFrames; $('oHold').textContent = S.holdFrames;
    $('sVol').value = Math.round(S.masterVolume * 100); $('oVol').textContent = Math.round(S.masterVolume * 100) + '%';
    $('sQuality').value = S.quality; $('cLm').checked = S.showLandmarks; $('cSkel').checked = S.showSkeleton;
    $('cSnd').checked = S.sound; $('cShake').checked = S.shake; $('cMirror').checked = S.mirror;
    $('confTick').style.left = S.minConfidence * 100 + '%';
  };
  const on = (id, ev, fn) => $(id).addEventListener(ev, () => { fn($(id)); sync(); persist(); });
  on('sConf', 'input', (e) => (S.minConfidence = e.value / 100));
  on('sHold', 'input', (e) => (S.holdFrames = +e.value));
  on('sVol', 'input', (e) => { S.masterVolume = e.value / 100; sound.setVolume(S.masterVolume); });
  on('sQuality', 'change', (e) => { S.quality = e.value; applyQuality(); });
  on('cLm', 'change', (e) => (S.showLandmarks = e.checked));
  on('cSkel', 'change', (e) => (S.showSkeleton = e.checked));
  on('cSnd', 'change', (e) => { S.sound = e.checked; sound.setMuted(!S.sound); });
  on('cShake', 'change', (e) => (S.shake = e.checked));
  on('cMirror', 'change', (e) => { S.mirror = e.checked; applyMirror(); });
  $('btnReset').onclick = () => { clearPrefs(); location.reload(); };
  sync(); S._sync = sync;
}

function wireUI() {
  $('btnStart').onclick = $('btnCam').onclick = toggleCamera;
  $('btnFlip').onclick = flipCamera; $('btnFs').onclick = toggleFullscreen;
  addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT'].includes(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'c') toggleCamera(); else if (k === 'f') toggleFullscreen(); else if (k === 'm') { $('cSnd').click(); }
  });
}

// ------------------------------------------------------------------ main loop
let lastFrame = performance.now(), lastHint = 0;
function loop(now) {
  requestAnimationFrame(loop);
  nowMs = now;
  const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;

  // Run the AI only when the camera delivered a NEW frame (saves CPU/GPU, keeps FPS high)
  if (camera.isOn && landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime; detect(now); aiFps.tick(now);
  }
  effects.update(dt);
  effects.draw(drawHands);

  const s = effects.shake;                                                   // screen shake
  viewport.style.transform = s ? `translate(${(Math.random() - 0.5) * s}px,${(Math.random() - 0.5) * s}px)` : '';

  if (renderFps.tick(now)) {
    $('fps').textContent = renderFps.value; $('aiFps').textContent = camera.isOn ? aiFps.value : '--';
    // Adaptive quality: sustained low FPS → shrink the particle budget so the app stays smooth
    if (camera.isOn && renderFps.value < 22) { if (++lowFpsCount >= 4) { effects.particles.max = Math.max(300, Math.floor(effects.particles.max * 0.75)); lowFpsCount = 0; } }
    else lowFpsCount = 0;
  }
  if (now - lastHint > 500) { lastHint = now; updateHint(now); }
}

boot();