import fs from 'node:fs';
import path from 'node:path';

// Original, lyric-free dark trap/electronic score written for the 120 BPM edit.
// It uses synthesized oscillators and noise only; no sampled commercial song.
const sampleRate = 44100;
const seconds = 28;
const bpm = 120;
const beat = 60 / bpm;
const count = Math.floor(sampleRate * seconds);
const left = new Float32Array(count);
const right = new Float32Array(count);
let seed = 0x5f3759df;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const add = (start, duration, fn, pan = 0, gain = 1) => {
  const from = Math.max(0, Math.floor(start * sampleRate));
  const len = Math.min(Math.floor(duration * sampleRate), count - from);
  const l = Math.sqrt((1 - pan) * 0.5) * gain;
  const r = Math.sqrt((1 + pan) * 0.5) * gain;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const value = fn(t, i, len);
    left[from + i] += value * l;
    right[from + i] += value * r;
  }
};

// Four-on-the-floor half-time kick and a short, bright impact.
for (let b = 0; b < seconds / beat; b++) {
  const t = b * beat;
  if (b % 4 === 0 || b % 4 === 2) {
    add(t, 0.34, (x) => {
      const phase = 2 * Math.PI * (48 * x - 29 * (1 - Math.exp(-x * 23)) / 23);
      const env = Math.exp(-x * 12.5);
      return Math.sin(phase) * env * 0.76 + Math.sin(2 * phase) * env * 0.07;
    }, -0.03, 0.9);
  }
  if (b % 4 === 1 || b % 4 === 3) {
    add(t, 0.19, (x) => {
      const n = random() * 2 - 1;
      const snap = Math.sin(2 * Math.PI * 185 * x);
      return (n * 0.57 + snap * 0.43) * Math.exp(-x * 24);
    }, b % 2 ? 0.12 : -0.12, 0.48);
  }
}

// Fine ticking hats on eighth notes with alternating stereo and accents.
for (let step = 0; step < seconds / beat * 2; step++) {
  const t = step * beat / 2;
  const accent = step % 4 === 2 ? 0.12 : step % 2 ? 0.055 : 0.085;
  add(t, 0.055, (x) => {
    const n = random() * 2 - 1;
    return (n * 0.72 + Math.sin(2 * Math.PI * 8200 * x) * 0.28) * Math.exp(-x * 77);
  }, step % 2 ? 0.35 : -0.35, accent);
}

// A minor C-based arp and low bass pulse. Notes land on the eighth-note grid.
const scale = [48, 55, 58, 63, 60, 67, 70, 63, 48, 55, 58, 65, 60, 67, 70, 75];
for (let step = 0; step < seconds / beat * 2; step++) {
  const t = step * beat / 2;
  const note = midi(scale[step % scale.length]);
  const pan = Math.sin(step * 1.7) * 0.38;
  add(t, 0.24, (x) => {
    const env = Math.exp(-x * 12.5) * Math.min(1, x * 140);
    const fundamental = Math.sin(2 * Math.PI * note * x);
    const overtone = Math.sin(2 * Math.PI * note * 2.01 * x) * 0.28;
    const edge = Math.sin(2 * Math.PI * note * 3.02 * x) * 0.09;
    return (fundamental + overtone + edge) * env;
  }, pan, 0.15);
  if (step % 4 === 0) {
    const bass = midi(36 + (step % 16 === 12 ? 3 : 0));
    add(t, 0.34, (x) => Math.sin(2 * Math.PI * bass * x) * Math.exp(-x * 7.4), 0, 0.32);
  }
}

// Soft chord swells and reverse-like noise lifts before four scene cuts.
for (let bar = 0; bar < seconds / 2; bar++) {
  const t = bar * 2;
  const chord = [midi(48), midi(51), midi(55), midi(58)];
  chord.forEach((freq, i) => add(t, 1.85, (x) => {
    const env = Math.sin(Math.PI * Math.min(1, x / 1.85)) ** 1.5;
    const wobble = 1 + 0.003 * Math.sin(2 * Math.PI * 0.5 * x + i);
    return Math.sin(2 * Math.PI * freq * wobble * x) * env;
  }, (i - 1.5) * 0.2, 0.035));
}
for (const cut of [4, 15, 22]) {
  add(cut - 0.8, 0.8, (x, i, len) => {
    const n = random() * 2 - 1;
    const ramp = x / (len / sampleRate);
    return n * ramp * ramp * Math.sin(2 * Math.PI * (150 + 300 * ramp) * x) * 0.25;
  }, 0, 0.24);
  add(cut, 0.5, (x) => Math.sin(2 * Math.PI * (88 - 52 * x) * x) * Math.exp(-x * 6), 0, 0.32);
}

// Small master lift and a limiter-shaped tanh avoid clipping.
const data = Buffer.alloc(44 + count * 4);
data.write('RIFF', 0); data.writeUInt32LE(36 + count * 4, 4); data.write('WAVE', 8);
data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20);
data.writeUInt16LE(2, 22); data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * 4, 28);
data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(count * 4, 40);
for (let i = 0; i < count; i++) {
  const fade = Math.min(1, i / (sampleRate * 0.035), (count - i) / (sampleRate * 0.5));
  const duck = 1 - Math.max(0, 1 - ((i / sampleRate) % beat) / 0.09) * 0.16;
  const l = Math.tanh(left[i] * 1.65 * duck) * fade;
  const r = Math.tanh(right[i] * 1.65 * duck) * fade;
  data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(l * 32767))), 44 + i * 4);
  data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(r * 32767))), 46 + i * 4);
}
const output = path.resolve('public/revenge-style-demo.wav');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, data);
console.log(`Wrote ${output} (${seconds}s, ${bpm} BPM, original instrumental)`);
