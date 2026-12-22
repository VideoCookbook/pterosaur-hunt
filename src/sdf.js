// Organic bodies: round cones joined by a smooth minimum, meshed with surface nets and skinned by distance to each bone.
import * as THREE from 'three';
import { clamp } from './util.js';

/** prim: {bone, a, b, ra, rb, k, sx, sy}. sx/sy flatten the section about the segment. */
export const cone = (bone, a, b, ra, rb, o = {}) => ({ bone, a, b, ra, rb, k: 0.05, sx: 1, sy: 1, ...o });
export const mirror = (ps) =>
  ps.flatMap((p) => [p, { ...p, bone: p.bone.replace(/L$/, 'R'), a: [-p.a[0], p.a[1], p.a[2]], b: [-p.b[0], p.b[1], p.b[2]] }]);

function dist(p, x, y, z) {
  const [ax, ay, az] = p.a,
    bx = p.b[0] - ax,
    by = p.b[1] - ay,
    bz = p.b[2] - az;
  let px = x - ax,
    py = y - ay,
    pz = z - az;
  const l2 = bx * bx + by * by + bz * bz || 1e-9;
  const h = clamp((px * bx + py * by + pz * bz) / l2);
  px = (px - bx * h) / p.sx;
  py = (py - by * h) / p.sy;
  pz -= bz * h;
  return (Math.sqrt(px * px + py * py + pz * pz) - (p.ra + (p.rb - p.ra) * h)) * Math.min(p.sx, p.sy, 1);
}

export function buildBody({ prims, cuts = [], bones, cell, color, soft = 0.25, displace }) {
  const field = (x, y, z) => {
    let d = 1e3;
    for (const p of prims) {
      const e = dist(p, x, y, z),
        k = p.k,
        h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    for (const c of cuts) d = Math.max(d, -dist(c, x, y, z));
    return displace ? d + displace(x, y, z) : d;
  };
  const lo = [1e9, 1e9, 1e9],
    hi = [-1e9, -1e9, -1e9];
  for (const p of prims)
    for (let i = 0; i < 3; i++) {
      const m = cell * 3 + p.k * 0.3;
      lo[i] = Math.min(lo[i], p.a[i] - p.ra * 1.02 - m, p.b[i] - p.rb - m);
      hi[i] = Math.max(hi[i], p.a[i] + p.ra + m, p.b[i] + p.rb + m);
    }
  const n = lo.map((l, i) => Math.ceil((hi[i] - l) / cell) + 1),
    [nx, ny, nz] = n,
    F = new Float32Array(nx * ny * nz);
  // coarse pass skips blocks far from the surface
  const B = 6;
  for (let k0 = 0; k0 < nz; k0 += B)
    for (let j0 = 0; j0 < ny; j0 += B)
      for (let i0 = 0; i0 < nx; i0 += B) {
        const c = field(lo[0] + (i0 + B / 2) * cell, lo[1] + (j0 + B / 2) * cell, lo[2] + (k0 + B / 2) * cell),
          far = Math.abs(c) > cell * B * 2.2;
        for (let k = k0; k < Math.min(nz, k0 + B); k++)
          for (let j = j0; j < Math.min(ny, j0 + B); j++)
            for (let i = i0; i < Math.min(nx, i0 + B); i++)
              F[(k * ny + j) * nx + i] = far ? c : field(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
      }
  const V = new Int32Array(nx * ny * nz).fill(-1),
    pos = [],
    idx = [],
    C = [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [0, 0, 1],
      [1, 0, 1],
      [0, 1, 1],
      [1, 1, 1],
    ];
  const E = [
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
      [0, 2],
      [1, 3],
      [4, 6],
      [5, 7],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ],
    f = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        const o = (k * ny + j) * nx + i;
        for (let c = 0; c < 8; c++) {
          f[c] = F[o + C[c][0] + C[c][1] * nx + C[c][2] * nx * ny];
          if (f[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let x = 0,
          y = 0,
          z = 0,
          m = 0;
        for (const [a, b] of E)
          if (f[a] < 0 !== f[b] < 0) {
            const t = f[a] / (f[a] - f[b]);
            x += C[a][0] + (C[b][0] - C[a][0]) * t;
            y += C[a][1] + (C[b][1] - C[a][1]) * t;
            z += C[a][2] + (C[b][2] - C[a][2]) * t;
            m++;
          }
        V[o] = pos.length / 3;
        pos.push(lo[0] + (i + x / m) * cell, lo[1] + (j + y / m) * cell, lo[2] + (k + z / m) * cell);
      }
  const st = [1, nx, nx * ny];
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const o = (k * ny + j) * nx + i;
        for (let ax = 0; ax < 3; ax++) {
          const a = F[o] < 0,
            b = F[o + st[ax]] < 0;
          if (a === b) continue;
          const u = st[(ax + 1) % 3],
            v = st[(ax + 2) % 3],
            q = [V[o], V[o - u], V[o - u - v], V[o - v]];
          if (q.some((t) => t < 0)) continue;
          a ? idx.push(q[0], q[1], q[2], q[0], q[2], q[3]) : idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
        }
      }
  const N = pos.length / 3,
    nor = new Float32Array(N * 3),
    col = new Float32Array(N * 3),
    si = new Uint16Array(N * 4),
    sw = new Float32Array(N * 4);
  const bi = Object.fromEntries(bones.map((b, i) => [b[0], i])),
    bd = new Float64Array(bones.length),
    e = cell * 0.7;
  for (let v = 0; v < N; v++) {
    let x = pos[v * 3],
      y = pos[v * 3 + 1],
      z = pos[v * 3 + 2];
    let gx, gy, gz;
    for (let it = 0; it < 2; it++) {
      gx = field(x + e, y, z) - field(x - e, y, z);
      gy = field(x, y + e, z) - field(x, y - e, z);
      gz = field(x, y, z + e) - field(x, y, z - e);
      const l = 1 / (Math.hypot(gx, gy, gz) || 1);
      gx *= l;
      gy *= l;
      gz *= l;
      if (it === 0) {
        const d = clamp(field(x, y, z), -cell * 0.6, cell * 0.6) * 0.8;
        x -= gx * d;
        y -= gy * d;
        z -= gz * d;
      }
    }
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
    nor.set([gx, gy, gz], v * 3);
    let ao = 0;
    for (const h of [2, 5, 11]) ao += clamp(field(x + gx * h * cell, y + gy * h * cell, z + gz * h * cell) / (h * cell));
    ao = 0.35 + 0.65 * (ao / 3);
    const c = color(x, y, z, gx, gy, gz);
    col[v * 3] = c[0] * ao;
    col[v * 3 + 1] = c[1] * ao;
    col[v * 3 + 2] = c[2] * ao;
    bd.fill(1e3);
    let mn = 1e3,
      r = 0.05;
    for (const p of prims) {
      const d = dist(p, x, y, z),
        b = bi[p.bone];
      if (d < bd[b]) bd[b] = d;
      if (d < mn) {
        mn = d;
        r = Math.max(p.ra, p.rb);
      }
    }
    const s = soft * r,
      w = [...bd]
        .map((d, i) => [Math.exp(-(d - mn) / s), i])
        .sort((a, b) => b[0] - a[0])
        .slice(0, 4),
      t = w.reduce((a, q) => a + q[0], 0);
    w.forEach((q, i) => {
      si[v * 4 + i] = q[1];
      sw[v * 4 + i] = q[0] / t;
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(idx);
  return g;
}

const _q = new THREE.Quaternion(),
  _v = new THREE.Vector3();
/** Every bone rests with identity rotation in model space, so poses are written as model-space rotations. */
export class Rig {
  constructor(defs) {
    // [name, parent, [x,y,z]]
    this.defs = defs;
    this.group = new THREE.Group();
    this.b = {};
    this.rest = {};
    this.q = {};
    this.p = {};
    this.par = {};
    for (const [n, par, r] of defs) {
      const o = new THREE.Bone(),
        v = new THREE.Vector3(...r);
      o.name = n;
      this.b[n] = o;
      this.rest[n] = v;
      this.par[n] = par;
      this.q[n] = new THREE.Quaternion();
      this.p[n] = v.clone();
      if (par) {
        this.b[par].add(o);
        o.position.copy(v).sub(this.rest[par]);
      } else {
        this.group.add(o);
        o.position.copy(v);
      }
    }
    this.group.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(defs.map((d) => this.b[d[0]]));
  }
  mesh(geo, mat, shadow = true) {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.bind(this.skeleton, new THREE.Matrix4());
    m.frustumCulled = false;
    m.castShadow = shadow;
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }
  /** set: {bone: model-space quaternion}; bones that are not set follow their parent. */
  apply(set, rootOffset) {
    for (const [n, par] of this.defs) {
      const q = this.q[n];
      if (set[n]) q.copy(set[n]);
      else if (par) q.copy(this.q[par]);
      else q.identity();
      if (par) {
        this.b[n].quaternion.copy(_q.copy(this.q[par]).invert()).multiply(q);
        this.p[n].copy(_v.copy(this.rest[n]).sub(this.rest[par]).applyQuaternion(this.q[par]).add(this.p[par]));
      } else {
        this.b[n].quaternion.copy(q);
        this.p[n].copy(this.rest[n]);
        if (rootOffset) this.p[n].add(rootOffset);
        this.b[n].position.copy(this.p[n]);
      }
    }
  }
}
/** Two-bone solve in the plane holding `pole`. Returns the middle joint. */
export function ik2(a, c, l1, l2, pole, out) {
  const d = _v.copy(c).sub(a);
  let L = d.length();
  const m = (l1 + l2) * 0.999;
  if (L > m) {
    c.copy(a).addScaledVector(d, m / L);
    L = m;
    d.copy(c).sub(a);
  }
  d.divideScalar(L);
  const x = (l1 * l1 - l2 * l2 + L * L) / (2 * L),
    h = Math.sqrt(Math.max(0, l1 * l1 - x * x)),
    n = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return out.copy(a).addScaledVector(d, x).addScaledVector(n, h);
}
