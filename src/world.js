import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water.js';
import { clamp, mix, smooth, noise2, fbm, ridged, rng, TAU, makeNormalTex } from './util.js';
import { SUN, SUN_COL } from './env.js';

export const WATER_Y = 0.55;
export const riverX = (z) => 30 * Math.sin(z * 0.007) + 14 * Math.sin(z * 0.017 + 1);
export const HX = riverX(0) + 66; // hunting ground
export const HZ = 25;
export const openness = (x, z) => Math.exp(-(((x - HX) / 62) ** 2) - ((z - HZ) / 125) ** 2);

export function height(x, z) {
  const d = Math.abs(x - riverX(z)),
    o = clamp(openness(x, z) * 1.6);
  let f = 2.6 + 1.5 * fbm(x * 0.011, z * 0.011, 3) + 0.4 * noise2(x * 0.05, z * 0.05) + 0.1 * noise2(x * 0.27, z * 0.27);
  f = mix(f, 2.2 + 0.22 * noise2(x * 0.06, z * 0.06) + 0.05 * noise2(x * 0.3, z * 0.3), o);
  let h = mix(-2.4, f, smooth(8, 21 + 5 * noise2(x * 0.03, z * 0.03), d));
  const m = smooth(110, 560, d);
  if (m > 0) {
    const wx = x + 60 * noise2(x * 0.003, z * 0.003),
      wz = z + 60 * noise2(x * 0.003 + 9, z * 0.003 + 4);
    h +=
      m * (18 * (fbm(x * 0.008, z * 0.008, 4) + 0.5) + 420 * Math.pow(ridged(wx * 0.0013 + 3.1, wz * 0.0013 + 1.7, 7), 1.35)) +
      smooth(700, 2800, d) * 300 * (0.6 + ridged(x * 0.0006 + 5, z * 0.0006, 3));
  }
  return h;
}
export const slope = (x, z, e = 2) => Math.hypot(height(x + e, z) - height(x - e, z), height(x, z + e) - height(x, z - e)) / (2 * e);
export function forest(x, z) {
  const d = Math.abs(x - riverX(z));
  if (d < 27) return 0;
  const n = noise2(x * 0.009 + 4, z * 0.009) + 0.35 * noise2(x * 0.035, z * 0.035);
  return clamp(smooth(-0.05, 0.5, n + smooth(60, 230, d) * 0.55 - 0.15) * (1 - clamp(openness(x, z) * 2.4 - 0.25)));
}

export function makeTerrain(noiseTex, normalTex) {
  const N = 900,
    R = 3600,
    P = 2.3,
    pos = new Float32Array((N + 1) ** 2 * 3),
    mask = new Float32Array((N + 1) ** 2 * 3),
    idx = new Uint32Array(N * N * 6);
  const w = (i, c) => {
    const u = (i / N) * 2 - 1;
    return c + Math.sign(u) * (Math.abs(u) ** P * (R - 90) + Math.abs(u) * 90);
  };
  let k = 0;
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++, k++) {
      const x = w(i, HX - 25),
        z = w(j, HZ),
        h = height(x, z);
      pos.set([x, h, z], k * 3);
      mask.set([forest(x, z), Math.abs(x - riverX(z)), openness(x, z)], k * 3);
    }
  k = 0;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i,
        b = a + N + 1;
      idx.set([a, b, a + 1, a + 1, b, b + 1], k);
      k += 6;
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aMask', new THREE.BufferAttribute(mask, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.8 });
  m.onBeforeCompile = (s) => {
    s.uniforms.tN = { value: noiseTex };
    s.uniforms.tNor = { value: normalTex };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aMask; varying vec3 vMask, vW, vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMask=aMask; vW=position; vWN=normal;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec3 vMask, vW, vWN; uniform sampler2D tN, tNor; float gRough;
      vec4 n2(vec2 p){ return mix(texture2D(tN,p), texture2D(tN,p.yx*.37+.21), .4); }`,
      )
      .replace(
        '#include <color_fragment>',
        `
      vec2 p = vW.xz; vec4 a = n2(p*.0061), b = n2(p*.047), c = n2(p*.31), d = texture2D(tN,p*1.7);
      vec4 v = n2(vec2(p.x+p.y, vW.y*1.6)*.021);
      float up = normalize(vWN).y, big = a.r;
      float rock = smoothstep(.86,.70, up + (b.r-.5)*.22);
      float mud = clamp(vMask.z*1.35 + (b.r-.5)*1.5 + (c.r-.5)*.6 - .1, 0., 1.); 
      float shore = smoothstep(24.,13., vMask.y + (b.r-.5)*10.);
      vec3 green = mix(vec3(.060,.088,.020), vec3(.165,.150,.045), smoothstep(.35,.65,big*.6+b.g*.4));
      green = mix(green, vec3(.034,.052,.016), smoothstep(.1,.75,vMask.x)*.85) * (.62+.75*c.r);
      vec3 soil = mix(vec3(.205,.137,.080), vec3(.33,.245,.155), b.r) * (.62+.5*c.r+.3*d.b);
      soil *= mix(1., .55+.45*smoothstep(.05,.35, abs(c.g-.62)), .35);
      vec3 stone = mix(vec3(.175,.140,.115), vec3(.31,.262,.215), v.g) * (.62+.75*v.r);
      vec3 col = mix(green, soil, mud*.93); col = mix(col, mix(vec3(.125,.092,.06),soil*.8,.45)*(.7+.6*c.r), shore);
      col = mix(col, stone, rock*(1.-shore));
      col *= mix(1., .42, smoothstep(1.35,.55,vW.y)); gRough = mix(1., .35, smoothstep(1.1,.6,vW.y));
      diffuseColor.rgb = col;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace(
        '#include <normal_fragment_maps>',
        `
      { vec3 na = texture2D(tNor, p*.33).xyz*2.-1., nb = texture2D(tNor, p*.043).xyz*2.-1., nc = texture2D(tNor, p*.0055).xyz*2.-1.;
        float fdist = length(vViewPosition); float nearW = exp(-fdist*.02);
        vec2 t = na.xy*.55*nearW + nb.xy*(.35+.5*rock) + nc.xy*(.25+.95*rock+.5*vMask.x);
        vec3 wn = normalize(vWN + vec3(t.x,0.,t.y)*.95); normal = normalize((viewMatrix*vec4(wn,0.)).xyz); }`,
      );
  };
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

export function makeWater() {
  const nt = makeNormalTex((u, v) => 0.5 + 0.5 * fbm(u * 8, v * 8, 5, 8), 512, 7);
  const w = new Water(new THREE.PlaneGeometry(9000, 9000), {
    textureWidth: 1280,
    textureHeight: 720,
    waterNormals: nt,
    sunDirection: SUN.clone(),
    sunColor: SUN_COL.clone().multiplyScalar(2.2),
    waterColor: new THREE.Color(0.02, 0.04, 0.034),
    distortionScale: 2.2,
    fog: true,
  });
  w.material.uniforms.size.value = 14;
  w.rotation.x = -Math.PI / 2;
  w.position.y = WATER_Y;
  w.receiveShadow = true;
  w.frustumCulled = false;
  return w;
}

// ---- plants ------------------------------------------------------------------------------------
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  draw(x, w, h);
  // spread colour under the transparent texels so that mipmaps do not darken the edges
  const im = x.getImageData(0, 0, w, h),
    d = im.data;
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] > 200) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      n++;
    }
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] < 8) {
      d[i] = r / n;
      d[i + 1] = g / n;
      d[i + 2] = b / n;
      d[i + 3] = 0;
    }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer), w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
function branchTex() {
  return canvasTex(256, 512, (x, w, h) => {
    // u across, v along the branch (base at row 0)
    const r = rng(3);
    x.lineCap = 'round';
    const needle = (px, py, a, l, c) => {
      x.strokeStyle = c;
      x.lineWidth = 2.6;
      x.beginPath();
      x.moveTo(px, py);
      x.lineTo(px + Math.sin(a) * l, py + Math.cos(a) * l);
      x.stroke();
    };
    const twig = (px, py, a, l) => {
      x.strokeStyle = '#4a3a25';
      x.lineWidth = 3;
      x.beginPath();
      x.moveTo(px, py);
      const ex = px + Math.sin(a) * l,
        ey = py + Math.cos(a) * l;
      x.lineTo(ex, ey);
      x.stroke();
      for (let i = 0; i < l; i += 3.2) {
        const t = i / l,
          g = 70 + r() * 62;
        for (const s of [-1, 1])
          needle(
            px + (ex - px) * t,
            py + (ey - py) * t,
            a + s * (0.75 + r() * 0.3),
            12.5 * (1 - t * 0.5),
            `rgb(${g * 0.62},${g},${g * 0.36})`,
          );
      }
    };
    x.strokeStyle = '#4a3a25';
    x.lineWidth = 6;
    x.beginPath();
    x.moveTo(w / 2, 0);
    x.lineTo(w / 2, h * 0.95);
    x.stroke();
    for (let y = 20; y < h * 0.93; y += 30) {
      const t = y / h,
        l = (0.68 + 0.5 * r()) * w * 0.44 * Math.sin(Math.PI * clamp(t * 0.82 + 0.16)) ** 0.8;
      for (const s of [-1, 1]) twig(w / 2, y, s * (1.0 + r() * 0.15), l);
    }
  });
}
function frondTex() {
  return canvasTex(256, 512, (x, w, h) => {
    const r = rng(8);
    x.strokeStyle = '#6b6a2e';
    x.lineWidth = 6;
    x.beginPath();
    x.moveTo(w / 2, 0);
    x.lineTo(w / 2, h);
    x.stroke();
    for (let y = 14; y < h - 6; y += 17) {
      const t = y / h,
        l = w * 0.49 * Math.pow(Math.sin(Math.PI * clamp(t * 0.87 + 0.1)), 0.7);
      for (const s of [-1, 1]) {
        const g = 96 + r() * 50,
          a = s * 1.12;
        x.fillStyle = `rgb(${g * 0.72},${g},${g * 0.34})`;
        const ex = w / 2 + Math.sin(a) * l,
          ey = y + Math.cos(a) * l;
        x.beginPath();
        x.moveTo(w / 2, y - 4);
        x.quadraticCurveTo((w / 2 + ex) / 2, (y + ey) / 2 - 9, ex, ey);
        x.quadraticCurveTo((w / 2 + ex) / 2, (y + ey) / 2 + 7, w / 2, y + 5);
        x.fill();
      }
    }
  });
}
const windU = { value: 0 };
export const setWind = (t) => {
  windU.value = t;
};
function leafMat(map, trans = 0.5, sway = 0.02) {
  const m = new THREE.MeshStandardMaterial({
    map,
    side: THREE.DoubleSide,
    alphaTest: 0.38,
    roughness: 0.82,
    envMapIntensity: 0.75,
    vertexColors: true,
  });
  m.onBeforeCompile = (s) => {
    s.uniforms.uWind = windU;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
      { vec3 o = instanceMatrix[3].xyz; float k = length(position.xz)*${sway.toFixed(3)}; transformed.x += k*sin(uWind*1.9+o.x*.7+position.y*.6); transformed.y += k*.6*sin(uWind*2.6+o.z*.9+position.x*1.7); }
      #endif`,
    );
    s.fragmentShader = s.fragmentShader
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
      .replace(
        '#include <emissivemap_fragment>',
        `{ float b = max(dot(normalize(vFogRay), SUN_DIR),0.); totalEmissiveRadiance += diffuseColor.rgb*vec3(1.05,1.,.45)*SUN_COL*${trans.toFixed(2)}*(.15+1.9*pow(b,3.)); }`,
      );
  };
  m.customProgramCacheKey = () => 'leaf' + trans + sway;
  return m;
}
class Soup {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.c = [];
    this.i = [];
  }
  /** A strip that follows points, `w(t)` wide along `side`. */
  strip(pts, side, w, nrm, c) {
    const b = this.p.length / 3,
      L = pts.length - 1;
    pts.forEach((q, j) => {
      const t = j / L,
        k = w(t);
      for (const s of [-1, 1]) {
        this.p.push(q.x + side.x * k * s, q.y + side.y * k * s, q.z + side.z * k * s);
        const n = nrm(q, t);
        this.n.push(n.x, n.y, n.z);
        this.u.push(s * 0.5 + 0.5, t);
        const e = c(t);
        this.c.push(e, e, e);
      }
    });
    for (let j = 0; j < L; j++) this.i.push(b + j * 2, b + j * 2 + 1, b + j * 2 + 2, b + j * 2 + 1, b + j * 2 + 3, b + j * 2 + 2);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return g;
  }
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** kind 0: spire conifer, 1: flat-topped araucaria. Height is 1 unit = 1 m at H metres. */
function conifer(seed, kind, H, dense) {
  const r = rng(seed),
    s = new Soup(),
    n = Math.round((kind ? 135 : 150) * dense),
    wide = 1 / Math.sqrt(dense);
  for (let i = 0; i < n; i++) {
    const t = i / n,
      y = kind ? H * (0.6 + 0.38 * t) : H * (0.12 + 0.86 * t),
      a = i * 2.39996 + r() * 0.5;
    const L =
        (kind ? H * 0.3 * Math.sqrt(Math.max(0.05, 1 - (t * 1.0) ** 2.2)) : H * 0.245 * Math.pow(1 - t, 0.72) + 0.25) * (0.8 + r() * 0.4),
      rise = kind ? 0.28 + r() * 0.2 : 0.1 - 0.3 * (1 - t) + r() * 0.12;
    const dir = V(Math.cos(a), 0, Math.sin(a)),
      side = V(-Math.sin(a), (r() - 0.5) * 0.5, Math.cos(a)).normalize(),
      pts = [];
    for (let j = 0; j < 4; j++) {
      const q = j / 3;
      pts.push(V(dir.x * L * q, y + L * (rise * q - (kind ? -0.12 : 0.2) * q * q), dir.z * L * q));
    }
    const c = H * (kind ? 0.74 : 0.4),
      shade = 0.55 + 0.45 * r();
    s.strip(
      pts,
      side,
      () => L * (kind ? 0.17 : 0.2) * wide,
      (q) => V(q.x, (q.y - c) * 0.35 + L * 0.55, q.z).normalize(),
      (q) => shade * (0.42 + 0.75 * q),
    );
  }
  return s.geo();
}
function rosette(seed, n, len, droop, y0, w) {
  const r = rng(seed),
    s = new Soup();
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + r() * 0.3,
      L = len * (0.75 + r() * 0.4),
      up = 0.55 + r() * 0.75,
      dir = V(Math.cos(a), 0, Math.sin(a)),
      side = V(-Math.sin(a), 0, Math.cos(a)),
      pts = [];
    for (let j = 0; j < 6; j++) {
      const q = j / 5;
      pts.push(V(dir.x * L * q * 0.92, y0 + L * (up * q - droop * q * q), dir.z * L * q * 0.92));
    }
    s.strip(
      pts,
      side,
      () => L * w,
      (q) => V(q.x * 0.5, L * 0.8, q.z * 0.5).normalize(),
      (q) => 0.38 + 0.72 * q,
    );
  }
  return s.geo();
}
function trunk(H, r0, r1, lean = 0) {
  const g = new THREE.CylinderGeometry(r1, r0, H, 8, 6);
  g.translate(0, H / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / H,
      f = 1 + 0.5 * Math.exp(-y * 14);
    p.setX(i, p.getX(i) * f + lean * y * y);
    p.setZ(i, p.getZ(i) * f);
  }
  g.computeVertexNormals();
  return g;
}
const PATH_X = (z) => (z < -60 ? riverX(z) * 0.6 + (HX - 60) * 0.4 : HX - 10);

export function makePlants(noiseTex) {
  const root = new THREE.Group(),
    br = leafMat(branchTex(), 0.24, 0.012),
    fr = leafMat(frondTex(), 0.42, 0.05);
  const bark = new THREE.MeshStandardMaterial({ color: 0x5a4430, roughness: 1, envMapIntensity: 0.5 });
  const M = new THREE.Matrix4(),
    Q = new THREE.Quaternion(),
    S = new THREE.Vector3(),
    T = new THREE.Vector3(),
    UP = V(0, 1, 0),
    C = new THREE.Color();
  const cells = new Map();
  const add = (type, x, z, s, rot, sink, tint) => {
    const k = type + '|' + Math.floor(x / 160) + '|' + Math.floor(z / 160);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push([x, height(x, z) - sink, z, s, rot, tint]);
  };
  const types = {
    c0: [
      [conifer(1, 0, 22, 1), br],
      [trunk(21, 0.42, 0.06), bark],
    ],
    c1: [
      [conifer(2, 1, 26, 1), br],
      [trunk(24, 0.55, 0.2, 0.4), bark],
    ],
    c2: [
      [conifer(9, 0, 17, 0.9), br],
      [trunk(16, 0.32, 0.05), bark],
    ],
    f0: [[conifer(1, 0, 22, 0.3), br]],
    f1: [
      [conifer(2, 1, 26, 0.3), br],
      [trunk(24, 0.55, 0.2, 0.4), bark],
    ],
    tf: [
      [rosette(4, 17, 2.7, 0.75, 3.6, 0.17), fr],
      [trunk(3.7, 0.24, 0.15, 0.1), bark],
    ],
    cy: [
      [rosette(5, 22, 1.5, 0.62, 0.55, 0.15), fr],
      [trunk(0.6, 0.3, 0.26), bark],
    ],
    fe: [[rosette(6, 10, 0.75, 0.8, 0, 0.2), fr]],
    fs: [[rosette(7, 7, 0.42, 0.75, 0, 0.22), fr]],
  };
  const r = rng(42);
  for (let i = 0; i < 60000; i++) {
    // trees
    const near = i < 30000,
      x = near ? HX - 30 + (r() - 0.5) * 760 : (r() - 0.5) * 2700,
      z = near ? -290 + (r() - 0.5) * 1250 : -150 + (r() - 0.5) * 2900;
    const f = forest(x, z);
    if (r() > f * 0.95) continue;
    if (height(x, z) > 260 || slope(x, z) > 0.95) continue;
    if (Math.hypot(x - HX, z - HZ) < 45) continue;
    const d = Math.abs(x - PATH_X(z)) + Math.max(0, z - 330) + Math.max(0, -860 - z),
      q = r();
    if (!near && d < 330) continue;
    const t = d < 190 ? (q < 0.5 ? 'c0' : q < 0.72 ? 'c1' : 'c2') : q < 0.72 ? 'f0' : 'f1';
    add(t, x, z, 0.55 + 0.65 * r() + 0.12 * f, r() * TAU, 0.3, 0.72 + 0.5 * r());
  }
  for (let i = 0; i < 9000; i++) {
    const x = HX - 30 + (r() - 0.5) * 420,
      z = -290 + (r() - 0.5) * 1250,
      d = Math.abs(x - riverX(z)),
      o = openness(x, z);
    if (d < 23 || r() > 0.34 + 0.4 * forest(x, z) || r() < o * 2.6) continue;
    add(r() < 0.35 ? 'tf' : 'cy', x, z, 0.7 + 0.6 * r(), r() * TAU, 0.05, 0.8 + 0.4 * r());
  }
  for (let i = 0; i < 90000; i++) {
    const x = HX - 30 + (r() - 0.5) * 330,
      z = -300 + (r() - 0.5) * 1150,
      d = Math.abs(x - riverX(z));
    if (d < 20) continue;
    const o = openness(x, z),
      c = noise2(x * 0.08, z * 0.08) + 0.5 * noise2(x * 0.3, z * 0.3);
    if (c < -0.05 + o * 0.42) continue;
    add(r() < 0.4 ? 'fe' : 'fs', x, z, 0.7 + 0.8 * r(), r() * TAU, 0.03, 0.75 + 0.5 * r());
  }
  // rocks
  for (let i = 0; i < 5200; i++) {
    const z = -300 + (r() - 0.5) * 1150,
      bank = r() < 0.6,
      x = bank ? riverX(z) + (r() < 0.5 ? -1 : 1) * (15 + r() * 11) : HX - 20 + (r() - 0.5) * 260;
    if (Math.hypot(x - HX, z - 30) < 14) continue;
    add('rk', x, z, (bank ? 0.12 : 0.08) + Math.pow(r(), 6) * 1.5, r() * TAU, 0, 0.7 + 0.5 * r());
  }
  const rg = new THREE.IcosahedronGeometry(1, 3),
    rp = rg.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    T.fromBufferAttribute(rp, i);
    const k = 1 + 0.32 * noise2(T.x * 1.3 + 5 + T.z, T.y * 1.3 + T.z * 0.7) + 0.1 * noise2(T.x * 4 + T.y, T.z * 4);
    T.multiplyScalar(k);
    rp.setXYZ(i, T.x * 1.25, T.y * 0.7, T.z);
  }
  rg.computeVertexNormals();
  types.rk = [[rg, new THREE.MeshStandardMaterial({ color: 0x6f6152, roughness: 0.95 })]];
  for (const [k, list] of cells)
    for (const [geo, mat] of types[k.split('|')[0]]) {
      const m = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((e, i) => {
        Q.setFromAxisAngle(UP, e[4]);
        M.compose(T.set(e[0], e[1], e[2]), Q, S.setScalar(e[3]));
        m.setMatrixAt(i, M);
        m.setColorAt(i, C.setRGB(e[5] * 1.05, e[5], e[5] * 0.9));
      });
      m.castShadow = true;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      if (/^f[se]/.test(k)) m.userData.small = true;
      root.add(m);
    }
  return root;
}

// ---- dust: every particle is a pure function of time -----------------------------------------------
export function makeDust(noiseTex, list) {
  // [{t, p:[x,y,z], v:[x,y,z], size, life, a}]
  const q = new THREE.PlaneGeometry(1, 1),
    g = new THREE.InstancedBufferGeometry();
  g.index = q.index;
  g.setAttribute('position', q.attributes.position);
  g.setAttribute('uv', q.attributes.uv);
  const n = list.length,
    A = new Float32Array(n * 4),
    B = new Float32Array(n * 4),
    Cc = new Float32Array(n * 2),
    r = rng(6);
  list.forEach((e, i) => {
    A.set([...e.p, e.t], i * 4);
    B.set([...e.v, e.size], i * 4);
    Cc.set([e.life, e.a + r() * 0.0001 + Math.floor(r() * 50)], i * 2);
  });
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4));
  g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
  g.setAttribute('iC', new THREE.InstancedBufferAttribute(Cc, 2));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uT: { value: 0 }, tN: { value: null } }]),
    vertexShader: `#include <fog_pars_vertex>
    attribute vec4 iA, iB; attribute vec2 iC; uniform float uT; varying vec2 vUv; varying float vA, vS;
    void main(){ float age = uT-iA.w, k = age/iC.x; vS = floor(iC.y); vUv = uv; vec3 c = iA.xyz;
      float dr = (1.-exp(-age*2.6))/2.6; c += iB.xyz*dr + vec3(-.35,.18,.25)*age; c.y = max(c.y, iA.y);
      float sz = iB.w*(.35+1.9*sqrt(max(k,0.))); vA = (k<0.||k>1.) ? 0. : fract(iC.y)*smoothstep(0.,.06,k)*pow(1.-k,1.6);
      vec4 mvPosition = viewMatrix*vec4(c,1.); float an = vS*1.7+age*.5*(mod(vS,2.)-.5); vec2 o = mat2(cos(an),sin(an),-sin(an),cos(an))*position.xy*sz;
      mvPosition.xy += o; mvPosition.z += sz*.25; gl_Position = vA<=0. ? vec4(2.,2.,2.,1.) : projectionMatrix*mvPosition;
      #include <fog_vertex>
    }`,
    fragmentShader: `#include <fog_pars_fragment>
    varying vec2 vUv; varying float vA, vS; uniform sampler2D tN;
    void main(){ vec2 p = vUv*2.-1.; float r = length(p); float n = texture2D(tN, vUv*.22+vS*.137).r; float a = smoothstep(1.,.1,r+(n-.5)*1.5)*vA; if(a<.003) discard;
      float b = pow(max(dot(normalize(vFogRay),SUN_DIR),0.),3.); vec3 c = vec3(.46,.345,.225)*(.85+.5*(n-.5)+p.y*.18) + SUN_COL*vec3(.9,.72,.5)*b*.8;
      gl_FragColor = vec4(c,a);
      #include <fog_fragment>
    }`,
  });
  m.uniforms.tN.value = noiseTex;
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  return mesh;
}
