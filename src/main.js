import * as THREE from 'three';
import { SUN, SUN_COL, makeSky } from './env.js';
import { makeNoiseTex, makeNormalTex, makeScaleTex, fbm, clamp, smooth } from './util.js';
import { makeTerrain, makeWater, makePlants, makeDust, setWind, height } from './world.js';
import { Pterosaur, Prey, Sauropod, Triceratops } from './creatures.js';
import { Film, DURATION, SHOTS } from './film.js';
import { Post } from './post.js';

const Q = new URLSearchParams(location.search),
  W = +(Q.get('w') ?? 1920),
  H = Math.round((W * 9) / 16),
  LIVE = !Q.has('capture');
const canvas = document.querySelector('canvas'),
  msg = document.querySelector('#msg');
const r = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
r.setPixelRatio(1);
r.setSize(W, H, false);
r.shadowMap.enabled = true;
r.shadowMap.type = THREE.PCFShadowMap;
r.toneMapping = THREE.NoToneMapping;
r.outputColorSpace = THREE.LinearSRGBColorSpace;

const noise = makeNoiseTex(),
  normal = makeNormalTex((u, v) => 0.5 + 0.5 * fbm(u * 8, v * 8, 6, 8), 512, 9),
  T = { noise, scale: makeScaleTex() };
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x8899aa, 0.00092);
const sky = makeSky(noise);
{
  const s2 = new THREE.Scene(),
    k = makeSky(noise);
  k.material.uniforms.uDisk.value = 0;
  s2.add(k);
  const p = new THREE.PMREMGenerator(r);
  scene.environment = p.fromScene(s2, 0.02, 0.1, 100).texture;
  scene.environmentIntensity = 0.62;
}
scene.add(sky);
const sun = new THREE.DirectionalLight(SUN_COL, 5.4);
sun.castShadow = true;
const MS = LIVE ? 4096 : 8192;
sun.shadow.mapSize.set(MS, MS);
sun.shadow.bias = -0.0002;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0x9db8d8, 0x6b5136, 0.42));
scene.add(makeTerrain(noise, normal));
const water = makeWater();
scene.add(water);
const plants = makePlants(noise);
scene.add(plants);
const ptero = new Pterosaur(T),
  prey = [...Array(14)].map((_, i) => new Prey(T, i)),
  sauropods = [...Array(6)].map((_, i) => new Sauropod(T, i)),
  trikes = [...Array(3)].map((_, i) => new Triceratops(T, i));
for (const o of [ptero, ...prey, ...sauropods, ...trikes]) scene.add(o.group);
const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 7000),
  film = new Film({ ptero, prey, sauropods, trikes, camera });
const dust = makeDust(noise, film.dust());
scene.add(dust);

const tc = document.createElement('canvas');
tc.width = 1920;
tc.height = 1080;
{
  const x = tc.getContext('2d');
  x.fillStyle = '#fff';
  x.textAlign = 'center';
  const line = (t, y, font, sp) => {
    x.font = font;
    x.letterSpacing = sp + 'px';
    for (let i = 0; i < 3; i++) x.fillText(t, 960 + sp / 2, y);
  };
  x.shadowColor = 'rgba(34,20,8,.8)';
  x.shadowBlur = 30;
  line('THE PTEROSAUR HUNT', 742, '600 112px Baskerville, Georgia, serif', 14);
  x.shadowBlur = 20;
  line('Made by Claude Opus 5.6 with three.js', 822, '600 38px "Avenir Next", "Helvetica Neue", Arial, sans-serif', 3);
  line('Every frame is code. No video model.', 876, '500 32px "Avenir Next", "Helvetica Neue", Arial, sans-serif', 3);
}
const title = new THREE.CanvasTexture(tc),
  post = new Post(r, W, H, title);

const halton = (i, b) => {
  let f = 1,
    s = 0;
  while (i > 0) {
    f /= b;
    s += f * (i % b);
    i = Math.floor(i / b);
  }
  return s;
};
const _v = new THREE.Vector3(),
  _f = new THREE.Vector3(),
  _r = new THREE.Vector3(),
  _u = new THREE.Vector3();
let last;
function sample(t, i, n) {
  const o = film.update(t);
  setWind(o.w);
  dust.material.uniforms.uT.value = o.w;
  sky.material.uniforms.uT.value = o.w;
  water.material.uniforms.time.value = o.w * 0.9;
  // the shadow map follows the subject
  const c = o.shc ?? film.pp,
    e = o.sh,
    sc = sun.shadow.camera,
    gy = o.shc ? height(c.x, c.z) + Math.min(8, e * 0.1) : c.y;
  _v.set(c.x, gy, c.z);
  const depth = Math.max(260, e * 1.6);
  sun.target.position.copy(_v);
  sun.position.copy(_v).addScaledVector(SUN, depth);
  sc.left = sc.bottom = -e / 2;
  sc.right = sc.top = e / 2;
  sc.near = 1;
  sc.far = depth * 2.2;
  sc.updateProjectionMatrix();
  sun.shadow.normalBias = 0.012 + (e / MS) * 1.1;
  sun.shadow.radius = e < 60 ? 2.2 : 1.2;
  if (last !== o.shot) {
    for (const m of plants.children) if (m.userData.small) m.castShadow = e < 140;
    last = o.shot;
  }
  camera.setViewOffset(W, H, halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5, W, H);
  if (o.ap > 0 && n > 1) {
    const a = i * 2.39996,
      q = o.ap * Math.sqrt((i + 0.5) / n);
    camera.matrixWorld.extractBasis(_r, _u, _f);
    const p = camera.position.clone().addScaledVector(_f, -o.focus);
    camera.position.addScaledVector(_r, Math.cos(a) * q).addScaledVector(_u, Math.sin(a) * q);
    camera.up.copy(_u);
    camera.lookAt(p);
    camera.updateMatrixWorld(true);
  }
  r.setRenderTarget(post.scene);
  r.render(scene, camera);
  return o;
}
function frame(t, n = 1, shutter = 0.5 / 30) {
  post.begin();
  let o = film.update(t);
  const m = n > 1 ? Math.round(n * o.samples) : 1,
    idx = o.shot;
  for (let i = 0; i < m; i++) {
    const tt = Math.min(t + ((i + 0.5) / m) * (m > 1 ? shutter : 0), SHOTS[idx].at + SHOTS[idx].dur - 1e-4);
    o = sample(tt, i, m);
    post.accumulate(1 / m);
  }
  camera.clearViewOffset();
  film.update(t);
  const p = camera.position.clone().addScaledVector(SUN, 1000),
    d = camera.getWorldDirection(_f).dot(SUN);
  p.project(camera);
  post.finish(
    o,
    new THREE.Vector2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5),
    smooth(0.25, 0.75, d) * smooth(2.2, 1.0, Math.max(Math.abs(p.x), Math.abs(p.y))),
  );
  return o;
}
window.film = {
  film,
  frame,
  DURATION,
  SHOTS: SHOTS.map((s) => ({ at: s.at, dur: s.dur })),
  scene,
  camera,
  r,
  THREE,
  async grab(t, n, q = 0.97) {
    const o = frame(t, n);
    const b = await new Promise((k) => canvas.toBlob(k, 'image/jpeg', q));
    return { b, o };
  },
  worldTime(t) {
    let i = 0;
    while (i < SHOTS.length - 1 && t >= SHOTS[i + 1].at) i++;
    const f = t - SHOTS[i].at;
    return [i, SHOTS[i].w(f, f / SHOTS[i].dur)];
  },
};
frame(0, 1);
window.ready = true;
msg.textContent = '';
if (LIVE) {
  let t0 = performance.now(),
    off = +(Q.get('t') ?? 0),
    play = true,
    cur = off;
  addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      play = !play;
      off = cur;
      t0 = performance.now();
    }
    if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
      off = (cur + (e.code === 'ArrowRight' ? 2 : -2) + DURATION) % DURATION;
      cur = off;
      t0 = performance.now();
    }
  });
  r.setAnimationLoop(() => {
    if (play) cur = (off + (performance.now() - t0) / 1000) % DURATION;
    frame(cur, 1);
  });
}
