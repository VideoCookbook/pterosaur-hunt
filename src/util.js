import * as THREE from 'three';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const TAU = Math.PI * 2;

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const P = new Uint8Array(512);
{
  const r = rng(1337),
    a = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  for (let i = 0; i < 512; i++) P[i] = a[i & 255];
}
const G2 = [...Array(16)].map((_, i) => [Math.cos((i / 16) * TAU), Math.sin((i / 16) * TAU)]);
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Gradient noise, about -1..1; `per` makes it tile. */
export function noise2(x, y, per = 256) {
  let xi = Math.floor(x),
    yi = Math.floor(y);
  const xf = x - xi,
    yf = y - yi;
  const w = (v) => ((v % per) + per) % per;
  const x0 = w(xi),
    x1 = w(xi + 1),
    y0 = w(yi),
    y1 = w(yi + 1);
  const g = (a, b, dx, dy) => {
    const q = G2[P[P[a & 255] + (b & 255)] & 15];
    return q[0] * dx + q[1] * dy;
  };
  const u = fade(xf),
    v = fade(yf);
  return 1.5 * mix(mix(g(x0, y0, xf, yf), g(x1, y0, xf - 1, yf), u), mix(g(x0, y1, xf, yf - 1), g(x1, y1, xf - 1, yf - 1), u), v);
}
export function fbm(x, y, oct = 5, per = 256) {
  let a = 0.5,
    s = 0,
    f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x * f, y * f, per * f);
    a *= 0.5;
    f *= 2;
  }
  return s;
}
export function ridged(x, y, oct = 6) {
  let a = 0.5,
    s = 0,
    f = 1,
    w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(noise2(x * f + i * 17.3, y * f - i * 9.1));
    n *= n * w;
    w = clamp(n * 1.8);
    s += n * a;
    a *= 0.5;
    f *= 2.03;
  }
  return s;
}
export const noise3 = (x, y, z) =>
  (noise2(x + z * 0.71, y - z * 0.53) + noise2(y + 31.4 + x * 0.37, z + 11.2) + noise2(z - 7.7 + y * 0.41, x + 47.1)) / 1.9;

/** Piecewise keys [[t, v], ...] with smoothstep easing between them. */
export function key(t, ks) {
  if (t <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++)
    if (t < ks[i][0]) {
      const a = ks[i - 1],
        b = ks[i];
      return mix(a[1], b[1], smooth(a[0], b[0], t));
    }
  return ks[ks.length - 1][1];
}

/** Cubic Hermite spline through [t, x, y, z] keys with finite-difference tangents. */
export function spline(ks) {
  const n = ks.length,
    m = [];
  for (let i = 0; i < n; i++) {
    const a = ks[Math.max(0, i - 1)],
      c = ks[Math.min(n - 1, i + 1)],
      b = ks[i],
      v = [];
    for (let k = 1; k < 4; k++) {
      if (i === 0 || i === n - 1) v.push((c[k] - a[k]) / (c[0] - a[0]));
      else {
        const h0 = b[0] - a[0],
          h1 = c[0] - b[0],
          d0 = (b[k] - a[k]) / h0,
          d1 = (c[k] - b[k]) / h1;
        v.push((d0 * h1 + d1 * h0) / (h0 + h1));
      }
    }
    m.push(v);
  }
  return (t, out) => {
    let i = 0;
    while (i < n - 2 && t > ks[i + 1][0]) i++;
    const a = ks[i],
      b = ks[i + 1],
      h = b[0] - a[0],
      s = (t - a[0]) / h;
    const r = [0, 0, 0];
    if (s < 0) for (let k = 0; k < 3; k++) r[k] = a[k + 1] + m[i][k] * (t - a[0]);
    else if (s > 1) for (let k = 0; k < 3; k++) r[k] = b[k + 1] + m[i + 1][k] * (t - b[0]);
    else {
      const s2 = s * s,
        s3 = s2 * s;
      for (let k = 0; k < 3; k++)
        r[k] =
          (2 * s3 - 3 * s2 + 1) * a[k + 1] + (s3 - 2 * s2 + s) * h * m[i][k] + (3 * s2 - 2 * s3) * b[k + 1] + (s3 - s2) * h * m[i + 1][k];
    }
    return out.set(r[0], r[1], r[2]);
  };
}

function tex(data, n, srgb = false) {
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** R soft fbm, G ridged, B fine grain, A large blotches. All tile. */
export function makeNoiseTex(n = 512) {
  const d = new Uint8Array(n * n * 4),
    r = rng(5);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4,
        u = x / n,
        v = y / n,
        c = (q) => clamp(q) * 255;
      d[i] = c(0.5 + 0.75 * fbm(u * 8, v * 8, 6, 8));
      d[i + 1] = c(1 - Math.abs(1.7 * fbm(u * 6 + 3, v * 6, 5, 6)));
      d[i + 2] = c(0.5 + 0.5 * fbm(u * 64, v * 64, 2, 64) + 0.25 * (r() - 0.5));
      d[i + 3] = c(0.5 + 0.9 * fbm(u * 4 + 9, v * 4 + 5, 3, 4));
    }
  return tex(d, n);
}
/** Normal map of a tiling height field (z up in blue). */
export function makeNormalTex(h, n = 512, s = 4) {
  const H = new Float32Array(n * n),
    d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) H[y * n + x] = h(x / n, y / n);
  const at = (x, y) => H[((y + n) % n) * n + ((x + n) % n)];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * s,
        dy = (at(x, y - 1) - at(x, y + 1)) * s,
        l = 1 / Math.hypot(dx, dy, 1),
        i = (y * n + x) * 4;
      d[i] = (dx * l * 0.5 + 0.5) * 255;
      d[i + 1] = (dy * l * 0.5 + 0.5) * 255;
      d[i + 2] = (l * 0.5 + 0.5) * 255;
      d[i + 3] = clamp(H[y * n + x]) * 255;
    }
  return tex(d, n);
}
/** Skin scales: R cell height, G cell random, B wrinkles. */
export function makeScaleTex(n = 512, cells = 28) {
  const r = rng(77),
    pts = [];
  for (let i = 0; i < cells * cells; i++) pts.push([r(), r(), r()]);
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (x / n) * cells,
        v = (y / n) * cells,
        cx = Math.floor(u),
        cy = Math.floor(v);
      let f1 = 9,
        f2 = 9,
        id = 0;
      for (let j = -1; j < 2; j++)
        for (let i = -1; i < 2; i++) {
          const p = pts[((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)],
            q = Math.hypot(cx + i + p[0] - u, cy + j + p[1] - v);
          if (q < f1) {
            f2 = f1;
            f1 = q;
            id = p[2];
          } else if (q < f2) f2 = q;
        }
      const i = (y * n + x) * 4;
      d[i] = clamp((f2 - f1) * 1.6) ** 0.6 * 255;
      d[i + 1] = id * 255;
      d[i + 2] = clamp(1 - 2.2 * Math.abs(fbm((x / n) * 5, (y / n) * 14, 5, 5))) * 255;
      d[i + 3] = 255;
    }
  return tex(d, n);
}
