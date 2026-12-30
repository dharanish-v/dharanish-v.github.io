'use strict';
// Bring one word. No libraries, no storage, no network. The word lives in `me.word` and nowhere else.

const $ = (s) => document.querySelector(s);
const canvas = $('#world');
const c = canvas.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TAU = Math.PI * 2;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const noise = (x) => Math.sin(x * 1.7) * 0.5 + Math.sin(x * 3.1 + 1.3) * 0.3 + Math.sin(x * 7.3 + 4.1) * 0.2;

let W = 1, H = 1, U = 1, t = 0;
function resize() {
  const d = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight; U = clamp(Math.min(W / 1000, H / 700), 0.62, 1.25);
  canvas.width = W * d; canvas.height = H * d;
  c.setTransform(d, 0, 0, d, 0, 0);
}
addEventListener('resize', () => { resize(); placeOrbs(); });
resize();

// ---------- the visitor ----------
const fresh = () => ({ word: '', letters: [], kept: false, waited: 0, breaths: 0, stuck: 0, fakes: 0, read: 0, hides: 0, up: null, played: new Set() });
let me = fresh();
const born = performance.now();
const TINTS = ['#ff9d8a', '#ffd9a0', '#ffb3d1', '#c9f7d8', '#bfe3ff', '#ffc2a1'];
let tint = TINTS[0];
let glow = makeGlow(tint);
function makeGlow(colour) {
  const g = document.createElement('canvas'); g.width = g.height = 256;
  const x = g.getContext('2d'), r = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, colour); r.addColorStop(0.18, colour + 'aa'); r.addColorStop(0.5, colour + '33'); r.addColorStop(1, colour + '00');
  x.fillStyle = r; x.fillRect(0, 0, 256, 256);
  return g;
}
function takeWord(text) {
  me.word = text; me.kept = !text;
  me.letters = text ? [...text] : ['•', '•', '•', '•'];
  const sum = me.letters.reduce((a, l) => a + l.codePointAt(0), 0);
  tint = TINTS[sum % TINTS.length]; glow = makeGlow(tint);
}
takeWord('');

// ---------- one control: hold ----------
let hold = false;
const onHold = new Set();
function press(on) { if (on === hold) return; hold = on; for (const f of onHold) f(on); }
canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); canvas.setPointerCapture?.(e.pointerId); press(true); });
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => press(false));
addEventListener('blur', () => press(false));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.target.closest('button,input,a')) { e.preventDefault(); if (!e.repeat) press(true); }
});
addEventListener('keyup', (e) => { if (e.code === 'Space') press(false); });

// ---------- sound, made here from the word ----------
let ac = null, out, echo, pads = [];
let muted = true;
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17];
const pitch = (i) => 196 * 2 ** (SCALE[me.letters[i % me.letters.length].codePointAt(0) % SCALE.length] / 12);
function wakeSound() {
  if (ac) { ac.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ac = new AC();
  out = ac.createGain(); out.gain.value = 0.55;
  const lim = ac.createDynamicsCompressor(); out.connect(lim).connect(ac.destination);
  echo = ac.createDelay(1); echo.delayTime.value = 0.42;
  const back = ac.createGain(); back.gain.value = 0.42;
  echo.connect(back).connect(echo); echo.connect(out);
}
function setSound(on) {
  muted = !on;
  if (on) wakeSound();
  if (ac) out.gain.setTargetAtTime(on ? 0.55 : 0, ac.currentTime, 0.1);
  $('#sound').textContent = on ? 'Sound on' : 'Sound off';
  $('#sound').setAttribute('aria-pressed', on);
}
function pluck(f, { vol = 0.16, bright = 6000, len = 1.6, type = 'triangle', pan = 0 } = {}) {
  if (!ac || muted) return;
  const now = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(), l = ac.createBiquadFilter(), p = ac.createStereoPanner?.();
  o.type = type; o.frequency.value = f; l.type = 'lowpass'; l.frequency.value = bright;
  g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vol, now + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, now + len);
  o.connect(l).connect(g);
  const end = p ? (p.pan.value = pan, g.connect(p)) : g;
  end.connect(out); end.connect(echo);
  o.start(now); o.stop(now + len + 0.05);
}
function pad(freqs, cutoff = 500, vol = 0.05) {
  if (!ac) return;
  const now = ac.currentTime;
  for (const p of pads) { p.g.gain.setTargetAtTime(0, now, 0.9); p.o.stop(now + 5); }
  pads = freqs.flatMap((f) => [f, f * 1.004]).map((f) => {
    const o = ac.createOscillator(), l = ac.createBiquadFilter(), g = ac.createGain();
    o.type = 'sawtooth'; o.frequency.value = f; l.type = 'lowpass'; l.frequency.value = cutoff; g.gain.value = 0;
    o.connect(l).connect(g).connect(out); o.start(); g.gain.setTargetAtTime(vol, now, 1.6);
    return { o, g };
  });
}
function hum(bright = 6000, type = 'triangle', gap = 210) {
  me.letters.slice(0, 7).forEach((_, i) => setTimeout(() => pluck(pitch(i) * 2, { bright, type, vol: 0.1 }), i * gap));
}
function thud() { pluck(58, { vol: 0.4, len: 0.5, type: 'sine', bright: 300 }); }

// ---------- words on screen ----------
const sayEl = $('#say');
let sayId = 0;
function hint(text) { sayId++; sayEl.textContent = text; sayEl.classList.toggle('on', !!text); }
async function say(text, ms) {
  hint(text);
  const id = sayId;
  await Promise.race([wait(ms ?? Math.max(2300, 900 + text.length * 58)), new Promise((r) => {
    const f = (on) => { if (on) { onHold.delete(f); r(); } };
    setTimeout(() => onHold.add(f), 700); setTimeout(() => onHold.delete(f), 9000);
  })]);
  if (id === sayId) sayEl.classList.remove('on');
  await wait(calm ? 60 : 380);
}
function ask(options) {
  return new Promise((done) => {
    const box = $('#choices'); box.replaceChildren();
    options.forEach(([label, value], i) => {
      const b = document.createElement('button');
      b.textContent = label; if (i) b.className = 'soft';
      b.onclick = () => { box.replaceChildren(); done(value); };
      box.append(b);
    });
    box.firstChild.focus({ preventScroll: true });
  });
}

// ---------- drawing ----------
const sparks = [];
function spark(x, y, n = 1, v = 40) {
  if (calm) return;
  for (let i = 0; i < n && sparks.length < 160; i++) {
    const a = Math.random() * TAU, s = Math.random() * v;
    sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1 });
  }
}
function drawSparks(dt) {
  c.fillStyle = tint;
  for (let i = sparks.length; i--;) {
    const p = sparks[i]; p.life -= dt * 0.9; p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.life <= 0) { sparks.splice(i, 1); continue; }
    c.globalAlpha = p.life * 0.8; c.beginPath(); c.arc(p.x, p.y, 2.4 * p.life, 0, TAU); c.fill();
  }
  c.globalAlpha = 1;
}
function drawFace(x, y, face, asleep = false) {
  c.fillStyle = '#fffaf2'; c.beginPath(); c.arc(x, y, face, 0, TAU); c.fill();
  const shut = asleep || Math.sin(t * 0.9) > 0.985 || Math.sin(t * 2.3 + 1) > 0.996, look = Math.sin(t * 0.7) * face * 0.14;
  c.fillStyle = c.strokeStyle = '#2b1216'; c.lineWidth = Math.max(1.4, face * 0.11); c.lineCap = 'round';
  for (const side of [-1, 1]) {
    const ex = x + side * face * 0.36 + look, ey = y - face * 0.04;
    c.beginPath();
    if (shut) { c.arc(ex, ey - face * 0.08, face * 0.17, 0.2, Math.PI - 0.2); c.stroke(); } else { c.ellipse(ex, ey, face * 0.12, face * 0.2, 0, 0, TAU); c.fill(); }
  }
}
/** The light: a small creature that wears the word. squeeze 0 = open, 1 = as small as it gets. */
function light(x, y, squeeze = 0, alpha = 1, bare = false) {
  const g = lerp(210, 70, squeeze) * U * (1 + Math.sin(t * 2.1) * 0.03);
  c.globalAlpha = alpha * 0.75; c.globalCompositeOperation = 'lighter'; c.drawImage(glow, x - g, y - g, g * 2, g * 2);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = alpha;
  const R = lerp(bare ? 26 : 56, 13, squeeze) * U, wob = calm ? 0 : Math.sin(t * 3) * 0.035 * (1 - squeeze);
  c.fillStyle = tint; c.beginPath(); c.ellipse(x, y, R * (1 + wob), R * (1 - wob), 0, 0, TAU); c.fill();
  const face = lerp(bare ? 20 : 27, 9.5, squeeze) * U;
  drawFace(x, y, face, squeeze > 0.55);
  if (!bare) {
    const n = me.letters.length, ring = lerp(42, 11, squeeze) * U;
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${lerp(n > 10 ? 18 : 22, 5, squeeze) * U}px Averia, Georgia, serif`;
    c.globalAlpha = alpha * (1 - squeeze * 0.8);
    for (let i = 0; i < n; i++) {
      const at = (i / n) * TAU + t * (calm ? 0.06 : 0.25);
      c.save(); c.translate(x, y); c.rotate(at); c.fillText(me.letters[i], 0, -ring); c.restore();
    }
  }
  c.globalAlpha = 1;
}
function sky(...stops) {
  const g = c.createLinearGradient(0, 0, 0, H);
  stops.forEach(([p, col]) => g.addColorStop(p, col));
  c.fillStyle = g; c.fillRect(0, 0, W, H);
}
function ridge(base, amp, freq, seed, colour) {
  c.fillStyle = colour; c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W + 12; x += 12) c.lineTo(x, base + noise((x / 1000) * freq + seed) * amp);
  c.lineTo(W, H); c.fill();
}
const STARS = Array.from({ length: 110 }, (_, i) => [((i * 73.13) % 97) / 97, ((i * 41.7) % 89) / 89, (i % 5) * 0.35 + 0.5]);
function stars(colour, depth = 0.6) {
  c.fillStyle = colour;
  for (const [x, y, r] of STARS) {
    c.globalAlpha = 0.35 + 0.5 * Math.abs(Math.sin(t * 0.6 + x * 40)); c.beginPath(); c.arc(x * W, y * H * depth, r, 0, TAU); c.fill();
  }
  c.globalAlpha = 1;
}

// ---------- the house ----------
const house = {
  lit: 0.25, orb: null, shown: true,
  spot() { const s = clamp(W / 1100, 0.55, 1.15); return { s, x: W * (W < 700 ? 0.66 : 0.74), y: H * 0.82 }; },
  draw(dt) {
    sky([0, '#04191a'], [0.42, '#0d4540'], [0.7, '#4d9b81'], [0.8, '#b9e0b4']);
    stars('#dff7e4', 0.5);
    ridge(H * 0.7, 34 * U, 5, 2, '#2f7867'); ridge(H * 0.77, 30 * U, 4, 9, '#185046');
    const { x, y, s } = this.spot();
    // hill
    c.fillStyle = '#0a302c'; c.beginPath(); c.moveTo(0, H); c.lineTo(0, H * 0.93);
    c.bezierCurveTo(W * 0.3, H * 0.95, x - 260 * s, y - 4, x, y - 4); c.bezierCurveTo(x + 220 * s, y - 4, W * 0.98, H * 0.9, W, H * 0.92); c.lineTo(W, H); c.fill();
    // path of light from the window
    const lit = this.lit;
    c.globalAlpha = lit * 0.55; c.fillStyle = '#ff8f78'; c.beginPath(); c.moveTo(x - 34 * s, y); c.lineTo(x - 6 * s, y); c.lineTo(x - 90 * s, H); c.lineTo(x - 230 * s, H); c.fill(); c.globalAlpha = 1;
    // house
    c.fillStyle = '#061d1b'; c.fillRect(x - 62 * s, y - 84 * s, 124 * s, 88 * s);
    c.beginPath(); c.moveTo(x - 80 * s, y - 80 * s); c.lineTo(x - 6 * s, y - 146 * s); c.lineTo(x + 80 * s, y - 80 * s); c.fill();
    c.fillRect(x + 30 * s, y - 140 * s, 18 * s, 44 * s);
    c.fillStyle = '#0f3d37'; c.fillRect(x + 18 * s, y - 50 * s, 27 * s, 54 * s);
    c.fillStyle = `rgb(${lerp(70, 255, lit)},${lerp(60, 150, lit)},${lerp(60, 122, lit)})`; c.fillRect(x - 42 * s, y - 62 * s, 38 * s, 36 * s);
    c.fillStyle = '#061d1b'; c.fillRect(x - 24.5 * s, y - 62 * s, 3 * s, 36 * s); c.fillRect(x - 42 * s, y - 45.5 * s, 38 * s, 3 * s);
    // tree
    c.strokeStyle = '#061d1b'; c.lineCap = 'round'; c.lineWidth = 9 * s; c.beginPath(); c.moveTo(x + 150 * s, y + 20 * s); c.quadraticCurveTo(x + 146 * s, y - 50 * s, x + 158 * s, y - 104 * s); c.stroke();
    c.fillStyle = '#061d1b';
    for (const [a, b, r] of [[158, -128, 40], [128, -104, 28], [188, -100, 30], [156, -92, 34]]) { c.beginPath(); c.arc((a + Math.sin(t * 0.7 + b) * 2) * s + x, b * s + y, r * s, 0, TAU); c.fill(); }
    // smoke
    if (lit > 0.5) for (let i = 0; i < 5; i++) { const k = (t * 0.12 + i / 5) % 1; c.globalAlpha = (1 - k) * 0.25; c.fillStyle = '#dff7e4'; c.beginPath(); c.arc(x + 39 * s + Math.sin(k * 5 + i) * 14 * s, y - 146 * s - k * 130 * s, (5 + k * 16) * s, 0, TAU); c.fill(); } c.globalAlpha = 1;
    drawSparks(dt);
    if (this.orb) { const o = this.orb; light(o.x, o.y, o.s, o.a); if (Math.random() < 0.2) spark(o.x, o.y + 30 * U, 1, 26); }
    else if (this.shown) { const k = t * 0.35; light(W * 0.44 + Math.sin(k) * W * 0.09, H * 0.7 + Math.sin(k * 2.3) * H * 0.035, 0, 1, true); }
  },
};

// ---------- one: the narrow ----------
const narrow = {
  u: 0, s: 0, breath: 1, gasp: false, gates: [], bad: false, shake: 0, end: 27, hinted: 0, done: null,
  start() {
    let at = 3.6;
    this.gates = [0.55, 0.85, 1.15, 0.7, 0.7, 1.7].map((len, i) => { const g = { a: at, b: at + len, hit: false }; at += len + [2.5, 2.3, 2.5, 1.5, 2.8, 0][i]; return g; });
    this.end = at + 2.2; this.u = 0; this.s = 0; this.breath = 1; this.gasp = false; this.hinted = 0;
  },
  speed() { return clamp(W * 0.24, 110, 250); },
  mid(u) { return H * 0.55 + noise(u * 0.42) * H * 0.13; },
  half(u) {
    let h = H * 0.23 + noise(u * 1.3 + 5) * H * 0.035;
    for (const g of this.gates) h = lerp(h, 21 * U + noise(u * 9) * 2, smooth(g.a - 0.42, g.a, u) * (1 - smooth(g.b, g.b + 0.42, u)));
    return lerp(h, H, smooth(this.end - 1.4, this.end, u));
  },
  draw(dt) {
    const v = this.speed(), px = W * 0.34;
    if (this.done) {
      const want = hold && !this.gasp;
      if (hold) this.breath -= dt / 2.7; else { this.breath += dt / 1.1; this.gasp = false; }
      this.breath = clamp(this.breath, 0, 1);
      if (this.breath === 0 && !this.gasp) { this.gasp = true; hint('Out of breath. Let go, then try again.'); }
      this.s += ((want ? 1 : 0) - this.s) * Math.min(1, dt * 11);
      const need = lerp(58, 14, this.s) * U, room = Math.min(this.half(this.u), this.half(this.u + 0.1));
      if (room < need) {
        this.u -= dt * 1.5;
        const g = this.gates.find((q) => this.u < q.b + 0.5);
        if (!this.bad) { this.bad = true; this.shake = 1; thud(); spark(px, this.mid(this.u), 14, 120); if (g && !g.hit) { g.hit = true; me.stuck++; } }
      } else if (room > need + 6 * U || this.s > 0.6) { this.bad = false; this.u += dt * (this.s > 0.6 ? 1.12 : 1); }
      const next = this.gates.find((g) => g.b > this.u);
      if (this.hinted === 0 && next === this.gates[0] && next.a - this.u < 2.4) { this.hinted = 1; hint('It gets narrow. Hold to make yourself small.'); }
      if (this.hinted === 1 && next !== this.gates[0]) { this.hinted = 2; hint('Let go to breathe.'); }
      if (this.hinted === 2 && this.u > this.gates[1].b) { this.hinted = 3; hint(''); }
      if (this.u > this.end) { const f = this.done; this.done = null; f(); }
    } else { this.u += dt * 0.5; this.s += (0 - this.s) * dt * 5; }
    this.shake = Math.max(0, this.shake - dt * 3);
    c.save();
    if (!calm) c.translate(Math.sin(t * 70) * 7 * this.shake, Math.cos(t * 61) * 5 * this.shake);
    sky([0, '#5b1d14'], [0.5, '#a63d22'], [1, '#4a1510']);
    // far rock, moving slower
    c.fillStyle = '#7d2a19';
    for (let i = 0; i < 9; i++) { const x = ((i * 260 - this.u * v * 0.35) % 2340 + 2340) % 2340 - 200, h = H * (0.3 + 0.2 * ((i * 37) % 10) / 10); c.beginPath(); c.moveTo(x, 0); c.quadraticCurveTo(x + 60, h * 0.9, x + 80, h); c.quadraticCurveTo(x + 105, h * 0.8, x + 170, 0); c.fill(); c.beginPath(); c.moveTo(x + 90, H); c.quadraticCurveTo(x + 160, H - h * 0.8, x + 175, H - h); c.quadraticCurveTo(x + 200, H - h * 0.8, x + 270, H); c.fill(); }
    const y = this.mid(this.u);
    const pool = c.createRadialGradient(px, y, 0, px, y, lerp(430, 130, this.s) * U);
    pool.addColorStop(0, '#ffb98cb0'); pool.addColorStop(1, '#ffb98c00'); c.fillStyle = pool; c.fillRect(0, 0, W, H);
    // near rock: a shadow edge, then the wall itself
    for (const [off, col] of [[-16, '#3a100b'], [0, '#1b0706']]) for (const side of [-1, 1]) {
      c.fillStyle = col; c.beginPath(); c.moveTo(-20, side < 0 ? -20 : H + 20);
      for (let x = -20; x <= W + 20; x += 7) { const u = this.u + (x - px) / v; c.lineTo(x, this.mid(u) + side * (this.half(u) + off + noise(u * 14 + side) * 5)); }
      c.lineTo(W + 20, side < 0 ? -20 : H + 20); c.fill();
    }
    drawSparks(dt); light(px, y, this.s);
    if (this.breath < 0.995) {
      c.strokeStyle = this.breath < 0.3 ? '#fff' : '#ffece2'; c.lineWidth = 4; c.lineCap = 'round'; c.beginPath(); c.arc(px, y, lerp(74, 34, this.s) * U, -Math.PI / 2, -Math.PI / 2 + TAU * this.breath); c.stroke();
    }
    if (Math.random() < 0.3) spark(px - 10, y, 1, 30);
    c.restore();
  },
  onHold(on) { if (on) { me.breaths++; pluck(pitch(me.breaths) * 2, { bright: 900, vol: 0.09 }); } else pluck(pitch(me.breaths + 2) * 2, { vol: 0.09 }); },
};

// ---------- two: the crowd ----------
const BANDS = 90;
const crowd = {
  list: [], pick: -1, shape: new Array(BANDS).fill(0), found: 0,
  start() {
    const real = Math.floor(Math.random() * 5), cuts = [0.52, 0.62, 0.71, 0.8].sort(() => Math.random() - 0.5);
    this.found = 0; this.pick = -1;
    this.list = Array.from({ length: 5 }, (_, i) => {
      const cut = i === real ? 1 : cuts.pop();
      const shape = Array.from({ length: BANDS }, (_, b) => {
        const x = b / (BANDS - 1), rough = 0.86 + 0.14 * noise(b * 0.9 + i * 11);
        const slope = i === real ? (1 - x) ** 1.15 : 1 - x * 0.55;
        return x > cut ? 0 : Math.max(0, slope * rough);
      });
      return { real: i === real, cut, shape, gone: 0, out: false };
    });
  },
  at(i) { const m = W < 700; return { x: W * (0.1 + 0.2 * i), y: H * (m ? 0.33 : 0.31) + (i % 2 ? 1 : -1) * H * 0.045 + Math.sin(t * 0.9 + i * 2) * 5 }; },
  draw(dt) {
    sky([0, '#f7cf6b'], [0.55, '#f3a83f'], [0.85, '#dd6f2b']);
    c.fillStyle = '#fde9a9'; c.beginPath(); c.arc(W * 0.82, H * 0.5, Math.min(W, H) * 0.17, 0, TAU); c.fill();
    ridge(H * 0.74, 30 * U, 6, 3, '#d9792f');
    const target = this.pick >= 0 ? this.list[this.pick].shape : null, base = H * 0.93, tall = H * 0.38;
    for (let b = 0; b < BANDS; b++) this.shape[b] += ((target ? target[b] : 0.05 + 0.03 * noise(b)) - this.shape[b]) * Math.min(1, dt * 7);
    const wob = (b) => (calm ? 0 : noise(t * 2.2 + b * 1.9) * 0.022 * (this.shape[b] > 0.03));
    const bw = W / BANDS;
    for (const [dx, dy, col] of [[0, -9, '#8f3a16'], [0, 0, '#3a1a08']]) {
      c.fillStyle = col; c.beginPath(); c.moveTo(0, H);
      for (let b = 0; b < BANDS; b++) { const y = base - (this.shape[b] + wob(b)) * tall + (this.shape[b] > 0.03 ? dy : 0); c.lineTo(b * bw + dx, y); c.lineTo((b + 1) * bw + dx, y); }
      c.lineTo(W, H); c.fill();
    }
    if (target) { c.fillStyle = '#f9dda0'; c.font = `400 ${W < 700 ? 15 : 17}px Averia, Georgia, serif`; c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.fillText('low notes', 18, H * 0.975); if (W > 700) { c.textAlign = 'center'; c.fillText('high notes', W * 0.62, H * 0.975); } }
    this.list.forEach((o, i) => {
      const { x, y } = this.at(i), on = i === this.pick;
      if (o.out) o.gone = Math.min(1, o.gone + dt * 1.4);
      if (o.gone === 1) return;
      const k = 1 - o.gone, r = (on ? 36 : 28) * U * k, yy = y + o.gone * H * 0.3;
      c.globalAlpha = k;
      c.fillStyle = '#5a2409'; c.beginPath(); c.arc(x, yy, r + (on ? 7 : 4) * U, 0, TAU); c.fill();
      c.fillStyle = on ? tint : '#ffe3b0'; c.beginPath(); c.arc(x, yy, r, 0, TAU); c.fill(); drawFace(x, yy, r * 0.66, o.out);
      c.fillStyle = '#2b1604'; c.textAlign = 'center'; c.textBaseline = 'middle';
      const word = me.word || '• • •', size = Math.min(W * 0.17 / Math.max(3, me.word ? me.letters.length : 3) * 1.7, 24 * U); c.font = `700 ${size}px Averia, Georgia, serif`;
      c.fillText(word, x, yy + r + 24 * U); c.globalAlpha = 1;
    });
    if (this.found) { this.found = Math.min(1, this.found + dt); const i = this.list.findIndex((o) => o.real), p = this.at(i); spark(p.x, p.y, 1, 90); }
    drawSparks(dt);
  },
};
function placeOrbs() { [...$('#orbs').children].forEach((b, i) => { const p = crowd.at(i); b.style.left = p.x + 'px'; b.style.top = p.y + 'px'; }); }

// ---------- three: the tide ----------
const tide = {
  p: 0, dark: 0, seen: 0, done: null, beams: [0, 0], hinted: 0, got: 0, clock: 0,
  start() { this.p = 0; this.dark = 0; this.seen = 0; this.got = 0; this.hinted = 0; this.clock = 0; },
  row() { return H * 0.74; },
  beam(i) { const k = this.clock * [0.62, 0.41][i] + [1, 0.2][i]; return W * (0.5 + 0.62 * Math.sin(k)); },
  width() { return clamp(W * 0.085, 44, 110); },
  moon(x, y, r, k) {
    // k: 0 new, .5 full, 1 new again
    c.fillStyle = '#1b2d5c'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    const lit = k < 0.5 ? 1 : -1, w = Math.cos(k * TAU) * r;
    c.fillStyle = '#f4f0dc'; c.beginPath(); c.arc(x, y, r, -Math.PI / 2, Math.PI / 2, lit < 0);
    c.ellipse(x, y, Math.abs(w), r, 0, Math.PI / 2, -Math.PI / 2, lit > 0 ? w > 0 : w < 0); c.fill();
  },
  draw(dt) {
    const y0 = H * 0.46, row = this.row(), bw = this.width();
    const px = W * lerp(0.1, 0.9, this.p), py = row + Math.sin(t * 1.4) * 6 - 6;
    this.clock += dt;
    this.dark += ((hold ? 1 : 0) - this.dark) * Math.min(1, dt * 12);
    const under = this.beams.some((_, i) => Math.abs(this.beam(i) - px) < bw * 0.8);
    if (this.done) {
      if (under && this.dark < 0.5) {
        this.seen += dt; this.p = Math.max(0, this.p - dt * 0.03);
        if (this.seen > 0.42) { this.seen = 0; if (this.got < me.letters.length) { this.got++; me.read = Math.max(me.read, this.got); } thud(); if (this.hinted < 9) hint(this.got >= me.letters.length ? 'It has all of you. Hide anyway.' : 'It can read you. Hold to hide.'); }
      } else if (this.dark < 0.5) this.p += dt / 21;
      if (this.hinted === 0 && this.clock > 0.4) { this.hinted = 1; hint('Something is looking for you. When its light comes, hold to hide.'); }
      if (this.hinted === 1 && me.hides && this.clock > 7 && !under) { this.hinted = 2; hint(''); }
      if (this.p >= 1) { const f = this.done; this.done = null; f(); }
    }
    sky([0, '#081433'], [0.3, '#16306b'], [0.46, '#4a78b0'], [0.461, '#12306a'], [1, '#050d24']);
    stars('#eaf2ff', 0.4);
    const mx = W * lerp(0.2, 0.8, this.p), my = H * (0.3 - 0.1 * Math.sin(this.p * Math.PI)), mr = 44 * U;
    this.moon(mx, my, mr, clamp(this.p, 0.02, 0.98));
    const full = Math.sin(this.p * Math.PI);
    c.fillStyle = '#f4f0dc';
    for (let i = 0; i < 16; i++) { const k = i / 16, yy = lerp(y0 + 8, H, k), ww = (18 + 90 * k) * U * (0.6 + 0.4 * Math.sin(t * 1.6 + i * 1.7)) * full; c.globalAlpha = 0.32 * (1 - k); c.fillRect(mx - ww, yy, ww * 2, 3 + 3 * k); } c.globalAlpha = 1;
    // the tower that looks
    const tx = W * 0.5, ty = y0 - 74 * U;
    c.fillStyle = '#0b1c44'; c.beginPath(); c.moveTo(tx - 90 * U, y0 + 3); c.quadraticCurveTo(tx, y0 - 30 * U, tx + 90 * U, y0 + 3); c.fill();
    c.fillStyle = '#071126'; c.beginPath(); c.moveTo(tx - 11 * U, y0 - 6); c.lineTo(tx - 7 * U, ty); c.lineTo(tx + 7 * U, ty); c.lineTo(tx + 11 * U, y0 - 6); c.fill();
    c.fillRect(tx - 11 * U, ty - 14 * U, 22 * U, 16 * U);
    for (let i = 0; i < 2; i++) {
      const bx = this.beam(i), far = bx + (bx - tx) * ((H - row) / (row - ty)), k = (H - ty) / (row - ty);
      c.globalAlpha = 0.26; c.fillStyle = under && this.dark < 0.5 ? '#ffb4a8' : '#fff6cf'; c.beginPath(); c.moveTo(tx, ty - 6 * U); c.lineTo(far - bw * k, H); c.lineTo(far + bw * k, H); c.fill();
      c.globalAlpha = 0.5; c.beginPath(); c.ellipse(bx, row + 8, bw, 13 * U, 0, 0, TAU); c.fill(); c.globalAlpha = 1;
    }
    c.fillStyle = '#ffdccf'; c.beginPath(); c.arc(tx, ty - 6 * U, 5 * U, 0, TAU); c.fill();
    if (this.got) { c.font = `700 ${22 * U}px Averia, Georgia, serif`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = '#ffb4a8'; c.fillText(me.letters.slice(0, this.got).join(me.word ? '' : ' '), tx, ty - 28 * U); }
    // waves behind, boat, waves in front
    const wave = (y, amp, sp, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(0, H); for (let x = 0; x <= W + 10; x += 10) c.lineTo(x, y + Math.sin(x / 62 + t * sp) * amp + Math.sin(x / 27 - t * sp) * amp * 0.4); c.lineTo(W, H); c.fill(); };
    c.globalAlpha = 0.6; wave(row - 2, 6, 1, '#0d2350'); c.globalAlpha = 1;
    if (this.dark < 0.97) light(px, py - 34 * U, 0.35 + this.dark * 0.65, 1 - this.dark);
    const b = 1.05 * U; c.save(); c.translate(px, py); c.rotate(Math.sin(t * 1.4 + 1) * 0.06);
    c.fillStyle = '#f7f3ea'; c.beginPath(); c.moveTo(-50 * b, -16 * b); c.lineTo(50 * b, -16 * b); c.lineTo(30 * b, 13 * b); c.lineTo(-30 * b, 13 * b); c.fill();
    c.fillStyle = '#b9c3da'; c.beginPath(); c.moveTo(-50 * b, -16 * b); c.lineTo(0, -5 * b); c.lineTo(50 * b, -16 * b); c.lineTo(30 * b, 13 * b); c.lineTo(8 * b, 13 * b); c.lineTo(0, -5 * b); c.fill();
    c.restore();
    wave(row + 17 * U, 7, -1.2, '#0a1c44'); wave(H * 0.88, 9, 0.8, '#071534');
    // 28 days
    for (let i = 0; i < 28; i++) { c.globalAlpha = i / 27 <= this.p ? 1 : 0.28; c.fillStyle = '#f4f0dc'; c.beginPath(); c.arc(W * lerp(0.1, 0.9, i / 27), H * 0.925, clamp(W * 0.0042, 2, 4.4), 0, TAU); c.fill(); } c.globalAlpha = 1;
    drawSparks(dt);
  },
  onHold(on) { if (on) { me.hides++; pluck(98, { bright: 400, vol: 0.2 }); } else pluck(pitch(me.hides) * 2); },
};

// ---------- four: the stair ----------
const stair = {
  copies: 0, rise: 0, going: false,
  start() { this.copies = 0; this.rise = 0; this.going = false; },
  draw(dt) {
    sky([0, '#ffffff'], [0.45, '#ffe3ea'], [1, '#f6a7b8']);
    const puff = (x, y, s, col) => { c.fillStyle = col; for (const [a, b, r] of [[-90, 10, 52], [-30, -22, 74], [50, -8, 62], [110, 16, 42]]) { c.beginPath(); c.arc(x + a * s, y + b * s, r * s, 0, TAU); c.fill(); } c.beginPath(); c.roundRect(x - 142 * s, y + 2 * s, 294 * s, 60 * s, 30 * s); c.fill(); };
    puff(W * 0.16 + Math.sin(t * 0.1) * 20, H * 0.3, U * 1.2, '#fff7f9'); puff(W * 0.86, H * 0.22, U * 1.4, '#fff7f9');
    if (this.going) { this.rise = Math.min(1, this.rise + dt / 2.2); if (this.rise === 1) this.copies = Math.min(12, this.copies + dt * 2.2); }
    const n = 13, k0 = H * 0.96, top = H * 0.36, xAt = (i) => W * 0.5 + (i / n) * W * 0.06, yAt = (i) => lerp(k0, top, (i / n) ** 0.8);
    for (let i = n; i >= 0; i--) { const w = lerp(W * 0.34, W * 0.035, (i / n) ** 0.7), y = yAt(i), h = Math.max(5, (yAt(i) - yAt(i + 1)) * 0.98); c.fillStyle = '#fffdfd'; c.fillRect(xAt(i) - w, y - h, w * 2, h * 0.38); c.fillStyle = '#eb8ea5'; c.fillRect(xAt(i) - w, y - h * 0.62, w * 2, h * 0.64); }
    puff(W * 0.05, H * 0.92, U * 1.7, '#fff'); puff(W * 0.97, H * 0.9, U * 1.8, '#fff');
    const i = lerp(3.4, n, this.rise), x = xAt(i), y = yAt(i) - 66 * U * (1 - this.rise * 0.6);
    if (this.copies > 0) {
      const count = Math.floor(2 ** this.copies), drawn = Math.min(count, W < 700 ? 420 : 900), word = me.word || '•••';
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#3c1a33';
      for (let j = 0; j < drawn; j++) {
        const a = j * 2.39996, r = Math.sqrt(j / 900) * Math.max(W, H) * 0.95, born = clamp(this.copies - Math.log2(j + 1), 0, 1);
        c.globalAlpha = 0.85 * born; c.font = `700 ${lerp(27, 13, Math.min(1, j / 40)) * U}px Averia, Georgia, serif`;
        c.fillText(word, W / 2 + Math.cos(a) * r * born, H * 0.48 + Math.sin(a) * r * born);
      }
      c.globalAlpha = 1;
    } else {
      light(x, y, this.rise * 0.6);
    }
  },
};

// ---------- the loop ----------
let place = house, veil = 0, veilTo = 0, last = performance.now();
const VEIL = { house: '#04191a', narrow: '#1b0706', crowd: '#f6c65b', tide: '#071126', stair: '#fffdfd' };
let veilColour = VEIL.house;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
  place.draw(dt);
  veil += clamp(veilTo - veil, -dt * 2, dt * 2.6);
  if (veil > 0.002) { c.globalAlpha = veil; c.fillStyle = veilColour; c.fillRect(-20, -20, W + 40, H + 40); c.globalAlpha = 1; }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
const PLACES = { house, narrow, crowd, tide, stair };
async function go(name) {
  veilColour = VEIL[name]; veilTo = 1; await wait(520);
  if (place.onHold) onHold.delete(place._h);
  sparks.length = 0; place = PLACES[name]; place.start?.(); document.body.dataset.place = name;
  if (place.onHold) { place._h = (on) => place.done && place.onHold(on); onHold.add(place._h); }
  veilTo = 0; await wait(360);
}
/** Play the current place until it ends, or the visitor skips it. */
function play() {
  return new Promise((r) => {
    const end = (how) => { place.done = null; $('#skip').hidden = true; hint(''); press(false); r(how); };
    place.done = () => end('played'); $('#skip').hidden = false; $('#skip').onclick = () => end('skipped');
    document.activeElement?.blur?.();
  });
}

// ---------- the story ----------
const w = () => (me.word ? `“${me.word}”` : 'What you kept');
const chapters = {
  async narrow() {
    pad([65.4, 98], 260, 0.06); await go('narrow');
    if ((await play()) === 'played') { me.played.add('narrow'); hum(); await say(me.word ? `Small enough to fit. Still “${me.word}”, every letter.` : 'Small enough to fit. Still whole.'); }
  },
  async crowd() {
    pad([87.3, 130.8, 164.8], 700, 0.035); await go('crowd');
    await say('Everyone here says they’re you.');
    hint('Listen to each one. The real one fades away. The copies stop dead.');
    const box = $('#orbs'), pick = $('#choices');
    const how = await new Promise((done) => {
      $('#skip').hidden = false; $('#skip').onclick = () => done('skipped');
      crowd.list.forEach((o, i) => {
        const b = document.createElement('button'); b.setAttribute('aria-label', `Copy ${i + 1}`);
        b.onclick = () => {
          crowd.pick = i; b.setAttribute('aria-label', `Copy ${i + 1}: ${o.real ? 'fades away slowly at the top' : 'stops dead before the top'}`);
          me.letters.slice(0, 6).forEach((_, k) => setTimeout(() => crowd.pick === i && pluck(pitch(k) * 2, { type: 'sawtooth', bright: o.real ? 9000 : 500 + o.cut * 700, vol: 0.07, pan: (i - 2) / 3 }), k * 190));
          const yes = document.createElement('button'); yes.textContent = 'This one is me'; pick.replaceChildren(yes);
          yes.onclick = () => {
            pick.replaceChildren();
            if (o.real) { crowd.found = 0.01; hum(9000, 'sawtooth', 150); done('played'); return; }
            me.fakes++; o.out = true; b.disabled = true; crowd.pick = -1; thud(); hint('That one ends at a cliff. It was made smaller, then called whole.');
          };
        };
        box.append(b);
      });
      placeOrbs();
    });
    $('#skip').hidden = true; pick.replaceChildren(); box.replaceChildren();
    if (how === 'played') { me.played.add('crowd'); await say('There you are. The real one never needed to shout.'); } else hint('');
  },
  async tide() {
    pad([55, 82.4, 123.5], 320, 0.06); await go('tide');
    if ((await play()) === 'played') { me.played.add('tide'); hum(); await say(me.read ? 'You’re across. It saw some of you, but it had to work for it.' : 'You’re across. All it ever saw was an empty boat.'); }
  },
};
async function theStair() {
  pad([130.8, 164.8, 196, 246.9], 1400, 0.03); await go('stair');
  await say('And then, a kind voice.');
  hint(me.word ? `“You must be tired. Leave ${me.word} with us. You’ll never have to carry it again.”` : '“You must be tired. Leave it with us. You’ll never have to carry it again.”');
  me.up = await ask([['Leave it with them', true], ['Carry it home', false]]);
  if (!me.up) { hum(); await say('Nobody clapped. It’s still yours.'); return; }
  hint(''); stair.going = true; for (let i = 0; i < 12; i++) setTimeout(() => { hum(9000, 'triangle', 60); }, 2300 + i * 420);
  await wait(calm ? 3000 : 8200);
  sayEl.style.background = '#fff4f6'; sayEl.style.borderRadius = '30px'; sayEl.style.padding = '18px';
  await say('There are 4,096 of you now.', 3400); hint('Which one would you take back?');
  await ask([['Wake up', 1]]); sayEl.removeAttribute('style');
}
async function home() {
  pad([98, 146.8, 196], 520, 0.05);
  house.lit = 0.05; house.orb = { x: -80, y: H * 0.62, s: 0.1, a: 1 };
  await go('house');
  if (me.up) say('That was only a painted sky. Nothing left. Look, you’re nearly home.', 5200); else say('Nearly home.', 4200);
  const s = house.spot(), end = { x: s.x - 23 * s.s, y: s.y - 44 * s.s }, from = { ...house.orb }, T = calm ? 1.6 : 5;
  await new Promise((r) => { const t0 = t; (function step() { const k = clamp((t - t0) / T, 0, 1), e = k * k * (3 - 2 * k); house.orb.x = lerp(from.x, end.x, e); house.orb.y = lerp(from.y, end.y, e) - Math.sin(e * Math.PI) * H * 0.12; house.orb.s = 0.1 + 0.9 * smooth(0.65, 1, k); if (k < 1) requestAnimationFrame(step); else r(); })(); });
  house.orb = null; house.shown = false; spark(end.x, end.y, 40, 130); hum();
  await new Promise((r) => { (function up() { house.lit = Math.min(1, house.lit + 0.02); if (house.lit < 1) requestAnimationFrame(up); else r(); })(); });
  await wait(700);
}
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
function facts() {
  const f = [me.word ? `Your word is “${me.word}”.` : 'You kept your word to yourself. That was allowed.'];
  f.push(me.waited < 60 ? `You stood outside for ${me.waited === 1 ? 'one second' : me.waited + ' seconds'} before you came in.` : 'You stood outside for more than a minute before you came in.');
  if (me.played.has('narrow')) f.push(`You held your breath ${times(me.breaths)}` + (me.stuck ? `, and got stuck ${times(me.stuck)}.` : ', and never got stuck.'));
  if (me.played.has('crowd')) f.push(me.fakes ? `You believed ${me.fakes === 1 ? 'one fake' : me.fakes + ' fakes'} before you found the real one.` : 'You knew the real one the first time.');
  if (me.played.has('tide')) f.push(me.read ? (me.word ? `The tower read ${me.read} of your ${me.letters.length} letters.` : 'The tower caught a glimpse of you.') : 'The tower never saw you.');
  if (me.up !== null) f.push(me.up ? 'You were tired, and you let them carry it.' : 'You were offered an easier way, and you walked past it.');
  return f;
}
async function report() {
  $('#report').hidden = false; $('#fate').hidden = $('#fate-ask').hidden = $('#truth').hidden = true;
  const list = $('#facts'); list.replaceChildren(...facts().map((x) => { const li = document.createElement('li'); li.textContent = x; return li; }));
  $('#report').focus({ preventScroll: true });
  for (const li of list.children) { await wait(calm ? 60 : 850); li.classList.add('on'); pluck(pitch(0) * 2, { vol: 0.05 }); }
  await wait(900); $('#truth').hidden = false; await wait(calm ? 100 : 1500); $('#fate').hidden = $('#fate-ask').hidden = false;
  await new Promise((done) => {
    $('#keep').onclick = async () => { await picture(); $('#fate-ask').textContent = 'Saved to your downloads. That’s the only copy.'; $('#fate').hidden = true; await wait(3200); done(); };
    $('#burn').onclick = async () => {
      $('#fate').hidden = $('#truth').hidden = true; $('#fate-ask').textContent = '';
      for (const li of list.children) { li.classList.add('gone'); spark(W * 0.3, H * 0.4, 12, 160); pluck(pitch(1), { vol: 0.07 }); await wait(calm ? 40 : 260); }
      me = fresh(); takeWord(''); $('#word').value = ''; await wait(1300); list.replaceChildren();
      $('#report h2').textContent = 'Gone. I couldn’t get it back if I tried.'; await wait(3600); done();
    };
  });
  $('#report').hidden = true; $('#report h2').textContent = 'Here is everything this page learned about you.'; $('#fate-ask').textContent = 'It’s yours. What should happen to it?';
}
/** A picture of the visit: the word as a constellation over the house. Drawn and saved on this device. */
async function picture() {
  const p = document.createElement('canvas'); p.width = 1200; p.height = 1500; const x = p.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 1500); g.addColorStop(0, '#04191a'); g.addColorStop(0.55, '#0d4540'); g.addColorStop(0.86, '#b9e0b4'); x.fillStyle = g; x.fillRect(0, 0, 1200, 1500);
  for (const [a, b, r] of STARS) { x.fillStyle = '#dff7e4'; x.globalAlpha = 0.5; x.beginPath(); x.arc(a * 1200, b * 900, r * 1.8, 0, TAU); x.fill(); } x.globalAlpha = 1;
  const n = me.letters.length, pts = me.letters.map((l, i) => { const h = l.codePointAt(0) * 9301 + i * 49297; return [170 + (860 * (i + 0.5)) / n, 240 + (h % 420)]; });
  x.strokeStyle = tint; x.globalAlpha = 0.7; x.lineWidth = 4; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); x.globalAlpha = 1;
  x.textAlign = 'center'; x.font = '700 60px Averia, Georgia, serif';
  pts.forEach(([a, b], i) => { x.drawImage(glow, a - 110, b - 110, 220, 220); x.fillStyle = '#fff'; x.beginPath(); x.arc(a, b, 12, 0, TAU); x.fill(); x.fillText(me.letters[i], a, b - 34); });
  x.fillStyle = '#0a302c'; x.beginPath(); x.moveTo(0, 1500); x.lineTo(0, 1330); x.quadraticCurveTo(600, 1190, 1200, 1330); x.lineTo(1200, 1500); x.fill();
  x.fillStyle = '#061d1b'; x.fillRect(530, 1160, 140, 112); x.beginPath(); x.moveTo(506, 1166); x.lineTo(596, 1086); x.lineTo(694, 1166); x.fill(); x.fillStyle = '#ff967a'; x.fillRect(556, 1188, 44, 42);
  x.fillStyle = '#f3fff4'; x.font = '700 46px Averia, Georgia, serif'; x.fillText('Carried home', 600, 1384); x.font = '400 30px Averia, Georgia, serif'; x.fillText(new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), 600, 1434);
  const blob = await new Promise((r) => p.toBlob(r, 'image/png')), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'carried-home.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
let lived = false;
function maker() {
  hint(''); $('#title').hidden = true; $('#ask-word').hidden = true; $('#maker').hidden = false; $('#skip').hidden = $('#sound').hidden = true; pad([]); house.lit = Math.max(house.lit, 0.6);
  $('#maker-title').textContent = lived ? 'You just lived through three things I made.' : 'Three places, three things I made.'; $('#maker').scrollTop = 0; $('#maker').focus({ preventScroll: true });
}
function askWord() {
  return new Promise((done) => {
    const form = $('#ask-word'); form.hidden = false; $('#word').focus({ preventScroll: true });
    const give = (v) => { form.hidden = true; $('#word').blur(); takeWord([...v.trim()].slice(0, 14).join('')); done(); };
    form.onsubmit = (e) => { e.preventDefault(); const v = $('#word').value; if (v.trim()) give(v); else $('#word').focus(); };
    $('#keep-word').onclick = () => { $('#word').value = ''; give(''); };
  });
}
async function begin(sound) {
  setSound(sound); $('#sound').hidden = false; $('#title').hidden = true;
  me = fresh(); me.waited = Math.max(1, Math.round((performance.now() - born) / 1000)); takeWord('');
  pad([98, 146.8], 420, 0.05); house.lit = 0.25; house.orb = null; house.shown = true;
  await askWord();
  house.orb = { x: W / 2, y: H * 0.56, s: 1, a: 1 };
  const grow = setInterval(() => { house.orb && (house.orb.s = Math.max(0, house.orb.s - 0.03)); }, 30); spark(W / 2, H * 0.56, 40, 170); hum();
  await say(me.word ? `“${me.word}” is a light now. Carry it home.` : 'Good. Keep it. It’s a light now. Carry it home.', 4200);
  clearInterval(grow);
  const order = ['narrow', 'crowd', 'tide'], first = Math.max(0, order.indexOf(location.hash.slice(1)));
  for (const name of order.slice(first)) await chapters[name]();
  await theStair(); await home(); await report(); lived = true; maker();
}
$('#loud').onclick = () => begin(true);
$('#quiet').onclick = () => begin(false);
$('#sound').onclick = () => setSound(muted);
$('#skip-all').onclick = (e) => { e.preventDefault(); maker(); };
$('#again').onclick = () => { $('#maker').hidden = true; $('#title').hidden = false; house.lit = 0.25; house.shown = true; history.replaceState(null, '', location.pathname); $('#loud').focus(); };
for (const b of document.querySelectorAll('[data-go]')) b.onclick = async () => { $('#maker').hidden = true; $('#sound').hidden = false; document.body.focus(); await chapters[b.dataset.go](); await go('house'); maker(); };
if (location.hash === '#maker') maker();
document.fonts?.load('700 20px Averia');
