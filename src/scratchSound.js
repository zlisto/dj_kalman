/**
 * Procedural turntable-style scratch: looped brown noise through a bandpass,
 * loudness and filter follow drag speed (Web Audio API).
 */

let audioCtx = null;
let noiseSource = null;
let gainNode = null;
let filterNode = null;
let noiseBuffer = null;

function getContext() {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  return audioCtx;
}

function makeBrownNoiseBuffer(ctx, durationSec = 2) {
  const rate = ctx.sampleRate;
  const n = Math.floor(rate * durationSec);
  const buf = ctx.createBuffer(1, n, rate);
  const d = buf.getChannelData(0);
  let brown = 0;
  for (let i = 0; i < n; i++) {
    const white = Math.random() * 2 - 1;
    brown = (brown + 0.02 * white) * 0.985;
    d[i] = Math.max(-1, Math.min(1, brown * 0.35));
  }
  return buf;
}

function ensureGraph() {
  const ctx = getContext();
  if (!ctx) return null;
  if (!noiseBuffer) {
    noiseBuffer = makeBrownNoiseBuffer(ctx, 2);
  }
  if (!gainNode) {
    gainNode = ctx.createGain();
    gainNode.gain.value = 0;
    filterNode = ctx.createBiquadFilter();
    filterNode.type = 'bandpass';
    filterNode.frequency.value = 1100;
    filterNode.Q.value = 1.35;
    noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;
    noiseSource.connect(filterNode);
    filterNode.connect(gainNode);
    gainNode.connect(ctx.destination);
    noiseSource.start(0);
  }
  return ctx;
}

/** Call on pointer down (user gesture unlocks AudioContext on many browsers). */
export function scratchSoundArm() {
  const ctx = ensureGraph();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
}

/**
 * @param {number} radPerSec — angular speed (absolute value typical ~0–40)
 * @param {number} deltaRad — last frame delta radians (for transient bite)
 */
export function scratchSoundUpdate(radPerSec, deltaRad) {
  const ctx = getContext();
  if (!ctx || !gainNode || !filterNode) return;
  const speed = Math.abs(radPerSec);
  const transient = Math.min(Math.abs(deltaRad) * 3.2, 0.35);
  const g = Math.min(
    0.55,
    0.04 + speed * 0.11 + transient,
  );
  const t = ctx.currentTime;
  gainNode.gain.cancelScheduledValues(t);
  gainNode.gain.setValueAtTime(gainNode.gain.value, t);
  gainNode.gain.linearRampToValueAtTime(g, t + 0.012);
  const f = Math.max(280, Math.min(450 + speed * 95, 3800));
  filterNode.frequency.cancelScheduledValues(t);
  filterNode.frequency.setValueAtTime(filterNode.frequency.value, t);
  filterNode.frequency.linearRampToValueAtTime(f, t + 0.02);
}

/** Fade scratch out quickly on release. */
export function scratchSoundStop() {
  const ctx = getContext();
  if (!ctx || !gainNode) return;
  const t = ctx.currentTime;
  gainNode.gain.cancelScheduledValues(t);
  gainNode.gain.setValueAtTime(gainNode.gain.value, t);
  gainNode.gain.linearRampToValueAtTime(0, t + 0.07);
}
