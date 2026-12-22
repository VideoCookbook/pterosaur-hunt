import * as THREE from 'three';
import { buildBody, cone, mirror, Rig, ik2 } from './sdf.js';
import { clamp, mix, smooth, noise2, noise3, TAU } from './util.js';
import { SUN } from './env.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z),
  X = V(1, 0, 0),
  Y = V(0, 1, 0),
  Z = V(0, 0, 1);
const rot = (rx, ry = 0, rz = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
const between = (a, b) => new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());
const lerpC = (a, b, t) => a.map((v, i) => mix(v, b[i], clamp(t)));

function skinMat(T, { scale = 6, bump = 0.004, wrinkle = 0.5, rough = 0.72, env = 0.8, sheen = 0 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: rough,
    envMapIntensity: env,
    sheen,
    sheenRoughness: 0.6,
    sheenColor: 0xffe0b0,
  });
  m.userData.sense = { value: 0 };
  m.userData.hide = { value: 0 };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { tS: { value: T.scale }, tN: { value: T.noise }, uSense: m.userData.sense, uHide: m.userData.hide });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vR, vRN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR=position; vRN=normal;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec3 vR, vRN; uniform sampler2D tS, tN; uniform float uSense, uHide;
      vec4 tri(sampler2D t, vec3 p){ vec3 w = pow(abs(normalize(vRN)), vec3(4.)); w /= w.x+w.y+w.z; return texture2D(t,p.zy)*w.x+texture2D(t,p.xz)*w.y+texture2D(t,p.xy)*w.z; }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      vec4 sc = tri(tS, vR*${scale.toFixed(3)}), sn = tri(tN, vR*${(scale * 0.45).toFixed(3)});
      float bh = sc.r*${(1 - wrinkle).toFixed(2)} + sc.b*${wrinkle.toFixed(2)} + sn.r*.6;
      diffuseColor.rgb *= (.70+.42*sc.r)*(.86+.28*sc.g)*(.62+.76*sn.r);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
      { vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition); vec2 dh = vec2(dFdx(bh), dFdy(bh))*${bump.toFixed(5)};
        vec3 r1 = cross(sy,normal), r2 = cross(normal,sx); float det = dot(sx,r1)*faceDirection; vec3 gr = sign(det)*(dh.x*r1+dh.y*r2); normal = normalize(abs(det)*normal-gr); }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `
      { float fr = pow(1.-abs(dot(normalize(normal),normalize(vViewPosition))),1.6); float bk = max(dot(normalize(vFogRay),SUN_DIR),0.); totalEmissiveRadiance += SUN_COL*(diffuseColor.rgb+.04)*bk*bk*fr*fr*2.6 + uSense*(vec3(2.6,.75,.10)*fr + vec3(.55,.20,.05)); }`,
      );
  };
  m.customProgramCacheKey = () => [scale, bump, wrinkle].join();
  return m;
}

function eyeMat(T, axis, { iris = [1.0, 0.42, 0.04], iris2 = [0.45, 0.1, 0.01], pupil = 0.34, size = 1.0 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.5 });
  m.userData.pupil = { value: pupil };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { tN: { value: T.noise }, uPupil: m.userData.pupil });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR=normalize(position);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vR; uniform sampler2D tN; uniform float uPupil;')
      .replace(
        '#include <color_fragment>',
        `
      { vec3 ax = normalize(vec3(${axis.map((v) => v.toFixed(3)).join(',')})), u = normalize(cross(vec3(0,1,0),ax)), w = cross(ax,u); vec3 q = normalize(vR);
        float a = acos(clamp(dot(q,ax),-1.,1.))/${size.toFixed(2)}, th = atan(dot(q,w),dot(q,u))/6.28318;
        float f = texture2D(tN, vec2(th*6., a*.10)).g, f2 = texture2D(tN, vec2(th*14., a*.22+.4)).r;
        float p = uPupil*(1.+.05*(f2-.5)); vec3 c = mix(vec3(${iris2.join(',')}), vec3(${iris.map((v) => v.toFixed(3)).join(',')}), clamp(f*1.3-.35+.5*f2,0.,1.));
        c = mix(c, vec3(1.,.72,.20), .75*smoothstep(p+.26,p+.03,a)*f2); c *= smoothstep(.95,.70,a)*.95+.05;
        c = mix(c, vec3(.028,.018,.012), smoothstep(.92,.97,a)); c *= smoothstep(p-.015,p+.03,a); diffuseColor.rgb = c; }`,
      );
  };
  m.customProgramCacheKey = () => 'eye' + axis + iris + size;
  return m;
}

// ================================ pterosaur ================================
export class Pterosaur {
  constructor(T) {
    const HD = [0, 0.07, 2.18],
      h = (x, y, z) => [x, y + HD[1], z + HD[2]];
    const neckZ = [0.42, 0.78, 1.14, 1.5, 1.85],
      neckY = [0.05, 0.08, 0.09, 0.09, 0.08];
    const arm = { S: [0.2, 0.09, 0.22], L: [0.62, 0.88, 1.1, 1.4, 0.98, 0.62, 0.36] },
      an = ['hu', 'fa', 'me', 'p1', 'p2', 'p3', 'p4'];
    const defs = [
      ['torso', null, [0, 0, 0]],
      ['tail', 'torso', [0, 0.02, -0.5]],
    ];
    neckZ.forEach((z, i) => defs.push(['n' + (i + 1), i ? 'n' + i : 'torso', [0, neckY[i], z]]));
    defs.push(['head', 'n5', HD], ['jaw', 'head', h(0, -0.055, 0.04)]);
    for (const [s, k] of [
      ['L', 1],
      ['R', -1],
    ]) {
      let x = arm.S[0];
      an.forEach((n, i) => {
        defs.push([n + s, i ? an[i - 1] + s : 'torso', [x * k, arm.S[1], arm.S[2]]]);
        x += arm.L[i];
      });
      defs.push(['tip' + s, 'p4' + s, [x * k, arm.S[1], arm.S[2]]]);
      defs.push(
        ['th' + s, 'torso', [0.12 * k, -0.03, -0.42]],
        ['sh' + s, 'th' + s, [0.27 * k, -0.04, -0.88]],
        ['ft' + s, 'sh' + s, [0.33 * k, -0.04, -1.48]],
        ['to' + s, 'ft' + s, [0.35 * k, -0.05, -1.72]],
      );
    }
    this.rig = new Rig(defs);
    this.group = this.rig.group;
    this.arm = arm;
    this.an = an;
    const n3 = (x, y, z, f) => noise3(x * f, y * f, z * f);

    // body, neck and legs
    const body = [
      cone('torso', [0, 0.02, 0.36], [0, 0, -0.3], 0.235, 0.19, { k: 0.14 }),
      cone('torso', [0, -0.13, 0.24], [0, -0.05, -0.25], 0.19, 0.12, { k: 0.14 }),
      cone('torso', [0, 0, -0.3], [0, 0.01, -0.52], 0.18, 0.09, { k: 0.1 }),
      cone('tail', [0, 0.02, -0.5], [0, 0.03, -0.78], 0.075, 0.018, { k: 0.06 }),
      ...mirror([
        cone('torso', [0.1, 0.07, 0.26], [0.24, 0.09, 0.2], 0.15, 0.1, { k: 0.12 }),
        cone('thL', [0.11, -0.03, -0.4], [0.27, -0.04, -0.88], 0.088, 0.052, { k: 0.08 }),
        cone('shL', [0.27, -0.04, -0.88], [0.33, -0.04, -1.48], 0.052, 0.024, { k: 0.03 }),
        cone('ftL', [0.33, -0.04, -1.48], [0.35, -0.05, -1.72], 0.026, 0.021, { k: 0.02 }),
        ...[-0.05, -0.017, 0.017, 0.05].map((d) =>
          cone('toL', [0.35 + d * 0.4, -0.05, -1.7], [0.35 + d * 1.5, -0.055, -1.92 + Math.abs(d)], 0.013, 0.006, { k: 0.014 }),
        ),
      ]),
    ];
    const nr = [0.165, 0.135, 0.118, 0.108, 0.102, 0.105],
      np = [[0, 0.02, 0.25], ...neckZ.map((z, i) => [0, neckY[i], z]), [0, 0.08, 2.24]];
    for (let i = 0; i < 6; i++) body.push(cone(i ? 'n' + i : 'torso', np[i], np[i + 1], i ? nr[i - 1] : 0.19, nr[i], { k: 0.07 }));
    const bodyCol = (x, y, z, nx, ny) => {
      const back = smooth(-0.35, 0.55, ny + 0.3 * n3(x, y, z, 5));
      let c = lerpC([0.62, 0.5, 0.36], [0.15, 0.092, 0.055], back);
      c = lerpC(c, [0.07, 0.045, 0.032], back * 0.8 * smooth(0.1, 0.5, n3(x, y, z, 7)));
      if (z > 0.5) c = lerpC(c, [0.42, 0.15, 0.055], 0.55 * smooth(0.5, 2, z) * (1 - 0.5 * back));
      if (z < -0.62 && Math.abs(x) > 0.1) c = lerpC(c, [0.2, 0.145, 0.1], smooth(-0.6, -1, z));
      return c;
    };
    this.bodyMat = skinMat(T, { scale: 5, bump: 0.003, rough: 0.85 });
    const bg = buildBody({ prims: body, bones: defs, cell: 0.0145, color: bodyCol, soft: 0.35 });
    this.rig.mesh(bg, this.bodyMat);
    this.addFur(bg, T);

    // head and jaw
    const hp = (a, b, ra, rb, o) => cone('head', h(...a), h(...b), ra, rb, o);
    const eyeP = [0.092, 0.045, 0.2];
    const head = [
      hp([0, 0.02, -0.02], [0, 0.035, 0.2], 0.105, 0.122, { k: 0.06, sx: 0.92 }),
      hp([0, 0.035, 0.2], [0, 0.02, 0.55], 0.118, 0.08, { k: 0.07, sx: 0.72 }),
      hp([0, 0.02, 0.55], [0, -0.018, 1.62], 0.08, 0.013, { k: 0.05, sx: 0.6 }),
      hp([0, 0.1, 0.5], [0, 0.27, 0.04], 0.035, 0.06, { k: 0.07, sx: 0.26 }),
      hp([0, 0.27, 0.04], [0, 0.42, -0.4], 0.07, 0.03, { k: 0.06, sx: 0.2 }),
      hp([0, 0.1, 0.1], [0, 0.33, -0.24], 0.07, 0.06, { k: 0.08, sx: 0.24 }),
      ...mirror([
        hp([0.07, 0.108, 0.09], [0.082, 0.094, 0.3], 0.021, 0.017, { k: 0.035 }),
        hp([0.074, -0.015, 0.12], [0.074, -0.005, 0.32], 0.022, 0.018, { k: 0.04 }),
        hp([0.03, -0.035, 0.1], [0.028, -0.045, 0.62], 0.05, 0.025, { k: 0.04 }),
      ]).map((p) => ({ ...p, bone: 'head' })),
    ];
    const cuts = [1, -1].flatMap((k) => [
      cone('head', h(eyeP[0] * k * 1.02, eyeP[1], eyeP[2]), h(eyeP[0] * k * 1.5, eyeP[1], eyeP[2] + 0.02), 0.0385, 0.044),
      cone('head', h(0.034 * k, 0.045, 0.7), h(0.07 * k, 0.055, 0.8), 0.01, 0.012, { k: 0.01 }),
    ]);
    const headCol = (x, y0, z0) => {
      const y = y0 - HD[1],
        z = z0 - HD[2],
        n = n3(x, y, z, 14),
        m = n3(x, y, z, 40);
      let c = lerpC([0.5, 0.33, 0.15], [0.66, 0.46, 0.2], 0.5 + n);
      c = lerpC(c, [0.16, 0.1, 0.06], smooth(0.9, 1.6, z) * 0.75 + 0.5 * smooth(0.02, 0.09, y - 0.035 + z * 0.035) * smooth(0.4, 0.7, z));
      c = lerpC(c, [0.1, 0.06, 0.04], 0.5 * smooth(0.25, 0.6, m));
      c = lerpC([0.105, 0.075, 0.06], c, smooth(0.24, 0.52, z + 0.06 * n));
      const e = Math.hypot(y - eyeP[1], (z - eyeP[2]) * 0.85);
      c = lerpC(c, [0.08, 0.2, 0.27], smooth(0.125, 0.06, e + 0.03 * n));
      c = lerpC(c, [0.02, 0.018, 0.016], smooth(0.058, 0.044, e));
      const cr = smooth(0.13, 0.19, y + 0.1 * z) * smooth(0.85, 0.55, z);
      if (cr > 0) {
        const st = smooth(0.1, 0.5, Math.sin((z * 1.5 + y * 1.2) * 20 + n * 3));
        let k = lerpC([0.72, 0.1, 0.025], [0.86, 0.38, 0.05], smooth(0.18, 0.42, y + n * 0.05));
        k = lerpC(k, [0.09, 0.03, 0.025], st * 0.65);
        c = lerpC(c, k, cr);
      }
      return c;
    };
    this.headMat = skinMat(T, { scale: 9, bump: 0.0016, wrinkle: 0.75, rough: 0.58, env: 0.9 });
    this.rig.mesh(buildBody({ prims: head, cuts, bones: defs, cell: 0.0082, color: headCol, soft: 0.3 }), this.headMat);
    const jp = (a, b, ra, rb, o) => cone('jaw', h(...a), h(...b), ra, rb, o);
    const jaw = [
      jp([0, -0.085, 0.55], [0, -0.052, 1.56], 0.036, 0.01, { k: 0.03, sx: 0.7 }),
      ...mirror([jp([0.055, -0.075, 0.04], [0, -0.088, 0.6], 0.034, 0.032, { k: 0.035 })]).map((p) => ({ ...p, bone: 'jaw' })),
      jp([0, -0.085, 0.05], [0, -0.095, 0.5], 0.038, 0.022, { k: 0.06, sx: 1.2 }),
    ];
    this.rig.mesh(
      buildBody({
        prims: jaw,
        bones: defs,
        cell: 0.0082,
        color: (x, y, z) => lerpC(headCol(x, HD[1] + 0.0, z), [0.55, 0.4, 0.22], 0.35),
        soft: 0.3,
      }),
      this.headMat,
    );

    this.eyes = [1, -1].map((k) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.0385, 64, 48), eyeMat(T, [k * 0.95, 0.05, 0.3]));
      m.position.set((eyeP[0] - 0.016) * k, eyeP[1], eyeP[2]);
      m.receiveShadow = true;
      this.rig.b.head.add(m);
      return m;
    });
    this.eyeP = eyeP;

    // arms
    const armMat = skinMat(T, { scale: 6, bump: 0.002, rough: 0.75 }),
      ar = [0.088, 0.058, 0.046, 0.042, 0.033, 0.024, 0.016, 0.007];
    for (const [s, k] of [
      ['L', 1],
      ['R', -1],
    ]) {
      const ps = [];
      let x = arm.S[0];
      an.forEach((n, i) => {
        const o = { k: 0.025 };
        ps.push(
          cone(n + s, [x * k, 0.09, 0.22], [(x + arm.L[i]) * k, 0.09, 0.22], ar[i], ar[i + 1], o),
          cone(n + s, [x * k, 0.09, 0.22], [(x + 0.03) * k, 0.09, 0.22], ar[i] * 1.16, ar[i] * 1.1, o),
        );
        x += arm.L[i];
      });
      ps.push(
        cone('hu' + s, [0.25 * k, 0.075, 0.2], [0.62 * k, 0.085, 0.21], 0.095, 0.055, { k: 0.05 }),
        cone('fa' + s, [0.86 * k, 0.085, 0.215], [1.3 * k, 0.09, 0.22], 0.066, 0.045, { k: 0.04 }),
      );
      const wx = arm.S[0] + arm.L[0] + arm.L[1] + arm.L[2];
      for (const [i, d] of [
        [0, -0.06],
        [1, -0.02],
        [2, 0.03],
      ])
        ps.push(
          cone('me' + s, [(wx + d) * k, 0.075, 0.25], [(wx + d * 1.6) * k, 0.055, 0.35 - i * 0.012], 0.014, 0.011, { k: 0.015 }),
          cone('me' + s, [(wx + d * 1.6) * k, 0.055, 0.35 - i * 0.012], [(wx + d * 1.8) * k, 0.01, 0.395 - i * 0.012], 0.012, 0.002, {
            k: 0.01,
          }),
        );
      this.rig.mesh(
        buildBody({
          prims: ps,
          bones: defs,
          cell: 0.0115,
          soft: 0.5,
          color: (x, y, z, nx, ny) => lerpC([0.4, 0.3, 0.21], [0.15, 0.1, 0.066], smooth(-0.4, 0.5, ny + 0.4 * n3(x, y, z, 6))),
        }),
        armMat,
      );
    }
    this.makeMembrane(T);
    this.pose({});
  }

  addFur(geo, T) {
    const N = 16;
    this.fur = [];
    for (let i = 1; i <= N; i++) {
      const s = i / N,
        m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.75 });
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uS = { value: s };
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uS; varying vec3 vR; varying float vL;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
          vR = position; float leg = smoothstep(.15,.24,abs(position.x))*smoothstep(-.55,-.85,position.z); vL = (1.-.93*leg)*smoothstep(2.32,2.12,position.z);
          transformed += (normal*uS*.052 + vec3(0.,-.18,-1.)*.055*uS*uS)*vL;`,
          );
        sh.fragmentShader = sh.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
          uniform float uS; varying vec3 vR; varying float vL; float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }`,
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
          float an = atan(vR.y-.03, abs(vR.x)+1e-4); vec2 uv = vec2(an*22., vR.z*62.), c = floor(uv), f = fract(uv)-.5; float r = h21(c+step(0.,vR.x)*77.), hh = .45+.55*r; f += (vec2(h21(c+3.),h21(c+9.))-.5)*.5;
          if (vL<.03 || uS>hh || length(f) > .62*(1.-uS/hh)+.05) discard; diffuseColor.rgb *= (.42+.95*uS)*(.75+.5*h21(c+5.));`,
          )
          .replace(
            '#include <emissivemap_fragment>',
            `{ float b=max(dot(normalize(vFogRay),SUN_DIR),0.); float rim=pow(1.-abs(dot(normalize(vNormal),normalize(vViewPosition))),2.); totalEmissiveRadiance += SUN_COL*diffuseColor.rgb*b*b*rim*3.5*uS; }`,
          );
      };
      m.customProgramCacheKey = () => 'fur';
      const mesh = this.rig.mesh(geo, m, false);
      this.fur.push(mesh);
    }
  }

  makeMembrane(T) {
    const U = (this.MU = 56),
      W = (this.MW = 16),
      m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.62, envMapIntensity: 0.8 });
    m.shadowSide = THREE.DoubleSide;
    m.onBeforeCompile = (s) => {
      s.uniforms.tN = { value: T.noise };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aUV; varying vec3 vM;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvM = aUV;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vM; uniform sampler2D tN; float gT;')
        .replace(
          '#include <color_fragment>',
          `
        float u = vM.x, v = vM.y; vec2 q = vec2(u*5.2, v*1.7);
        float bl = texture2D(tN, q*.22).r, fi = texture2D(tN, vec2(u*9.+v*1.1, v*.10)).b, vn = texture2D(tN, q*vec2(.55,.34)+vec2(v*.25,0.)).g, v2 = texture2D(tN, q*vec2(1.6,.8)+.3).g;
        float vein = smoothstep(.90,.985,vn) + .55*smoothstep(.90,.98,v2);
        float bars = smoothstep(.42,.62, texture2D(tN, vec2(u*.85, v*.12+.4)).r + .10*sin(u*34.));
        vec3 c = mix(vec3(.30,.185,.105), vec3(.115,.066,.042), smoothstep(.35,.68,bl)); c = mix(c, vec3(.062,.036,.027), bars*.55*smoothstep(.1,.6,u)); c = mix(c, vec3(.05,.03,.025), smoothstep(.86,1.,v)*.7);
        c *= (.72+.55*fi)*(1.-.45*clamp(vein,0.,1.)); diffuseColor.rgb = c; gT = (.55+.6*(1.-bl))*(1.-.62*clamp(vein,0.,1.))*(1.-bars*.4)*(.7+.5*fi)*(1.-.45*smoothstep(.12,.0,v));`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `{ float bh = fi*.35 + vein*.6 + .4*sin(u*260.)*.25; vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition); vec2 dh = vec2(dFdx(bh),dFdy(bh))*.0045; vec3 r1 = cross(sy,normal), r2 = cross(normal,sx); float det = dot(sx,r1); normal = normalize(abs(det)*normal - sign(det)*(dh.x*r1+dh.y*r2)); }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `{ vec3 sv = normalize((viewMatrix*vec4(SUN_DIR,0.)).xyz); float back = smoothstep(-.02,.55,-dot(normal,sv)); totalEmissiveRadiance += SUN_COL*vec3(1.25,.40,.13)*gT*back*(.62+.9*pow(max(dot(normalize(vFogRay),SUN_DIR),0.),3.)); }`,
        );
    };
    this.wings = ['L', 'R'].map((s) => {
      const g = new THREE.BufferGeometry(),
        n = (U + 1) * (W + 1),
        a = new Float32Array(n * 3),
        idx = [];
      for (let i = 0; i <= U; i++) for (let j = 0; j <= W; j++) a.set([i / U, j / W, 0], (i * (W + 1) + j) * 3);
      for (let i = 0; i < U; i++)
        for (let j = 0; j < W; j++) {
          const p = i * (W + 1) + j,
            q = p + W + 1;
          idx.push(p, q, p + 1, p + 1, q, q + 1);
        }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('aUV', new THREE.BufferAttribute(a, 3));
      g.setIndex(idx);
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      const PU = 24,
        PW = 6,
        pg = new THREE.BufferGeometry(),
        pn = (PU + 1) * (PW + 1),
        pa = new Float32Array(pn * 3),
        pi = [];
      for (let i = 0; i <= PU; i++)
        for (let j = 0; j <= PW; j++) pa.set([(i / PU) * 0.35, 0.2 + (0.4 * j) / PW, 0], (i * (PW + 1) + j) * 3);
      for (let i = 0; i < PU; i++)
        for (let j = 0; j < PW; j++) {
          const p = i * (PW + 1) + j,
            q = p + PW + 1;
          pi.push(p, q, p + 1, p + 1, q, q + 1);
        }
      pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pn * 3), 3));
      pg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pn * 3), 3));
      pg.setAttribute('aUV', new THREE.BufferAttribute(pa, 3));
      pg.setIndex(pi);
      const pm = new THREE.Mesh(pg, m);
      pm.frustumCulled = false;
      pm.castShadow = pm.receiveShadow = true;
      this.group.add(pm);
      return { s, mesh, pm, PU, PW };
    });
  }

  /** headQ: head rotation in body space. phase: flap angle. */
  pose({
    phase = 0,
    amp = 0,
    fold = 0,
    dihedral = 0.1,
    jaw = 0,
    headQ = new THREE.Quaternion(),
    neckDip = 0,
    legs = 0,
    time = 0,
    load = 1,
    legReach = 0,
  }) {
    const R = this.rig,
      set = { torso: new THREE.Quaternion() };
    // the neck rises a little out of the shoulders and then follows the head
    for (let i = 1; i <= 5; i++) {
      const t = i / 6,
        base = rot(-0.22 * (1 - t) + neckDip * Math.sin(Math.PI * Math.min(1, t * 1.1)));
      set['n' + i] = base.slerp(headQ, t * t * 0.6 + t * 0.4);
    }
    set.head = headQ.clone();
    set.jaw = headQ.clone().multiply(rot(jaw));
    const up = amp * 0.3 * Math.max(0, Math.cos(phase - 0.35)),
      F = clamp(fold + up);
    const sw = [
      mix(-0.34, -0.98, F),
      mix(0.4, 0.98, F),
      mix(0.02, -0.42, F),
      mix(-0.2, -1.42, F),
      mix(-0.36, -1.56, F),
      mix(-0.52, -1.64, F),
      mix(-0.7, -1.7, F),
    ];
    const A = [0.62, 0.6, 0.56, 0.52, 0.54, 0.56, 0.58],
      lag = [0, 0.22, 0.42, 0.72, 1.0, 1.25, 1.45],
      curl = [0, 0, 0.02, 0.05, 0.11, 0.17, 0.23];
    for (const [s, k] of [
      ['L', 1],
      ['R', -1],
    ]) {
      this.an.forEach((n, i) => {
        const e =
          dihedral * (1 - 0.25 * F) +
          amp * A[i] * Math.sin(phase - lag[i]) +
          curl[i] * load * (1 - F) +
          0.012 * Math.sin(time * 7.3 + i * 1.3 + k) -
          fold * 0.1 * (i > 2 ? 1 : -0.6);
        const c = Math.cos(e);
        set[n + s] = between(V(k, 0, 0), V(k * c * Math.cos(sw[i]), Math.sin(e), c * Math.sin(sw[i])));
      });
      const w = 0.06 * Math.sin(phase - 1.2) * amp + 0.02 * Math.sin(time * 3 + k);
      set['th' + s] = rot(w + legs * 0.5 + legReach * 1.2, -k * 0.02);
      set['sh' + s] = rot(w * 1.5 + legs * 0.2 + legReach * 0.5);
      set['ft' + s] = rot(-0.12 + w * 2);
      set['to' + s] = rot(-0.2 + w * 2.4);
    }
    set.tail = rot(0.05 * Math.sin(phase - 1));
    R.apply(set);
    this.updateWings(phase, amp, F, load, time);
  }

  updateWings(phase, amp, F, load, time) {
    const p = this.rig.p,
      U = this.MU,
      W = this.MW,
      a = V(0, 0, 0),
      b = V(0, 0, 0),
      c = V(0, 0, 0);
    for (const w of this.wings) {
      const s = w.s,
        k = s === 'L' ? 1 : -1;
      const J = [p['hu' + s], p['fa' + s], p['me' + s], p['p1' + s], p['p2' + s], p['p3' + s], p['p4' + s], p['tip' + s]],
        len = [0];
      for (let i = 1; i < J.length; i++) len.push(len[i - 1] + J[i].distanceTo(J[i - 1]));
      const tot = len[len.length - 1];
      const lead = (u, o) => {
        const t = u * tot;
        let i = 1;
        while (i < J.length - 1 && len[i] < t) i++;
        return o.lerpVectors(J[i - 1], J[i], clamp((t - len[i - 1]) / (len[i] - len[i - 1])));
      };
      const an = p['ft' + s].clone().lerp(p['sh' + s], 0.25),
        tip = J[7],
        ctl = an
          .clone()
          .lerp(tip, 0.36)
          .lerp(J[3], 0.3 + 0.12 * F),
        root = V(0.13 * k, 0.02, 0.05);
      const P = w.mesh.geometry.attributes.position,
        up = clamp(0.55 + 0.45 * load + amp * 0.5 * -Math.cos(phase - 0.5), -0.3, 1.3);
      for (let i = 0; i <= U; i++) {
        const u = i / U;
        lead(u, a);
        if (u < 0.09) a.lerp(root, 0.35 * (1 - u / 0.09));
        const t = Math.pow(u, 0.92),
          q = 1 - t;
        b.set(0, 0, 0)
          .addScaledVector(an, q * q)
          .addScaledVector(ctl, 2 * q * t)
          .addScaledVector(tip, t * t);
        const ch = a.distanceTo(b);
        for (let j = 0; j <= W; j++) {
          const v = j / W;
          c.lerpVectors(a, b, v);
          if (u < 0.25) c.x += k * 0.1 * Math.sin(Math.PI * v) * (1 - u / 0.25) * -0.3;
          const bil = Math.sin(Math.PI * Math.pow(v, 0.75)) * ch * 0.105 * up * smooth(0, 0.12, u) * smooth(1, 0.8, u) * (1 - 0.3 * F);
          const rip =
            Math.pow(v, 2.5) *
            (0.012 + 0.035 * F) *
            Math.sin(u * 38 - time * 21 + v * 3) *
            smooth(0, 0.2, u) *
            smooth(1, 0.85, u) *
            Math.min(1, ch);
          c.y += bil + rip;
          P.setXYZ(i * (W + 1) + j, c.x, c.y, c.z);
        }
      }
      P.needsUpdate = true;
      w.mesh.geometry.computeVertexNormals();
      const PP = w.pm.geometry.attributes.position,
        base = p.n1.clone().add(V(0.09 * k, 0.02, 0.02)),
        wr = J[2].clone(),
        mid = base.clone().lerp(wr, 0.5).lerp(J[1], 0.12);
      for (let i = 0; i <= w.PU; i++) {
        const u = i / w.PU,
          q = 1 - u,
          lu = u * (len[2] / tot);
        lead(lu, a);
        b.set(0, 0, 0)
          .addScaledVector(base, q * q)
          .addScaledVector(mid, 2 * q * u)
          .addScaledVector(wr, u * u);
        for (let j = 0; j <= w.PW; j++) {
          const v = j / w.PW;
          c.lerpVectors(a, b, v);
          c.y += 0.05 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u);
          PP.setXYZ(i * (w.PW + 1) + j, c.x, c.y, c.z);
        }
      }
      PP.needsUpdate = true;
      w.pm.geometry.computeVertexNormals();
    }
  }
}

// ================================ small runner (prey) ================================
const PREY = [
  ['hip', null, [0, 0, 0]],
  ['chest', 'hip', [0, 0.01, 0.18]],
  ['nk1', 'chest', [0, 0.04, 0.36]],
  ['nk2', 'nk1', [0, 0.14, 0.45]],
  ['head', 'nk2', [0, 0.26, 0.52]],
  ['t1', 'hip', [0, 0.02, -0.12]],
  ['t2', 't1', [0, 0.025, -0.3]],
  ['t3', 't2', [0, 0.025, -0.5]],
  ['t4', 't3', [0, 0.02, -0.7]],
  ['t5', 't4', [0, 0.015, -0.88]],
  ...[
    ['L', 1],
    ['R', -1],
  ].flatMap(([s, k]) => [
    ['th' + s, 'hip', [0.065 * k, -0.01, 0.01]],
    ['sh' + s, 'th' + s, [0.085 * k, -0.185, 0.1]],
    ['mt' + s, 'sh' + s, [0.085 * k, -0.345, -0.075]],
    ['to' + s, 'mt' + s, [0.085 * k, -0.475, 0.015]],
    ['ua' + s, 'chest', [0.065 * k, -0.03, 0.31]],
    ['fa' + s, 'ua' + s, [0.08 * k, -0.12, 0.28]],
  ]),
];
export const PREY_HIP = 0.497;
let preyGeo;
export class Prey {
  constructor(T, i) {
    if (!preyGeo) {
      const n3 = (x, y, z, f) => noise3(x * f, y * f, z * f);
      const ps = [
        cone('hip', [0, 0, -0.04], [0, 0.005, 0.14], 0.108, 0.112, { k: 0.06, sx: 0.82 }),
        cone('chest', [0, -0.015, 0.14], [0, 0.01, 0.33], 0.112, 0.078, { k: 0.06, sx: 0.84 }),
        cone('nk1', [0, 0.03, 0.33], [0, 0.14, 0.45], 0.066, 0.046, { k: 0.05 }),
        cone('nk2', [0, 0.14, 0.45], [0, 0.255, 0.515], 0.046, 0.041, { k: 0.03 }),
        cone('head', [0, 0.265, 0.52], [0, 0.262, 0.6], 0.049, 0.042, { k: 0.03, sx: 0.9 }),
        cone('head', [0, 0.262, 0.6], [0, 0.236, 0.695], 0.04, 0.019, { k: 0.025, sx: 0.85 }),
        cone('head', [0, 0.225, 0.57], [0, 0.22, 0.68], 0.022, 0.014, { k: 0.02 }),
        cone('t1', [0, 0.01, -0.08], [0, 0.025, -0.3], 0.098, 0.064, { k: 0.05 }),
        cone('t2', [0, 0.025, -0.3], [0, 0.025, -0.5], 0.064, 0.043, { k: 0.03 }),
        cone('t3', [0, 0.025, -0.5], [0, 0.02, -0.7], 0.043, 0.026, { k: 0.02 }),
        cone('t4', [0, 0.02, -0.7], [0, 0.015, -0.88], 0.026, 0.015, { k: 0.02 }),
        cone('t5', [0, 0.015, -0.88], [0, 0.01, -1.06], 0.015, 0.004, { k: 0.02 }),
        ...mirror([
          cone('thL', [0.055, -0.01, 0.015], [0.085, -0.185, 0.1], 0.08, 0.042, { k: 0.045 }),
          cone('shL', [0.085, -0.17, 0.095], [0.085, -0.345, -0.075], 0.043, 0.017, { k: 0.02 }),
          cone('mtL', [0.085, -0.345, -0.075], [0.085, -0.475, 0.015], 0.018, 0.015, { k: 0.012 }),
          ...[-0.032, 0, 0.032].map((d) =>
            cone('toL', [0.085, -0.478, 0.01], [0.085 + d * 1.25, -0.485, 0.11 - Math.abs(d) * 0.7], 0.014, 0.007, { k: 0.012 }),
          ),
          cone('uaL', [0.06, -0.03, 0.31], [0.08, -0.12, 0.28], 0.026, 0.017, { k: 0.02 }),
          cone('faL', [0.08, -0.12, 0.28], [0.072, -0.165, 0.355], 0.016, 0.01, { k: 0.012 }),
          cone('faL', [0.072, -0.165, 0.355], [0.066, -0.18, 0.39], 0.01, 0.004, { k: 0.01 }),
        ]),
      ];
      const color = (x, y, z, nx, ny) => {
        const b = smooth(-0.3, 0.35, ny + 0.25 * n3(x, y, z, 12));
        let c = lerpC([0.66, 0.54, 0.36], [0.235, 0.185, 0.075], b);
        const st = smooth(0.15, 0.5, Math.sin(z * 46 + 5 * n3(x, y, z, 7))) * b;
        c = lerpC(c, [0.05, 0.038, 0.02], st * 0.85);
        if (z > 0.5) {
          c = lerpC(c, [0.34, 0.2, 0.07], 0.5);
          const e = Math.hypot(y - 0.272, z - 0.575);
          c = lerpC(c, [0.03, 0.02, 0.015], smooth(0.04, 0.022, e));
        }
        if (y < -0.3) c = lerpC(c, [0.2, 0.14, 0.085], 0.6);
        return c;
      };
      preyGeo = buildBody({ prims: ps, bones: PREY, cell: 0.0072, color, soft: 0.3 });
    }
    this.rig = new Rig(PREY);
    this.group = this.rig.group;
    this.mat = skinMat(T, { scale: 16, bump: 0.0009, rough: 0.7 });
    this.rig.mesh(preyGeo, this.mat);
    const h = i * 1.71;
    this.mat.color.setRGB(1.12 + 0.16 * Math.sin(h), 1.04 + 0.1 * Math.sin(h * 1.7), 0.88 + 0.08 * Math.cos(h * 2.3));
    if (!Prey.eye)
      Prey.eye = [1, -1].map((k) =>
        eyeMat(T, [k * 0.95, 0.1, 0.3], { iris: [0.75, 0.45, 0.08], iris2: [0.25, 0.11, 0.02], pupil: 0.5, size: 1.3 }),
      );
    [1, -1].forEach((k, j) => {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.0165, 24, 16), Prey.eye[j]);
      e.position.set(0.0345 * k, 0.012, 0.055);
      this.rig.b.head.add(e);
    });
    this.seed = h;
  }
  /** run 0..1, cyc: stride cycles, feed 0..1 head down, held 0..1 in the beak. ground(x,z): height under a model-space point relative to the hip-level zero. */
  pose({ run = 0, cyc = 0, feed = 0, look = 0, held = 0, time = 0, turn = 0, ground = () => 0, speed = 7 }) {
    const R = this.rig,
      r = R.rest,
      set = {},
      s = this.seed,
      bob = run * 0.028 * Math.cos(2 * TAU * cyc + 0.4) - (1 - run) * 0.012 * (1 + Math.sin(time * 2 + s)) * 0.3 - 0.03 * run;
    const br = 0.015 * Math.sin(time * 3.1 + s),
      lean = 0.1 * run - 0.25 * held,
      off = V(0, bob, 0);
    const H = held;
    set.hip = rot(lean + feed * 0.3 + 0.035 * run * Math.sin(2 * TAU * cyc), 0, 0.04 * run * Math.sin(TAU * cyc));
    set.chest = set.hip.clone().multiply(rot(feed * 0.22 + br + H * 0.35, turn * 0.1));
    const al = Math.sin(time * 1.3 + s * 3),
      np = mix(mix(-0.05, 1.05, feed), 0.3, run) + H * 0.7,
      ny = turn * 0.35 + look * (1 - run) + (1 - run) * (1 - feed) * 0.5 * smooth(-0.3, 0.3, al) * Math.sin(s * 5);
    set.nk1 = rot(np + 0.05 * run * Math.sin(2 * TAU * cyc), ny * 0.4);
    set.nk2 = rot(np * 1.15 - 0.1 * run, ny * 0.8);
    set.head = rot(
      mix(mix(0.05, 0.85, feed) + 0.1 * feed * Math.sin(time * 9 + s), 0.12, run) + H * 0.5 + H * 0.25 * Math.sin(time * 11),
      ny,
    );
    let ty = -turn * 0.3,
      tp = -0.08 * run + feed * 0.02 - H * 0.1;
    for (let i = 1; i <= 5; i++) {
      ty +=
        run * 0.1 * Math.sin(TAU * cyc - i * 0.7) +
        (1 - run) * 0.07 * Math.sin(time * 1.7 + s - i * 0.6) +
        H * 0.22 * Math.sin(time * 9 - i * 0.8);
      tp += -0.035 * run - 0.02 + run * 0.03 * Math.sin(2 * TAU * cyc - i * 0.8) - H * 0.17;
      set['t' + i] = rot(tp, ty);
    }
    const S = mix(0.35, speed / 3.1, run),
      D = mix(0.62, 0.36, run),
      O = V(0, 0, 0),
      hipQ = set.hip;
    for (const [sd, k, ph] of [
      ['L', 1, 0],
      ['R', -1, 0.5],
    ]) {
      const c = (((cyc + ph) % 1) + 1) % 1,
        st = c < D,
        q = st ? c / D : (c - D) / (1 - D);
      let z = st ? S * D * (0.5 - q) : S * D * (-0.5 + smooth(0, 1, q)),
        y = st ? 0 : (0.05 + 0.1 * run) * Math.sin(Math.PI * Math.pow(q, 0.72)),
        al2 = st
          ? mix(-0.18, 0.75 * run, q * q)
          : mix(0.75 * run + 0.1, -0.18, smooth(0.25, 1, q)) + run * 0.45 * Math.sin(Math.PI * q) * (1 - q);
      const idle = 1 - run;
      if (idle > 0.99) {
        z = 0.05 * k * Math.sin(s * 9);
        y = 0;
        al2 = 0;
      }
      const toe = V(r['to' + sd].x * mix(1, 0.6, run), r['to' + sd].y + y, r['to' + sd].z + z);
      toe.y += ground(toe.x, toe.z);
      if (H > 0) {
        const kk = Math.sin(time * 13 + k * 1.4) * Math.exp(-Math.max(0, time - (this.tHeld ?? 0)) * 0.22);
        toe.lerp(V(0.09 * k, -0.36 + 0.08 * kk, -0.24 + 0.2 * kk), H);
        al2 = mix(al2, 0.9 + 0.4 * kk, H);
      }
      const ank = toe.clone().add(
        r['mt' + sd]
          .clone()
          .sub(r['to' + sd])
          .applyQuaternion(rot(al2)),
      );
      const hip = r['th' + sd].clone().applyQuaternion(hipQ).add(off),
        l1 = r['th' + sd].distanceTo(r['sh' + sd]),
        l2 = r['sh' + sd].distanceTo(r['mt' + sd]);
      if (H < 1) {
        const need = hip.y - Math.sqrt(Math.max(0, 0.26 ** 2 - (ank.z - hip.z) ** 2)),
          low = Math.max(0, ank.y - need) * (1 - H);
        ank.y -= low;
        toe.z -= low * 0.5;
      }
      const dz = ank.z - hip.z,
        dy = ank.y - hip.y,
        kn = ik2(hip, ank, l1, l2, V(k * 0.12 * Math.hypot(dy, dz), dz, -dy), O.clone()); // knee stays in front of the hip-ankle line at every leg angle
      set['th' + sd] = between(r['sh' + sd].clone().sub(r['th' + sd]), kn.clone().sub(hip));
      set['sh' + sd] = between(r['mt' + sd].clone().sub(r['sh' + sd]), ank.clone().sub(kn));
      set['mt' + sd] = between(r['to' + sd].clone().sub(r['mt' + sd]), toe.clone().sub(ank));
      set['to' + sd] = rot(st ? Math.max(0, al2 - 0.35) : al2 * 0.8);
      const ar = run * 0.25 * Math.sin(TAU * cyc + (k > 0 ? 0 : Math.PI)) + H * 0.5 * Math.sin(time * 12 + k);
      set['ua' + sd] = set.chest.clone().multiply(rot(0.5 * run + ar));
      set['fa' + sd] = set.chest.clone().multiply(rot(-0.3 * run + ar * 1.3));
    }
    R.apply(set, off);
  }
}

// ================================ big quadrupeds ================================
function quadPose(b, { cyc = 0, walk = 0, stride = 2, duty = 0.7, lift = 0.3, ground }) {
  const R = b.rig,
    r = R.rest,
    set = b.set,
    off = V(0, b.bob * Math.cos(2 * TAU * cyc) * walk, 0);
  for (const [n, k, ph, hind] of [
    ['hL', 1, 0, 1],
    ['fL', 1, 0.22, 0],
    ['hR', -1, 0.5, 1],
    ['fR', -1, 0.72, 0],
  ]) {
    const c = (((cyc + ph) % 1) + 1) % 1,
      st = c < duty,
      q = st ? c / duty : (c - duty) / (1 - duty),
      z = walk * (st ? stride * duty * (0.5 - q) : stride * duty * (-0.5 + smooth(0, 1, q))),
      y = walk * (st ? 0 : lift * Math.sin(Math.PI * q));
    const A = r['a' + n].clone();
    A.z += z;
    A.y += y;
    if (ground) A.y += ground(A.x, A.z);
    const hip = r['u' + n].clone().add(off),
      kn = ik2(hip, A, r['u' + n].distanceTo(r['l' + n]), r['l' + n].distanceTo(r['a' + n]), V(0, 0, hind ? 1 : -1), V(0, 0, 0));
    set['u' + n] = between(r['l' + n].clone().sub(r['u' + n]), kn.clone().sub(hip));
    set['l' + n] = between(r['a' + n].clone().sub(r['l' + n]), A.clone().sub(kn));
    set['a' + n] = rot(st ? 0 : walk * 0.5 * Math.sin(Math.PI * q));
  }
  R.apply(set, off);
}
const limbs = (fu, fl, fa, hu, hl, ha) =>
  [
    ['L', 1],
    ['R', -1],
  ].flatMap(([s, k]) =>
    [
      ['uf' + s, 'body', fu],
      ['lf' + s, 'uf' + s, fl],
      ['af' + s, 'lf' + s, fa],
      ['uh' + s, 'body', hu],
      ['lh' + s, 'uh' + s, hl],
      ['ah' + s, 'lh' + s, ha],
    ].map(([n, p, v]) => [n, p, [v[0] * k, v[1], v[2]]]),
  );

let sauGeo;
const SN = [
    [0, 4.3, 2.3],
    [0, 5.2, 3.7],
    [0, 6.2, 4.9],
    [0, 7.3, 5.9],
    [0, 8.4, 6.7],
    [0, 9.4, 7.4],
  ],
  ST = [
    [0, 4.0, -2.4],
    [0, 3.8, -4.2],
    [0, 3.5, -6.0],
    [0, 3.2, -7.8],
    [0, 3.0, -9.6],
    [0, 2.9, -11.4],
    [0, 2.85, -13.4],
  ];
const SD = [
  ['body', null, [0, 0, 0]],
  ...SN.map((p, i) => ['k' + i, i ? 'k' + (i - 1) : 'body', p]),
  ...ST.slice(0, 6).map((p, i) => ['t' + i, i ? 't' + (i - 1) : 'body', p]),
  ...limbs([0.95, 3.5, 1.7], [1.02, 1.95, 1.75], [1.02, 0.55, 1.7], [0.95, 3.6, -1.75], [1.08, 2.1, -1.45], [1.08, 0.6, -1.8]),
];
export class Sauropod {
  constructor(T, i) {
    if (!sauGeo) {
      const nr = [1.0, 0.74, 0.56, 0.46, 0.4, 0.36],
        tr = [1.05, 0.8, 0.58, 0.4, 0.26, 0.15, 0.04];
      const ps = [
        cone('body', [0, 3.75, 1.5], [0, 3.65, -1.5], 1.42, 1.45, { k: 0.8, sx: 0.88 }),
        cone('body', [0, 3.2, 0.8], [0, 3.1, -0.9], 1.3, 1.3, { k: 0.8, sx: 0.95 }),
        cone('body', [0, 3.9, 1.6], SN[0], 1.25, 1.0, { k: 0.7 }),
        cone('body', [0, 3.9, -1.6], ST[0], 1.2, 1.05, { k: 0.6 }),
        ...SN.slice(0, 5).map((p, j) => cone('k' + j, p, SN[j + 1], nr[j], nr[j + 1], { k: 0.3 })),
        cone('k5', [0, 9.42, 7.35], [0, 9.32, 7.95], 0.36, 0.3, { k: 0.15, sx: 0.85 }),
        cone('k5', [0, 9.28, 7.9], [0, 9.12, 8.4], 0.27, 0.19, { k: 0.15 }),
        cone('k5', [0, 9.62, 7.5], [0, 9.55, 7.85], 0.17, 0.12, { k: 0.15 }),
        ...ST.slice(0, 6).map((p, j) => cone('t' + j, p, ST[j + 1], tr[j], tr[j + 1], { k: 0.2 })),
        ...mirror([
          cone('ufL', [0.9, 3.7, 1.7], [1.02, 1.95, 1.75], 0.7, 0.4, { k: 0.4 }),
          cone('lfL', [1.02, 1.95, 1.75], [1.02, 0.55, 1.7], 0.4, 0.33, { k: 0.15 }),
          cone('afL', [1.02, 0.5, 1.7], [1.02, 0.16, 1.76], 0.35, 0.42, { k: 0.1 }),
          cone('uhL', [0.88, 3.6, -1.75], [1.08, 2.1, -1.45], 0.92, 0.52, { k: 0.45 }),
          cone('lhL', [1.08, 2.1, -1.45], [1.08, 0.6, -1.8], 0.5, 0.36, { k: 0.15 }),
          cone('ahL', [1.08, 0.5, -1.78], [1.08, 0.18, -1.68], 0.38, 0.46, { k: 0.1 }),
        ]),
      ];
      sauGeo = buildBody({
        prims: ps,
        bones: SD,
        cell: 0.085,
        soft: 0.4,
        color: (x, y, z, nx, ny) => {
          const n = noise3(x * 0.7, y * 0.7, z * 0.7),
            b = smooth(-0.3, 0.5, ny + 0.4 * n);
          return lerpC(
            lerpC([0.4, 0.34, 0.27], [0.19, 0.16, 0.135], b),
            [0.1, 0.085, 0.075],
            0.7 * b * smooth(0.1, 0.45, noise3(x * 1.3 + 5, y * 1.3, z * 1.3)),
          );
        },
      });
    }
    this.rig = new Rig(SD);
    this.group = this.rig.group;
    this.rig.mesh(sauGeo, skinMat(T, { scale: 1.1, bump: 0.03, wrinkle: 0.7, rough: 0.9 }));
    this.set = {};
    this.bob = 0.06;
    this.s = i * 2.1;
  }
  pose(t, cyc, walk, ground) {
    const s = this.s,
      S = this.set;
    S.body = rot(0.01 * Math.sin(TAU * cyc));
    const dip = 0.1 * Math.sin(t * 0.22 + s) + 0.12 * Math.sin(s * 3);
    for (let i = 0; i < 6; i++)
      S['k' + i] = rot(
        dip * (i + 1) * 0.5 + 0.03 * Math.sin(2 * TAU * cyc - i * 0.5) * walk,
        0.12 * (i + 1) * Math.sin(t * 0.17 + s) * 0.6 + 0.02 * Math.sin(TAU * cyc - i * 0.4),
      );
    S.k5 = rot(0.25 + dip * 2, 0.5 * Math.sin(t * 0.17 + s));
    for (let i = 0; i < 6; i++) S['t' + i] = rot(-0.02 * i, 0.07 * (i + 1) * Math.sin(t * 0.5 + s - i * 0.55));
    quadPose(this, { cyc, walk, stride: 3.0, duty: 0.7, lift: 0.45, ground });
  }
}

let triGeo;
const TD = [
  ['body', null, [0, 0, 0]],
  ['k0', 'body', [0, 1.75, 1.35]],
  ['k1', 'k0', [0, 1.65, 1.85]],
  ['t0', 'body', [0, 1.75, -1.6]],
  ['t1', 't0', [0, 1.45, -2.4]],
  ['t2', 't1', [0, 1.15, -3.2]],
  ...limbs([0.52, 1.55, 1.0], [0.62, 0.92, 0.85], [0.58, 0.3, 1.0], [0.5, 1.75, -1.05], [0.58, 1.02, -0.8], [0.56, 0.36, -1.1]),
];
export class Triceratops {
  constructor(T, i) {
    if (!triGeo) {
      const H = (a, b, ra, rb, o) => cone('k1', a, b, ra, rb, { k: 0.12, ...o });
      const ps = [
        cone('body', [0, 1.72, 0.85], [0, 1.8, -0.9], 0.8, 0.86, { k: 0.4, sx: 0.82 }),
        cone('body', [0, 1.35, 0.5], [0, 1.4, -0.7], 0.7, 0.74, { k: 0.4, sx: 0.92 }),
        cone('k0', [0, 1.72, 1.1], [0, 1.65, 1.85], 0.66, 0.52, { k: 0.3 }),
        cone('body', [0, 1.85, -1.0], [0, 1.75, -1.6], 0.7, 0.52, { k: 0.3 }),
        cone('t0', [0, 1.75, -1.6], [0, 1.45, -2.4], 0.5, 0.32, { k: 0.2 }),
        cone('t1', [0, 1.45, -2.4], [0, 1.15, -3.2], 0.32, 0.16, { k: 0.1 }),
        cone('t2', [0, 1.15, -3.2], [0, 0.95, -3.9], 0.16, 0.03, { k: 0.1 }),
        H([0, 1.6, 1.9], [0, 1.35, 2.55], 0.42, 0.28),
        H([0, 1.35, 2.55], [0, 1.08, 2.98], 0.27, 0.1, { sx: 0.7 }),
        H([0, 1.05, 2.2], [0, 0.98, 2.85], 0.16, 0.09),
        H([0, 1.55, 2.6], [0, 1.78, 2.74], 0.09, 0.02, { k: 0.06 }),
        ...mirror([
          H([0.2, 1.85, 2.1], [0.34, 2.25, 2.55], 0.115, 0.075, { k: 0.08 }),
          H([0.34, 2.25, 2.55], [0.36, 2.42, 3.05], 0.075, 0.012, { k: 0.03 }),
          H([0.12, 1.95, 1.75], [0.45, 2.45, 1.4], 0.17, 0.1, { k: 0.16 }),
          H([0.35, 1.75, 1.75], [0.78, 1.95, 1.45], 0.15, 0.09, { k: 0.18 }),
          H([0.28, 2.1, 1.65], [0.72, 2.35, 1.35], 0.14, 0.085, { k: 0.18 }),
          H([0.0, 2.1, 1.65], [0.12, 2.62, 1.32], 0.14, 0.09, { k: 0.18 }),
        ]).map((p) => ({ ...p, bone: 'k1' })),
        ...mirror([
          cone('ufL', [0.46, 1.6, 1.0], [0.62, 0.92, 0.85], 0.36, 0.2, { k: 0.2 }),
          cone('lfL', [0.62, 0.92, 0.85], [0.58, 0.3, 1.0], 0.2, 0.16, { k: 0.08 }),
          cone('afL', [0.58, 0.28, 1.0], [0.58, 0.1, 1.08], 0.17, 0.19, { k: 0.05 }),
          cone('uhL', [0.44, 1.75, -1.0], [0.58, 1.02, -0.8], 0.52, 0.28, { k: 0.25 }),
          cone('lhL', [0.58, 1.02, -0.8], [0.56, 0.36, -1.1], 0.26, 0.18, { k: 0.08 }),
          cone('ahL', [0.56, 0.3, -1.08], [0.56, 0.11, -0.98], 0.19, 0.21, { k: 0.05 }),
        ]),
      ];
      triGeo = buildBody({
        prims: ps,
        bones: TD,
        cell: 0.042,
        soft: 0.35,
        color: (x, y, z, nx, ny) => {
          const n = noise3(x * 1.7, y * 1.7, z * 1.7),
            b = smooth(-0.3, 0.5, ny + 0.4 * n);
          let c = lerpC([0.44, 0.33, 0.21], [0.205, 0.135, 0.08], b);
          c = lerpC(c, [0.08, 0.055, 0.04], 0.6 * b * smooth(0.1, 0.4, noise3(x * 3, y * 3, z * 3)));
          const horn = z > 2.45 && y > 1.95 ? 1 : 0;
          if (y > 1.9 && z > 1.2 && z < 1.75) c = lerpC(c, [0.42, 0.13, 0.05], 0.55 * smooth(-0.2, 0.3, n));
          return horn ? lerpC([0.55, 0.46, 0.33], [0.12, 0.09, 0.07], smooth(2.6, 3.05, z)) : c;
        },
      });
    }
    this.rig = new Rig(TD);
    this.group = this.rig.group;
    this.rig.mesh(triGeo, skinMat(T, { scale: 2.4, bump: 0.012, wrinkle: 0.6, rough: 0.88 }));
    this.set = {};
    this.bob = 0.03;
    this.s = i * 1.7;
  }
  pose(t, cyc, walk, ground, drink = 0) {
    const s = this.s,
      S = this.set;
    S.body = rot(0);
    S.k0 = rot(0.1 + 0.35 * drink + 0.05 * Math.sin(t * 0.6 + s), 0.15 * Math.sin(t * 0.35 + s));
    S.k1 = rot(0.05 + 0.45 * drink + 0.08 * Math.sin(t * 0.6 + s - 0.5), 0.3 * Math.sin(t * 0.35 + s));
    for (let i = 0; i < 3; i++) S['t' + i] = rot(0, 0.16 * (i + 1) * Math.sin(t * 0.8 + s - i * 0.5));
    quadPose(this, { cyc, walk, stride: 1.5, duty: 0.68, lift: 0.2, ground });
  }
}
