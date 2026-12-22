// Synthesises the sound track from out/events.json: node tools/audio.mjs out/audio.wav
import fs from 'node:fs';
import { flapPhase, flapAmp } from '../src/film.js';
const E = JSON.parse(fs.readFileSync('out/events.json')),
  SR = 48000,
  N = Math.ceil(E.DURATION * SR),
  L = new Float32Array(N),
  Rr = new Float32Array(N),
  WL = new Float32Array(N),
  WR = new Float32Array(N);
let s0 = 12345;
const rnd = () => ((s0 = (Math.imul(s0, 1664525) + 1013904223) | 0) >>> 0) / 2147483648 - 1,
  cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  sm = (a, b, x) => {
    const t = cl((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
const at = (i) => E.SHOTS[i].at,
  row = (t) => E.rows[Math.min(E.rows.length - 1, Math.max(0, Math.round(t * E.R)))],
  TAU = Math.PI * 2;
/** Mix `f(t)` in from time t0 for `d` seconds. wet: reverb send. */
function add(t0, d, g, pan, wet, f) {
  const a = Math.max(0, Math.floor(t0 * SR)),
    b = Math.min(N, Math.floor((t0 + d) * SR)),
    l = g * Math.cos(((pan + 1) * Math.PI) / 4),
    r = g * Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = a; i < b; i++) {
    const v = f(cl(i / SR - t0, 0, d));
    L[i] += v * l;
    Rr[i] += v * r;
    WL[i] += v * l * wet;
    WR[i] += v * r * wet;
  }
}
const svf = () => {
  let lo = 0,
    bd = 0;
  return (x, fc, q) => {
    const f = 2 * Math.sin((Math.PI * Math.min(fc, 9000)) / SR);
    lo += f * bd;
    const hi = x - lo - q * bd;
    bd += f * hi;
    return [lo, bd, hi];
  };
};
// wind and river beds
{
  const f = [svf(), svf()],
    g = [svf(), svf()],
    h = [svf(), svf()];
  let w = 0,
    riv = 0,
    sp = 15,
    haze = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    if (i % 64 === 0) {
      const r = row(t);
      if (r[2]) sp += (r[2] - sp) * 0.004;
      const T = r[1] === 7 ? 0.05 : r[1] === 5 ? 0.035 : r[1] === 0 || r[1] === 9 ? 0.035 : 0.055 + 0.006 * Math.max(0, sp - 14);
      w += (T - w) * 0.012;
      riv += ((r[1] === 0 || r[1] === 9 ? 0.05 : r[1] === 5 ? 0.012 : 0) - riv) * 0.006;
      haze = 0.5 + 0.5 * Math.sin(t * 0.9 + Math.sin(t * 0.37) * 2);
    }
    const fc = 260 + sp * 26 + 260 * haze;
    for (let c = 0; c < 2; c++) {
      const n = rnd(),
        a = f[c](n, fc, 0.7)[1],
        b = g[c](n, fc * 3.1, 0.35)[1] * 0.25,
        v = (a + b) * w * (0.7 + 0.5 * haze) * 1.7 + h[c](rnd(), 900 + 300 * Math.sin(t * 3.1 + c), 1.2)[1] * riv * 0.8;
      c ? (Rr[i] += v) : (L[i] += v);
    }
  }
}
// wing beats: one push of air per downstroke
{
  let pp = null;
  for (let i = 0; i < E.rows.length; i++) {
    const [w, sh, , d] = E.rows[i],
      t = i / E.R,
      ph = Math.floor((flapPhase(w) - Math.PI / 2 - 0.3) / TAU);
    if (pp !== null && ph !== pp[0] && sh === pp[1]) {
      const a = flapAmp(w),
        slow = sh === 7 ? 2.6 : 1,
        g = a * cl(9 / (d + 3), 0, 1.1) * 0.7;
      if (a > 0.2) {
        const f = svf(),
          q = svf(),
          len = 0.62 * slow;
        add(t, len, g, 0, 0.25, (x) => {
          const u = x / len,
            e = Math.sin(Math.PI * Math.pow(u, 0.6)) ** 2;
          return (f(rnd(), (180 + 420 * Math.sin(Math.PI * u)) / Math.sqrt(slow), 0.5)[1] * 1.0 + q(rnd(), 90, 0.8)[0] * 1.6) * e;
        });
      }
    }
    pp = [ph, sh];
  }
}
// feet
for (const [t, d, pan] of E.feet) {
  const g = 0.3 * cl(4 / (d + 1.5), 0, 1);
  if (g < 0.012) continue;
  const f = svf(),
    fr = 85 + 30 * rnd();
  add(
    t,
    0.12,
    g,
    pan * 0.7,
    0.1,
    (x) => Math.sin(TAU * fr * x * (1 - x * 2)) * Math.exp(-x * 42) + f(rnd(), 900, 0.9)[1] * 0.5 * Math.exp(-x * 60),
  );
}
// voices
function cry(t, g, len, f0, pan = 0, wet = 0.8) {
  let p = 0,
    m = 0;
  const a = svf(),
    b = svf(),
    c = svf();
  add(t, len, g, pan, wet, (x) => {
    const u = x / len,
      fr = f0 * (0.72 + 0.55 * Math.sin(Math.PI * Math.pow(u, 0.55)) - 0.25 * u) * (1 + 0.035 * Math.sin(TAU * 27 * x) * u);
    p += fr / SR;
    m += (fr * 0.503) / SR;
    const src = Math.tanh(3 * (Math.sin(TAU * p) + 0.6 * Math.sin(TAU * m) + 0.4 * Math.sin(TAU * p * 2.01))) + rnd() * (0.35 + 0.5 * u);
    const e = sm(0, 0.05, u) * sm(1, 0.55, u) * (0.8 + 0.2 * Math.sin(TAU * 41 * x));
    return (a(src, 1150, 0.35)[1] + 0.7 * b(src, 2350, 0.3)[1] + 0.35 * c(src, 480, 0.5)[1]) * e * 0.55;
  });
}
function squeal(t, g, f0, len, pan) {
  let p = 0;
  add(t, len, g, pan, 0.4, (x) => {
    const u = x / len;
    p += (f0 * (1 + 0.45 * Math.sin(Math.PI * u) + 0.06 * Math.sin(TAU * 33 * x))) / SR;
    return (Math.sin(TAU * p) + 0.4 * Math.sin(TAU * 2 * p) + 0.12 * rnd()) * cl(Math.sin(Math.PI * u)) ** 0.7;
  });
}
cry(5.05, 0.3, 1.5, 620, 0.1);
cry(at(3) + 7.9, 0.26, 0.9, 560);
cry(at(4) + 0.5, 0.42, 1.6, 680, -0.1);
cry(E.grab + 2.6, 0.42, 1.7, 640, -0.2);
cry(at(9) + 2.4, 0.34, 2.0, 590, 0.1, 1.2);
cry(at(9) + 5.4, 0.13, 1.8, 560, -0.2, 1.5);
{
  const a = at(5) + 3.45;
  for (let i = 0; i < 11; i++)
    squeal(a + i * 0.115 + 0.05 * rnd(), 0.055 + 0.03 * Math.abs(rnd()), 1250 + 420 * rnd(), 0.13 + 0.06 * Math.abs(rnd()), rnd() * 0.8);
  for (let i = 0; i < 9; i++) squeal(at(5) + 0.4 + i * 0.33 + 0.1 * rnd(), 0.018, 760 + 200 * rnd(), 0.1, rnd() * 0.7);
  for (let i = 0; i < 10; i++) squeal(at(6) + 0.3 + i * 0.6 + 0.2 * rnd(), 0.028, 1300 + 300 * rnd(), 0.15, rnd() * 0.6);
}
squeal(E.grab + 0.03, 0.13, 1180, 0.7, -0.1);
squeal(E.grab + 1.1, 0.06, 980, 0.5, -0.1);
squeal(at(8) + 0.7, 0.05, 900, 0.35, -0.2);
squeal(at(8) + 2.1, 0.035, 820, 0.4, -0.2);
{
  for (let t = 0.6; t < 6.4; t += 0.23 + 0.5 * Math.abs(rnd())) {
    const f = 2300 + 900 * rnd(),
      g = 0.01 + 0.01 * Math.abs(rnd()),
      pn = rnd();
    for (let j = 0; j < 3; j++) squeal(t + j * 0.085, g, f, 0.055, pn);
  }
  add(1.2, 3.2, 0.16, -0.5, 1, (x) => {
    const e = Math.sin((Math.PI * x) / 3.2) ** 2;
    return Math.tanh(2 * Math.sin(TAU * (62 * x + 3 * Math.sin(x * 1.4))) + 0.8 * Math.sin(TAU * 124.5 * x)) * e * 0.5;
  });
}
// heartbeat through the chase
const beat = (t, g) => {
  for (const [o, k] of [
    [0, 1],
    [0.17, 0.65],
  ])
    add(t + o, 0.22, g * k, 0, 0.05, (x) => Math.sin(TAU * (58 * x - 40 * x * x)) * Math.exp(-x * 17) * sm(0, 0.006, x));
};
{
  let t = at(6) + 0.15;
  while (t < at(7) - 0.1) {
    const u = (t - at(6)) / 6.4;
    beat(t, 0.32 + 0.14 * u);
    t += 0.6 - 0.23 * u;
  }
}
// eye blink, shadow, strike
const boom = (t, g, f0, len) =>
    add(t, len, g, 0, 0.5, (x) =>
      Math.tanh(2.2 * Math.sin(TAU * (f0 * x + f0 * 0.06 * (1 - Math.exp(-x * 24)))) * Math.exp(((-x * 3.6) / len) * 1.6)),
    ),
  swell = (t, len, g, f) => {
    const s = svf();
    add(t - len, len, g, 0, 0.4, (x) => s(rnd(), 200 + f * (x / len) ** 2, 0.5)[1] * (x / len) ** 3);
  };
swell(at(3), 1.2, 0.14, 900);
boom(at(3) + 6.9, 0.26, 52, 1.6);
boom(at(4), 0.3, 42, 1.8);
{
  const s = svf();
  add(at(5) + 2.55, 1.0, 0.75, 0, 0.4, (x) => s(rnd(), 130 + 260 * Math.sin(Math.PI * x), 0.6)[1] * Math.sin(Math.PI * x) ** 2 * 1.5);
}
swell(at(7), 1.5, 0.85, 3600);
boom(at(7), 0.35, 40, 2.4);
swell(E.grab, 1.0, 0.5, 1500);
boom(E.grab, 0.85, 38, 3.4);
{
  const s = svf();
  add(E.grab - 0.01, 0.5, 0.75, -0.1, 0.3, (x) => s(rnd(), 2600 * Math.exp(-x * 9) + 200, 0.6)[0] * Math.exp(-x * 11));
  add(E.grab, 0.05, 0.6, 0, 0.3, (x) => rnd() * Math.exp(-x * 160));
}
// score: low drone, drums for the hunt, open chords at the end
const hz = (n) => 440 * 2 ** ((n - 69) / 12);
function pad(t0, d, notes, g, fc0, fc1) {
  notes.forEach((n, k) =>
    [-0.06, 0.06].forEach((dt, j) => {
      let p = Math.abs(rnd());
      const f = svf(),
        fr = hz(n + dt);
      add(t0, d, (g * 0.42) / notes.length, j ? 0.5 : -0.5, 0.6, (x) => {
        const u = x / d;
        p = (p + (fr * (1 + 0.0015 * Math.sin(x * 4.1 + k))) / SR) % 1;
        const saw = 2 * p - 1;
        return f(saw, fc0 + (fc1 - fc0) * u + 40 * Math.sin(x * 0.8 + k), 0.8)[0] * sm(0, 0.22, u) * sm(1, 0.78, u);
      });
    }),
  );
}
pad(0, 8.6, [38, 45, 50, 57, 62], 0.62, 350, 900);
pad(6.4, 8.2, [34, 46, 50, 53, 62], 0.58, 600, 1100);
pad(12.8, 5.8, [38, 45, 50, 53], 0.52, 700, 260);
pad(17.4, 7.4, [38, 45, 52], 0.4, 240, 420);
pad(24.0, 8.4, [37, 44, 50, 53], 0.5, 300, 900);
pad(31.2, 6.2, [38, 45, 51], 0.34, 260, 500);
pad(36.6, 7.3, [38, 45, 50, 53, 57], 0.56, 400, 1800);
pad(E.grab, 6, [34, 41, 46, 50], 0.5, 900, 380);
pad(at(8) - 0.6, 7.4, [31, 43, 50, 55, 58], 0.5, 420, 800);
pad(at(9) - 0.8, 9.4, [38, 45, 50, 54, 57, 62, 66], 0.72, 500, 1600);
const drum = (t, g, f = 62, pan = 0) => {
  const s = svf();
  add(
    t,
    0.75,
    g,
    pan,
    0.45,
    (x) => Math.sin(TAU * (f * x + 1.1 * (1 - Math.exp(-x * 34)))) * Math.exp(-x * 7.5) + s(rnd(), 700, 0.8)[1] * 0.5 * Math.exp(-x * 45),
  );
};
const pat = [1, 0, 0.45, 0.7, 0, 0.5, 0.9, 0.4],
  B = 0.2;
for (let t = at(4), i = 0; t < at(5) - 0.1; t += B * 2, i++) if (pat[i % 8] > 0.4) drum(t, 0.3 * pat[i % 8], 56, ((i % 3) - 1) * 0.3);
for (let t = at(5) + 3.5, i = 0; t < at(7) - 0.25; t += B, i++) {
  const u = sm(at(5) + 3.5, at(7), t),
    g = pat[i % 8] || (u > 0.5 ? 0.28 : 0);
  if (g) drum(t, g * (0.26 + 0.3 * u), i % 8 === 0 ? 50 : 68 + (i % 3) * 9, ((i % 5) - 2) * 0.22);
}
for (const [o, g] of [
  [0, 0.4],
  [2.4, 0.22],
  [4.8, 0.18],
])
  drum(at(9) + o, g, 46);
// reverb and output
for (const [w, o, seed] of [
  [WL, L, 0],
  [WR, Rr, 23],
]) {
  const wet = new Float32Array(N);
  for (const [d0, fb] of [
    [1687, 0.8],
    [1931, 0.79],
    [2293, 0.78],
    [2741, 0.77],
  ]) {
    const d = d0 * 2 + seed,
      b = new Float32Array(d);
    let p = 0,
      lp = 0;
    for (let i = 0; i < N; i++) {
      const y = b[p];
      lp += (y - lp) * 0.35;
      b[p] = w[i] + lp * fb;
      wet[i] += y * 0.25;
      p = (p + 1) % d;
    }
  }
  for (const d of [556, 225]) {
    const b = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < N; i++) {
      const y = b[p],
        x = wet[i];
      wet[i] = y - 0.5 * x;
      b[p] = x + 0.5 * wet[i];
      p = (p + 1) % d;
    }
  }
  for (let i = 0; i < N; i++) o[i] += wet[i] * 0.55;
}
const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + N * 4, 4);
buf.write('WAVEfmt ', 8);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36);
buf.writeUInt32LE(N * 4, 40);
let pk = 0,
  bad = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR,
    f = sm(0, 0.8, t) * sm(E.DURATION, E.DURATION - 1.6, t);
  for (const [c, a] of [
    [0, L],
    [1, Rr],
  ]) {
    let v = a[i];
    if (!Number.isFinite(v)) {
      bad++;
      v = 0;
    }
    pk = Math.max(pk, Math.abs(v));
    buf.writeInt16LE(Math.round(Math.tanh(v * 0.95) * f * 32000), 44 + i * 4 + c * 2);
  }
}
fs.writeFileSync(process.argv[2] ?? 'out/audio.wav', buf);
console.log('peak before limiter', pk.toFixed(2), 'bad samples', bad);
