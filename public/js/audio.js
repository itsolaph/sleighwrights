// Synthesized sound, no files: sleigh bells whose tempo follows speed, a
// runner scrape under the brake, landing thumps and chimes, a comic bonk, the
// receipt printer and its rubber stamp. Sound is on by default and starts on
// the first tap or key press (browsers won't play audio before one).

let ctx = null;
let master = null;
let noiseBuf = null;
let on = false;
let speed = 0; // 0..1
let flying = false;
let nextBell = 0;
let timer = 0;
let scrape = null; // { src, filter, gain }
let wind = null;

const KEY = "sleighwrights:sound";

export function soundPreference() {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

function ensure() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.55;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return true;
}

/** Call from a user gesture. */
export function setSound(enabled, remember = true) {
  on = enabled;
  if (remember) {
    try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode */ }
  }
  if (on && ensure()) {
    ctx.resume();
    if (!timer) timer = setInterval(schedule, 50);
  } else if (ctx) {
    ctx.suspend();
  }
  return on;
}

export function isOn() {
  return on;
}

export function setMotion(isFlying, speed01) {
  flying = isFlying;
  speed = Math.max(0, Math.min(1, speed01));
}

const live = () => on && ctx && ctx.state === "running";

function bell(t, pitch, vol = 0.09) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
  g.connect(master);
  for (const [ratio, amp] of [[1, 1], [2.76, 0.45], [5.4, 0.25], [8.93, 0.1]]) {
    const o = ctx.createOscillator();
    const og = ctx.createGain();
    o.type = "sine";
    o.frequency.value = pitch * ratio;
    og.gain.value = amp;
    o.connect(og).connect(g);
    o.start(t);
    o.stop(t + 0.35);
  }
}

function schedule() {
  if (!live()) return;
  const now = ctx.currentTime;
  if (!flying || speed < 0.05) {
    nextBell = now + 0.1;
    return;
  }
  const interval = 0.42 - 0.26 * speed;
  while (nextBell < now + 0.15) {
    if (nextBell < now) nextBell = now + 0.01;
    // two bells a hair apart sound like a strap of them
    const base = 1900 + Math.random() * 500;
    bell(nextBell, base, 0.07);
    bell(nextBell + 0.03 + Math.random() * 0.02, base * 1.19, 0.07);
    nextBell += interval * (0.9 + Math.random() * 0.2);
  }
}

/** Take-off: a shaken strap of bells. */
export function jingle() {
  if (!live()) return;
  const t = ctx.currentTime + 0.01;
  for (let i = 0; i < 9; i++) bell(t + i * 0.045 + Math.random() * 0.02, 1800 + Math.random() * 900, 0.08);
}

export function thump(strength = 1) {
  if (!live()) return;
  const t = ctx.currentTime + 0.01;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(130, t);
  o.frequency.exponentialRampToValueAtTime(48, t + 0.2);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5 * strength, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.32);
  noise(t, 0.12, 900, 0.12 * strength); // a puff of snow on top
}

/** A small rising chime: two or three notes, more for a better landing. */
export function chime(notes = 2) {
  if (!live()) return;
  const t = ctx.currentTime + 0.05;
  const scale = [1318.5, 1568, 1975.5, 2637];
  for (let i = 0; i < notes; i++) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "triangle";
    o.frequency.value = scale[i];
    g.gain.setValueAtTime(0.0001, t + i * 0.09);
    g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.09 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.5);
    o.connect(g).connect(master);
    o.start(t + i * 0.09);
    o.stop(t + i * 0.09 + 0.55);
  }
}

/** Thud: a cartoon bonk, a woodblock with a falling pitch. */
export function bonk() {
  if (!live()) return;
  const t = ctx.currentTime + 0.01;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "square";
  o.frequency.setValueAtTime(520, t);
  o.frequency.exponentialRampToValueAtTime(140, t + 0.18);
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = 1400;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.2, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(f).connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.25);
  thump(1.1);
}

export function crunch() {
  if (!live()) return;
  const t = ctx.currentTime + 0.01;
  for (let i = 0; i < 5; i++) noise(t + i * 0.025 + Math.random() * 0.01, 0.05, 1400 + Math.random() * 1600, 0.22);
  thump(0.4);
}

/** Runner scrape under the brake: a looping band of noise, louder with more brake. */
export function setScrape(amount) {
  if (!live()) {
    if (scrape && ctx) scrape.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    return;
  }
  if (!scrape) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 2.2;
    filter.frequency.value = 2600;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start();
    scrape = { src, filter, gain };
  }
  const a = Math.max(0, Math.min(1, amount));
  scrape.gain.gain.setTargetAtTime(a * 0.16, ctx.currentTime, 0.05);
  scrape.filter.frequency.setTargetAtTime(1800 + a * 2400 + Math.random() * 300, ctx.currentTime, 0.05);
}

/** Gusts and updrafts: a soft whoosh that swells while you're inside one. */
export function setWind(amount) {
  if (!live()) return;
  if (!wind) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 500;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start();
    wind = { gain, filter };
  }
  wind.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, amount)) * 0.22, ctx.currentTime, 0.25);
}

/** One receipt line: the thermal head buzzing. */
export function printerLine() {
  if (!live()) return;
  const t = ctx.currentTime + 0.005;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sawtooth";
  o.frequency.value = 118 + Math.random() * 14;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 900;
  f.Q.value = 1.4;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.08, t + 0.008);
  g.gain.setValueAtTime(0.08, t + 0.06);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  o.connect(f).connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.1);
  noise(t, 0.07, 4200, 0.03);
}

/** The rubber stamp coming down. */
export function stamp() {
  if (!live()) return;
  thump(1.3);
  noise(ctx.currentTime + 0.01, 0.06, 600, 0.3);
}

/** Paper confetti popping out over the town. */
export function pop() {
  if (!live()) return;
  const t = ctx.currentTime + 0.01;
  noise(t, 0.08, 2400 + Math.random() * 1200, 0.18);
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(700 + Math.random() * 300, t);
  o.frequency.exponentialRampToValueAtTime(180, t + 0.12);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.08, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.15);
}

function noise(t, dur, freq, amp) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = 0.9;
  const g = ctx.createGain();
  g.gain.setValueAtTime(amp, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.8);
  src.stop(t + dur + 0.02);
}
