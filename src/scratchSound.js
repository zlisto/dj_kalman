/**
 * Procedural turntable-style scratch: looped brown noise through a bandpass,
 * loudness and filter follow drag speed (Web Audio API).
 */

let audioCtx = null;
let noiseSource = null;
let gainNode = null;
let filterNode = null;
let compressorNode = null;
let noiseBuffer = null;
let resumePromise = null;

function getContext() {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  return audioCtx;
}

/** Must run from a user gesture; resolves when context can output audio. */
export async function scratchSoundArm() {
  const ctx = ensureGraph();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    if (!resumePromise) {
      resumePromise = ctx.resume().finally(() => {
        resumePromise = null;
      });
    }
    await resumePromise;
  }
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
    d[i] = Math.max(-1, Math.min(1, brown * 0.55));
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
    filterNode.frequency.value = 1400;
    filterNode.Q.value = 0.85;
    compressorNode = ctx.createDynamicsCompressor();
    compressorNode.threshold.value = -18;
    compressorNode.knee.value = 12;
    compressorNode.ratio.value = 3;
    compressorNode.attack.value = 0.003;
    compressorNode.release.value = 0.12;
    noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;
    noiseSource.connect(filterNode);
    filterNode.connect(gainNode);
    gainNode.connect(compressorNode);
    compressorNode.connect(ctx.destination);
    noiseSource.start(0);
  }
  return ctx;
}

function ensureRunning() {
  const ctx = getContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume();
  }
}

/**
 * @param {number} radPerSec — angular speed
 * @param {number} deltaRad — last frame delta radians
 */
export function scratchSoundUpdate(radPerSec, deltaRad) {
  ensureRunning();
  const ctx = getContext();
  if (!ctx || !gainNode || !filterNode) return;
  const speed = Math.abs(radPerSec);
  const transient = Math.min(Math.abs(deltaRad) * 4.5, 0.5);
  const g = Math.min(
    0.92,
    0.12 + speed * 0.22 + transient,
  );
  const t = ctx.currentTime;
  gainNode.gain.cancelScheduledValues(t);
  gainNode.gain.setValueAtTime(gainNode.gain.value, t);
  gainNode.gain.linearRampToValueAtTime(g, t + 0.01);
  const f = Math.max(350, Math.min(520 + speed * 120, 4200));
  filterNode.frequency.cancelScheduledValues(t);
  filterNode.frequency.setValueAtTime(filterNode.frequency.value, t);
  filterNode.frequency.linearRampToValueAtTime(f, t + 0.018);
}

export function scratchSoundStop() {
  const ctx = getContext();
  if (!ctx || !gainNode) return;
  const t = ctx.currentTime;
  gainNode.gain.cancelScheduledValues(t);
  gainNode.gain.setValueAtTime(gainNode.gain.value, t);
  gainNode.gain.linearRampToValueAtTime(0, t + 0.06);
}
