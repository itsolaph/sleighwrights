// Synthesized sound: sleigh bells (tempo follows speed), a thump on landing,
// a crunch on a bounce. Nothing plays until the player switches sound on.

let ctx = null;
let master = null;
let noiseBuf = null;
let on = false;
let speed = 0; // 0..1
let flying = false;
let nextBell = 0;
let timer = 0;

const KEY = "sleighwrights:sound";

export function soundPreference() {
  return localStorage.getItem(KEY) === "on";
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
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return true;
}

/** Call from a user gesture. */
export function setSound(enabled) {
  on = enabled;
  localStorage.setItem(KEY, on ? "on" : "off");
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

function bell(t, pitch) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.09, t + 0.004);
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
  if (!on || !ctx || ctx.state !== "running") return;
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
    bell(nextBell, base);
    bell(nextBell + 0.03 + Math.random() * 0.02, base * 1.19);
    nextBell += interval * (0.9 + Math.random() * 0.2);
  }
}

export function thump(strength = 1) {
  if (!on || !ctx) return;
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
  // a puff of snow on top
  noise(t, 0.12, 900, 0.12 * strength);
}

export function crunch() {
  if (!on || !ctx) return;
  const t = ctx.currentTime + 0.01;
  for (let i = 0; i < 5; i++) noise(t + i * 0.025 + Math.random() * 0.01, 0.05, 1400 + Math.random() * 1600, 0.22);
  thump(0.4);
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
  src.start(t, Math.random() * 0.4);
  src.stop(t + dur + 0.02);
}
