// Everything that moves is a pure function of world time `w`; every shot maps film time to world time and places a camera.
import * as THREE from 'three';
import { clamp, mix, smooth, key, spline, rng, TAU, noise2 } from './util.js';
import { height, riverX, HX, HZ } from './world.js';
import { PREY_HIP } from './creatures.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z),
  UP = V(0, 1, 0);
export const T_GRAB = 49,
  T_ALARM = 42.55;
const path = spline([
  [0, riverX(-812) + 4, 15, -812],
  [5.5, riverX(-716) + 8, 17, -716],
  [12, 16, 48, -600],
  [20, 6, 82, -468],
  [28, 2, 92, -338],
  [36, HX - 96, 82, -214],
  [39, HX - 72, 63, -146],
  [42, HX - 42, 46, -70],
  [44.3, HX - 18, 17.5, -30],
  [46, HX - 7, 6.6, 3],
  [47.5, HX - 1, 5.0, 31],
  [49, HX + 1, 4.85, 57],
  [50.6, HX + 2, 6.6, 82],
  [54, HX - 3, 16, 131],
  [57, HX - 14, 27, 166],
  [60, HX - 38, 25, 182],
  [63, HX - 57, 15.5, 152],
  [66, HX - 62, 19, 106],
  [70, HX - 84, 38, 66],
  [73.6, HX - 110, 60, 27],
  [78, HX - 150, 85, -30],
  [84, HX - 200, 110, -100],
]);

const AMP = [
  [0, 0.55],
  [3, 0.8],
  [6.5, 0.75],
  [9, 0.35],
  [10.5, 0.7],
  [14, 0.75],
  [16, 0.5],
  [18, 0.1],
  [25.5, 0.1],
  [27, 0.55],
  [30.5, 0.5],
  [32, 0.06],
  [37, 0],
  [44.3, 0.04],
  [45.4, 0.35],
  [46.4, 0.62],
  [47.8, 0.45],
  [48.7, 0.1],
  [49.15, 0.25],
  [49.7, 1.0],
  [57, 0.95],
  [62, 0.75],
  [70, 0.62],
  [80, 0.6],
];
const FRQ = [
  [0, 0.85],
  [16, 0.72],
  [30, 0.75],
  [44, 0.9],
  [45.5, 1.35],
  [48.5, 1.1],
  [49.6, 1.45],
  [57, 1.2],
  [63, 0.85],
  [80, 0.8],
];
const FOLD = [
  [36.1, 0],
  [37.7, 0.82],
  [42.3, 0.66],
  [44.4, 0.12],
  [45.2, 0],
];
const JAW = [
  [46.9, 0],
  [48.3, 0.4],
  [48.93, 0.46],
  [49.05, 0.235],
  [50, 0.225],
  [90, 0.225],
];
const phaseT = [];
{
  let p = -0.6;
  for (let i = 0; i <= 90 * 60; i++) {
    phaseT.push(p);
    p += (TAU * key(i / 60, FRQ)) / 60;
  }
}
export const flapPhase = (w) => {
  const x = clamp(w * 60, 0, phaseT.length - 2),
    i = x | 0;
  return mix(phaseT[i], phaseT[i + 1], x - i);
};
export const flapAmp = (w) => key(w, AMP);

const mat = new THREE.Matrix4();
const look = (dir, up = UP) => {
  const z = dir.clone().normalize(),
    x = up.clone().cross(z).normalize(),
    y = z.clone().cross(x);
  return new THREE.Quaternion().setFromRotationMatrix(mat.makeBasis(x, y, z));
};
const rot = (rx, ry = 0, rz = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));

/** Swing of the carried prey: struggling at first, then hanging and following the wing beats. */
const swing = (w) => {
  const a = Math.max(0, w - T_GRAB);
  return 0.34 * Math.sin(w * 7.5) * Math.exp(-a * 0.35) + 0.16 * Math.sin(flapPhase(w) - 0.9) * smooth(0, 1, a);
};

export class Film {
  constructor({ ptero, prey, sauropods, trikes, camera }) {
    Object.assign(this, { ptero, prey, sauropods, trikes, camera });
    const r = rng(12);
    this.herd = [];
    let guard = 0;
    while (this.herd.length < prey.length - 1 && guard++ < 5000) {
      const x = HX + (r() - 0.5) * 25,
        z = 1 + (r() - 0.5) * 31;
      if (this.herd.some((h) => Math.hypot(h.x - x, h.z - z) < 2.6) || Math.hypot(x - HX - 3, z - 6) < 2.6) continue;
      this.herd.push({ x, z });
    }
    this.herd.forEach((h, i) =>
      Object.assign(h, {
        yaw: r() * TAU,
        dir: Math.sign(h.x - HX || 1) * (0.16 + 0.34 * r()),
        sp: 7.2 + r() * 1.6,
        al: T_ALARM + 0.12 + r() * 0.42,
        sc: 1.02 + r() * 0.32,
        ph: r(),
        zz: r() * 6,
      }),
    );
    this.tgt = { sc: 1.3, sp: 8.6, al: T_ALARM + 0.05, ph: 0 };
    this.G = V(HX, 2.2, 60);
    this.solveGrab();
    this.solveGrab();
    this.solveGrab();
  }
  solveGrab() {
    this.updatePtero(T_GRAB);
    const b = this.beak(1.18);
    this.G.copy(b);
  }
  beak(z) {
    this.ptero.group.updateMatrixWorld(true);
    return this.ptero.rig.b.head.localToWorld(V(0, -0.045, z));
  }

  /** Ground track of a runner: position, heading, distance, speed. */
  track(i, w) {
    if (i === 0) {
      const t = this.tgt,
        dist = (x) => {
          const a = Math.max(0, x - t.al),
            k = 0.75;
          return t.sp * (a < k ? (a * a) / (2 * k) : a - k / 2);
        },
        D = dist(T_GRAB);
      const at = (x) => {
        const d = dist(x),
          u = T_GRAB - x,
          z = 2.6 * Math.sin(u * 1.75) * smooth(0, 1.2, u) * smooth(0, 1.2, x - t.al);
        return [
          this.G.x - 0.02 * (D - d) + z + 0.7 * Math.sin(u * 3.1) * smooth(0, 1, x - t.al) * smooth(0, 0.8, u),
          this.G.z - (D - d),
          d,
        ];
      };
      return this.finish(at, w, t, 1.9);
    }
    const h = this.herd[i - 1],
      dist = (x) => {
        const a = Math.max(0, x - h.al),
          k = 0.7;
        return h.sp * (a < k ? (a * a) / (2 * k) : a - k / 2);
      };
    const at = (x) => {
      const d = dist(x),
        g = smooth(0, 12, d),
        l = 1.6 * Math.sin(d * 0.21 + h.zz) * g;
      return [h.x + Math.sin(h.dir) * d + Math.cos(h.dir) * l, h.z + Math.cos(h.dir) * d - Math.sin(h.dir) * l, d];
    };
    return this.finish(at, w, h, h.yaw);
  }
  finish(at, w, h, yaw0) {
    const p = at(w),
      a = at(w - 0.03),
      b = at(w + 0.03),
      run = smooth(0, 0.45, w - h.al);
    let yaw = yaw0;
    const vx = b[0] - a[0],
      vz = b[1] - a[1];
    if (Math.hypot(vx, vz) > 1e-4) {
      let y = Math.atan2(vx, vz),
        d = ((((y - yaw0 + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
      yaw = yaw0 + d * smooth(0.05, 0.5, w - h.al);
    }
    const y2 = Math.atan2(at(w + 0.22)[0] - at(w + 0.16)[0], at(w + 0.22)[1] - at(w + 0.16)[1]);
    let tn = run > 0.9 ? ((((y2 - yaw + Math.PI) % TAU) + TAU) % TAU) - Math.PI : 0;
    const S = h.sp / h.sc / 3.1;
    return { x: p[0], z: p[1], d: p[2], yaw, run, turn: clamp(tn, -0.6, 0.6), cyc: h.ph + p[2] / (S * h.sc) };
  }
  updatePrey(w) {
    this.prey.forEach((P, i) => {
      const h = i ? this.herd[i - 1] : this.tgt,
        held = i === 0 ? smooth(T_GRAB - 0.02, T_GRAB + 0.16, w) : 0,
        k = this.track(i, i ? w : Math.min(w, T_GRAB + 0.3)),
        gy = height(k.x, k.z),
        c = Math.cos(k.yaw),
        s = Math.sin(k.yaw);
      const fc = 0.5 + 0.5 * Math.sin(w * 0.55 + i * 2.4),
        feed = (1 - smooth(h.al - 0.75, h.al - 0.35, w + (i ? 0.0 : 0.5))) * smooth(0.35, 0.6, fc);
      P.tHeld = T_GRAB;
      P.pose({
        run: k.run * (1 - held),
        cyc: k.cyc,
        feed,
        time: w,
        turn: k.turn,
        held,
        speed: h.sp / h.sc,
        look: smooth(h.al - 0.7, h.al - 0.4, w) * 0.5 * Math.sin(i * 3),
        ground: (x, z) => (held > 0.5 ? 0 : (height(k.x + (x * c + z * s) * h.sc, k.z + (z * c - x * s) * h.sc) - gy) / h.sc),
      });
      const g = P.group;
      g.scale.setScalar(h.sc);
      g.position.set(k.x, gy + PREY_HIP * h.sc, k.z);
      g.quaternion.setFromAxisAngle(UP, k.yaw);
      if (held > 0) {
        const hb = this.ptero.rig.b.head,
          q = hb
            .getWorldQuaternion(new THREE.Quaternion())
            .multiply(rot(0.12 + 0.1 * Math.sin(w * 3.1), Math.PI / 2 - 0.25 + 0.14 * Math.sin(w * 2.3), swing(w))),
          p = this.beak(1.18).sub(V(0, 0.0, 0.16 * h.sc).applyQuaternion(q));
        g.position.lerp(p, held);
        g.quaternion.slerp(q, held);
      }
      g.updateMatrixWorld(true);
    });
  }

  updatePtero(w) {
    const P = this.ptero,
      p = path(w, V(0, 0, 0)),
      a = path(w - 0.5, V(0, 0, 0)),
      b = path(w + 0.5, V(0, 0, 0)),
      v = path(w + 0.08, V(0, 0, 0))
        .sub(path(w - 0.08, V(0, 0, 0)))
        .normalize();
    const acc = a.add(b).sub(p.clone().multiplyScalar(2)).multiplyScalar(4),
      left = UP.clone().cross(v).normalize(),
      bank = clamp(Math.atan2(acc.dot(left), 9.8) * 1.25, -1, 1) + 0.05 * Math.sin(w * 0.9);
    const ph = flapPhase(w),
      am = flapAmp(w),
      fold = key(w, FOLD),
      pitch = key(w, [
        [0, -0.03],
        [43, 0],
        [45, -0.1],
        [48, -0.1],
        [49.4, -0.12],
        [50.6, -0.3],
        [57, -0.22],
        [63, -0.06],
      ]);
    p.y += 0.2 * am * Math.sin(ph + 2.3) + 0.05 * Math.sin(w * 1.1);
    const Q = look(v).multiply(rot(pitch, 0, -bank));
    this.pp = p;
    this.pv = v;
    this.pq = Q;
    this.yaw = Math.atan2(v.x, v.z);
    // where the head points
    const gz = this.gaze(w),
      flat = V(v.x, v.y * 0.55, v.z),
      hq = look(flat).multiply(rot(gz.pitch, gz.yaw, -bank * 0.25));
    const lock = key(w, [
      [31.6, 0],
      [32.7, 1],
      [36.2, 1],
      [38, 0.25],
      [41, 0.3],
      [43.4, 1],
      [48.6, 1],
      [49.02, 0.92],
      [49.7, 0],
    ]);
    const G = P.group;
    G.position.copy(p);
    G.quaternion.copy(Q);
    G.updateMatrixWorld(true);
    {
      const a = w - T_GRAB;
      if (a > 0)
        hq.multiply(
          rot(
            0.16 * Math.sin(Math.min(a * 5, Math.PI)) + 0.05 * smooth(0, 1, a) * Math.sin(flapPhase(w) - 0.5),
            0,
            0.1 * swing(w) * smooth(0, 0.3, a) * 2,
          ),
        );
    }
    if (lock > 0) {
      const k = this.track(0, Math.min(w, T_GRAB)),
        aim = V(k.x, height(k.x, k.z) + 0.62, k.z).lerp(this.G, smooth(47.6, 48.8, w)),
        hp = P.group.localToWorld(V(0, 0, 2.0));
      const lq = look(aim.sub(hp));
      this.lockD = aim.length();
      hq.slerp(lq, lock);
    }
    const dip = key(w, [
      [47.4, 0],
      [48.7, 0.62],
      [49.05, 0.66],
      [49.9, 0.05],
    ]);
    P.pose({
      phase: ph,
      amp: am,
      fold,
      jaw: key(w, JAW) + 0.1 * smooth(38, 39, w) * smooth(41, 40, w),
      headQ: Q.clone().invert().multiply(hq),
      neckDip: dip,
      time: w,
      load: key(w, [
        [36, 1],
        [38, 0.25],
        [43, 0.5],
        [44.6, 1.3],
        [46, 1],
      ]),
      dihedral: key(w, [
        [36, 0.1],
        [38, 0.16],
        [44, 0.16],
        [45, 0.1],
        [48, 0.2],
        [48.8, 0.42],
        [49.3, 0.4],
        [50, 0.1],
      ]),
      legReach: key(w, [
        [47.5, 0],
        [48.6, 0.35],
        [49.6, 0.3],
        [51.5, 0],
      ]),
    });
    G.updateMatrixWorld(true);
  }
  gaze(w) {
    return {
      yaw: key(w, [
        [26.2, 0],
        [27.5, 1.32],
        [28.7, 1.36],
        [30.1, -0.55],
        [31.2, -0.5],
        [32.2, 0],
        [51.6, 0],
        [53.2, -0.22],
        [55.2, -0.18],
        [56.6, 0],
      ]),
      pitch: key(w, [
        [0, 0.06],
        [20, 0.1],
        [26, 0.16],
        [27.4, 0.3],
        [28.8, 0.28],
        [30.1, 0.42],
        [31.5, 0.3],
        [45, 0.1],
        [49.5, 0.05],
        [51.4, 0.06],
        [56, 0.08],
        [62, 0.1],
      ]),
    };
  }

  updateGiants(w) {
    const S = [
      [-34, -764, 0.35, 1, 1.0],
      [-50, -776, 0.2, 1, 0.8],
      [-30, -806, 0.5, 0, 0.93],
      [-52, -20, 2.9, 1, 1.0],
      [-66, 14, 2.7, 1, 0.9],
      [-44, 60, 3.3, 0, 0.8],
    ];
    this.sauropods.forEach((s, i) => {
      const [ox, z0, yaw, walk, sc] = S[i],
        d = walk * 0.95 * (w - (i < 3 ? 0 : 30)),
        x = riverX(z0) + ox + Math.sin(yaw) * d,
        z = z0 + Math.cos(yaw) * d,
        gy = height(x, z),
        c = Math.cos(yaw),
        n = Math.sin(yaw);
      s.pose(w, i * 0.37 + d / (3.0 * sc), walk, (a, b) =>
        clamp((height(x + (a * c + b * n) * sc, z + (b * c - a * n) * sc) - gy) / sc, -0.9, 0.9),
      );
      s.group.scale.setScalar(sc);
      s.group.position.set(x, gy, z);
      s.group.rotation.y = yaw;
    });
    const K = [
      [HX - 34, 44, -2.2, 0.9],
      [HX - 38, 36, -1.7, 0.75],
      [HX + 30, 78, 0.9, 1],
    ];
    this.trikes.forEach((t, i) => {
      const [x, z, yaw, sc] = K[i],
        c = Math.cos(yaw),
        n = Math.sin(yaw),
        gy = height(x, z);
      t.pose(w, 0, 0, (a, b) => clamp((height(x + (a * c + b * n) * sc, z + (b * c - a * n) * sc) - gy) / sc, -0.6, 0.6), i < 2 ? 0.6 : 0);
      t.group.scale.setScalar(sc);
      t.group.position.set(x, gy, z);
      t.group.rotation.y = yaw;
    });
  }

  /** Dust from the runners' feet, the strike and the wing beats. */
  dust() {
    const L = [],
      r = rng(99),
      g = (x, z) => height(x, z) + 0.04;
    this.prey.forEach((_, i) => {
      const h = i ? this.herd[i - 1] : this.tgt;
      let pc = null;
      for (let w = h.al; w < (i ? 58 : T_GRAB); w += 1 / 60) {
        const k = this.track(i, w),
          c = Math.floor(k.cyc * 2);
        if (pc !== null && c !== pc) {
          const n = w < h.al + 0.8 ? 5 : 3;
          for (let j = 0; j < n; j++)
            L.push({
              t: w,
              p: [k.x + (r() - 0.5) * 0.25, g(k.x, k.z), k.z + (r() - 0.5) * 0.25],
              v: [-Math.sin(k.yaw) * 1.2 + (r() - 0.5) * 1.4, 0.5 + r() * 1.1, -Math.cos(k.yaw) * 1.2 + (r() - 0.5) * 1.4],
              size: 0.35 + r() * 0.6,
              life: 0.9 + r() * 1.6,
              a: 0.16 + r() * 0.2,
            });
        }
        pc = c;
      }
    });
    const G = this.G;
    for (let j = 0; j < 120; j++) {
      const a = r() * TAU,
        s = 1 + r() * 4.5;
      L.push({
        t: T_GRAB - 0.06 + r() * 0.22,
        p: [G.x + (r() - 0.5) * 0.8, g(G.x, G.z) + 0.75 + r() * 0.5, G.z + (r() - 0.5) * 1.2],
        v: [Math.cos(a) * s, 0.6 + r() * 2.6, Math.sin(a) * s + 3],
        size: 0.3 + r() * r() * 1.8,
        life: 0.8 + r() * 2.2,
        a: 0.05 + r() * 0.15,
      });
    }
    for (let w = 46.2; w < 53.5; w += 0.035) {
      const p = path(w, V(0, 0, 0)),
        hh = p.y - height(p.x, p.z);
      if (hh > 13 || (Math.sin(flapPhase(w)) > 0.1 && w < 48.6)) continue;
      const k = clamp(1.3 - hh / 13);
      for (let j = 0; j < 3; j++) {
        const sd = r() < 0.5 ? -1 : 1,
          x = p.x + sd * (1 + r() * 4),
          z = p.z - 1 + r() * 1.5;
        L.push({
          t: w + 0.12,
          p: [x, g(x, z) + 0.7, z],
          v: [sd * (1.5 + r() * 3.5), 0.3 + r() * 0.9, 1 - r() * 3],
          size: 0.8 + r() * 1.5,
          life: 1.2 + r() * 1.8,
          a: (0.05 + r() * 0.1) * k,
        });
      }
    }
    return L;
  }

  update(t) {
    const n = SHOTS.length;
    let i = 0;
    while (i < n - 1 && t >= SHOTS[i + 1].at) i++;
    const s = SHOTS[i],
      f = t - s.at,
      u = clamp(f / s.dur),
      w = s.w(f, u);
    this.w = w;
    this.shot = i;
    this.updatePtero(w);
    this.updatePrey(w);
    this.updateGiants(w);
    const o = {
      pos: V(0, 0, 0),
      tgt: V(0, 0, 0),
      up: UP.clone(),
      fov: 40,
      ap: 0,
      focus: 20,
      sh: 120,
      shc: null,
      near: 0.1,
      sense: 0,
      fade: 1,
      title: 0,
      pupil: 0.34,
      samples: 1,
      quat: null,
      shake: 0,
    };
    s.cam(this, o, f, u, w);
    this.ptero.eyes.forEach((e) => {
      e.material.userData.pupil.value = o.pupil;
    });
    this.prey.forEach((P, j) => {
      P.mat.userData.sense.value = o.sense * (j ? 0.38 : 1);
    });
    const c = this.camera;
    c.near = o.near;
    c.far = 7000;
    c.fov = o.fov;
    c.position.copy(o.pos);
    if (o.quat) c.quaternion.copy(o.quat);
    else {
      c.up.copy(o.up);
      c.lookAt(o.tgt);
    }
    if (o.shake) {
      const n1 = (q) => noise2(f * 5.5 + q * 13.7, q * 7.1) * o.shake;
      c.quaternion.multiply(rot(n1(1), n1(2), n1(3) * 0.7));
    }
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    o.w = w;
    o.shot = i;
    return o;
  }
}

const inYaw = (F, l, u, f) => {
  const c = Math.cos(F.yaw),
    s = Math.sin(F.yaw);
  return V(F.pp.x + l * c + f * s, F.pp.y + u, F.pp.z - l * s + f * c);
};
const lin = (a, b) => (f, u) => mix(a, b, u);
const DEF = [
  {
    dur: 7,
    w: lin(3.77, 6.6),
    cam(F, o, f, u, w) {
      // dawn over the river
      const z = -712,
        x = riverX(z) + 16.5;
      o.pos = V(x + 0.6 * u, height(x, z) + 1.1 + 0.3 * u, z - 1.5 * u);
      const a = V(riverX(-775) - 14, 9.5, -790),
        k = mix(0.62, 1, smooth(0.06, 0.5, u));
      o.tgt = a.lerp(F.pp.clone().add(V(0, -1.2 * (1 - u), 0)), k * 0.94);
      o.fov = mix(50, 58, smooth(0.35, 0.85, u));
      o.sh = 130;
      o.shc = V(x - 25, 0, z - 40);
      o.title = smooth(5.2, 4.5, f);
      /* no fade-in: the first frame is the cover */ o.focus = 60;
    },
  },
  {
    dur: 6.5,
    w: lin(9, 15.5),
    cam(F, o, f, u) {
      // alongside
      const e = smooth(0, 1, u);
      o.pos = inYaw(F, mix(10.5, 4.5, e), mix(-1.2, 2.6, e), mix(1.5, 9.5, e));
      o.tgt = inYaw(F, 0, 0.1, mix(0.6, 1.0, e));
      o.fov = mix(46, 42, e);
      o.sh = 460;
      o.shake = 0.004;
    },
  },
  {
    dur: 4.4,
    w: lin(20, 24.4),
    cam(F, o, f, u) {
      // head-on over the valley
      const e = smooth(0, 1, u);
      o.pos = inYaw(F, mix(3.6, -2.4, e), mix(2.3, 1.5, e), mix(13.5, 10.5, e));
      o.tgt = inYaw(F, 0, mix(-0.5, -0.2, e), 1.2);
      o.fov = 48;
      o.sh = 420;
      o.shc = F.pp.clone().add(V(30, 0, -90));
      o.shake = 0.004;
    },
  },
  {
    dur: 10,
    w: lin(26, 36),
    cam(F, o, f, u, w) {
      // searching, then over its shoulder to the herd
      if (f < 3 - 1e-6) {
        const e = f / 3;
        o.pos = inYaw(F, mix(4.6, 2.2, e), mix(2.2, 3.1, e), mix(-9.5, -7.6, e));
        o.tgt = inYaw(F, 0, -0.9, 7);
        o.fov = 58;
        o.sh = 420;
        o.shc = F.pp.clone().add(V(60, 0, 130));
        o.shake = 0.004;
      } else if (f < 6.9 - 1e-6) {
        const e = (f - 3) / 3.9;
        o.pos = inYaw(F, mix(-4.6, -3.0, e), mix(0.9, 1.5, e), mix(6.6, 7.4, e));
        o.tgt = inYaw(F, 0, 0.35, 2.2);
        o.fov = 46;
        o.sh = 30;
        o.shc = null;
        o.shake = 0.003;
      } else {
        const e = (f - 6.9) / 3.1,
          h = F.headPos(),
          H = V(HX + 0.5, 2.6, 3),
          d = h.clone().sub(H).normalize(),
          l = UP.clone().cross(d).normalize(),
          z = smooth(0.1, 0.72, e),
          k = smooth(0.12, 0.45, e);
        o.pos = h
          .clone()
          .addScaledVector(d, 26)
          .addScaledVector(l, 1.2)
          .add(V(0, 2.1, 0));
        o.fov = 15 * Math.pow(2.9 / 15, z);
        o.exp = mix(0.92, 1.25, z);
        o.sense = 0.38 * z;
        o.tgt = H;
        o.focus = mix(27, o.pos.distanceTo(H), k);
        o.ap = 0.1;
        o.samples = 4;
        o.sh = 90;
        o.shc = V(HX, 0, 2);
        o.shake = 0.0008 * (1 - 0.75 * z);
      }
    },
  },
  {
    dur: 3.6,
    w: lin(36.3, 39.9),
    cam(F, o, f, u) {
      // stoop
      const e = smooth(0, 1, u);
      o.pos = inYaw(F, mix(7.5, -2.2, e) + 2.0 * Math.sin(Math.PI * e), mix(1.4, 2.6, e) + 3.4 * Math.sin(Math.PI * e), mix(5.5, -8.5, e));
      o.tgt = inYaw(F, 0, mix(0.1, -1.2, e), mix(0.4, 4, e));
      o.up = V(-0.25 * Math.sin(e * 3), 1, 0).normalize();
      o.fov = mix(44, 62, e);
      o.sh = 420;
      o.shc = F.pp.clone().add(V(40, 0, 90));
      o.shake = 0.01;
    },
  },
  {
    dur: 5.4,
    w: (f, u) => mix(39.5, 44.1, u),
    cam(F, o, f, u, w) {
      // the herd, the shadow, the alarm
      const T = F.track(0, w),
        S = F.track(0, 40),
        gx = S.x + 2.9,
        gz = S.z + 6.6,
        p = V(gx, height(gx, gz) + 0.62, gz);
      o.pos = p.add(V(0.35 * u, 0.1 * u, -0.8 * u));
      const k = smooth(42.7, 43.5, w);
      o.tgt = V(mix(S.x + 0.1, T.x, k), height(S.x, S.z) + 0.78 + 0.1 * k, mix(S.z, T.z, k));
      o.fov = mix(33, 40, k);
      o.sh = 46;
      o.shc = V(S.x, 0, S.z);
      o.focus = Math.max(1.2, o.pos.distanceTo(o.tgt));
      o.ap = 0.016;
      o.samples = 2;
      o.shake = 0.003 + 0.012 * k;
    },
  },
  {
    dur: 6.4,
    w: (f, u) => mix(43.5, 48.5, Math.pow(u, 0.94)),
    cam(F, o, f, u, w) {
      // the chase: from behind it, then from in front of the prey
      if (f < 3.2 - 1e-6) {
        const e = f / 3.2,
          t = F.tgtPos(),
          a = inYaw(F, 0, 0, 5);
        o.pos = inYaw(F, mix(2.6, 1.5, e), mix(2.3, 1.9, e), mix(-9, -7.4, e));
        o.pos.y = Math.max(o.pos.y, height(o.pos.x, o.pos.z) + 1.2);
        o.tgt = a.lerp(t, mix(0.35, 0.55, e));
        o.fov = mix(56, 64, e);
        o.sh = 95;
        o.shc = F.pp.clone().lerp(t, 0.5);
        o.shake = 0.008;
      } else {
        const e = (f - 3.2) / 3.2,
          m = F.smoothTrack(w),
          x = m.x + mix(-2.6, -1.9, e),
          z = m.z + mix(5.6, 4.4, e);
        o.pos = V(x, F.groundAvg(x, z) + mix(0.75, 0.6, e), z);
        const t = V(m.x, F.groundAvg(m.x, m.z) + 0.7, m.z);
        o.tgt = t.lerp(F.pp, mix(0.22, 0.3, e));
        o.fov = mix(46, 58, e);
        o.sh = 60;
        o.shc = V(m.x, 0, m.z - 6);
        o.shake = 0.008 + 0.006 * e;
      }
    },
  },
  {
    dur: 5.8,
    w: (f, u) =>
      mix(
        48.5,
        50.55,
        key(u, [
          [0, 0],
          [0.72, 0.52],
          [1, 1],
        ]) *
          0.35 +
          u * 0.65,
      ),
    cam(F, o, f, u, w) {
      // the strike, slowed down, seen square from the side
      const G = F.G,
        k = smooth(48.95, 49.9, w),
        zz = F.pp.z + mix(3.6, 4.4, u),
        x = G.x + mix(7.4, 9.6, u);
      o.pos = V(x, F.groundAvg(x, zz) + mix(1.0, 2.2, k), zz);
      o.tgt = inYaw(F, 0, 0, mix(2.1, 1.7, k));
      o.tgt.y = mix(3.35, F.pp.y - 0.1, k);
      o.fov = mix(37, 50, k);
      o.sh = 34;
      o.shc = V(G.x, 0, F.pp.z);
      o.focus = o.pos.distanceTo(o.tgt);
      o.ap = 0.014;
      o.shake = 0.003 + 0.02 * Math.exp(-(((w - 49.1) / 0.12) ** 2));
    },
  },
  {
    dur: 6.0,
    w: lin(51.3, 58),
    cam(F, o, f, u, w) {
      // carrying it up, flying beside the head
      const e = smooth(0, 1, u);
      o.pos = inYaw(F, mix(4.9, 6.8, e), mix(0.9, 1.7, e), mix(7.4, 3.2, e));
      o.pos.y = Math.max(o.pos.y, height(o.pos.x, o.pos.z) + 1.2);
      o.tgt = inYaw(F, 0, mix(0.1, 0, e), mix(3.0, 2.2, e));
      o.fov = mix(42, 58, e);
      o.sh = 60;
      o.shc = null;
      o.shake = 0.005;
    },
  },
  {
    dur: 8.4,
    w: lin(63.2, 70.6),
    cam(F, o, f, u, w) {
      // into the sun
      const z = 128,
        x = riverX(z) + 1;
      o.pos = V(x + 1.5 * u, 2.6 + 1.2 * u, z - 3 * u);
      const e = smooth(0, 0.62, u);
      o.tgt = F.pp
        .clone()
        .add(V(0, -1.5, 0))
        .lerp(V(x - 40, 33, z - 80), smooth(0.12, 0.7, u));
      o.fov = mix(66, 40, e) - 9 * smooth(0.5, 1, u);
      o.sh = 240;
      o.shc = V(x, 0, z - 80);
      o.fade = smooth(8.35, 6.9, f);
    },
  },
];
Film.prototype.headPos = function () {
  return this.ptero.rig.b.head.getWorldPosition(new THREE.Vector3());
};
Film.prototype.groundAvg = (x, z) => {
  let s = 0;
  for (let i = -2; i <= 2; i++) s += height(x, z + i * 0.8);
  return s / 5;
};
Film.prototype.smoothTrack = function (w) {
  let x = 0,
    z = 0;
  for (let i = -4; i <= 4; i++) {
    const k = this.track(0, w + i * 0.09);
    x += k.x / 9;
    z += k.z / 9;
  }
  return { x, z };
};
Film.prototype.tgtPos = function () {
  return this.prey[0].group.position.clone();
};
let at = 0;
export const SHOTS = DEF.map((s) => {
  const r = { ...s, at };
  at += s.dur;
  return r;
});
export const DURATION = at;
