// Light, fog and sky shared by every material.
import * as THREE from 'three';

export const SUN = new THREE.Vector3(-0.47, 0.5, -0.88).normalize();
export const SUN_COL = new THREE.Color(1.0, 0.74, 0.47);
export const FOG_COL = new THREE.Color(0.5, 0.57, 0.66);
const v3 = (v) => `vec3(${v.map((x) => x.toFixed(5)).join(',')})`;
export const GLSL_SUN = `
const vec3 SUN_DIR = ${v3(SUN.toArray())};
const vec3 SUN_COL = ${v3(SUN_COL.toArray())};
vec3 hazeColor(vec3 rd){
  float s = max(dot(normalize(vec3(rd.x, max(rd.y,0.)*.6+.12, rd.z)), normalize(vec3(SUN_DIR.x,.25,SUN_DIR.z))), 0.);
  return mix(${v3(FOG_COL.toArray())}, vec3(1.18,.80,.50), .85*pow(s,5.)) + vec3(.55,.32,.14)*pow(max(dot(rd,SUN_DIR),0.),24.);
}`;

// Replaces three's fog with height fog that warms toward the sun.
THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\nvarying vec3 vFogRay;\n#endif`;
THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG\nvFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif`;
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\nvarying vec3 vFogRay; uniform vec3 fogColor; uniform float fogDensity;\n${GLSL_SUN}\n#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
{ float fd = length(vFogRay); vec3 rd = vFogRay / fd; float hf = .016;
  float k = clamp(rd.y * hf * fd, -6., 60.); float it = abs(k) > 1e-3 ? (1. - exp(-k)) / k : 1.;
  float od = fogDensity * fd * exp(-hf * max(cameraPosition.y, 0.)) * it + fogDensity * .28 * fd;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(rd), 1. - exp(-od)); }
#endif`;

export function makeSky(noiseTex) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { tN: { value: noiseTex }, uT: { value: 0 }, uDisk: { value: 1 } },
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix)*position,1.); gl_Position = p.xyww; }`,
    fragmentShader: `${GLSL_SUN}
    varying vec3 vD; uniform sampler2D tN; uniform float uT, uDisk;
    float dens(vec2 p){ vec2 w = texture2D(tN,p*.11+.3).rg-.5; float a = texture2D(tN,p*.16+w*.16+uT*.0004).r*.62+texture2D(tN,p*.47+w*.1).r*.26+texture2D(tN,p*1.6).r*.12;
      return smoothstep(.50,.74,a+.10*(texture2D(tN,p*.05).a-.5)); }
    void main(){ vec3 d = normalize(vD); float y = max(d.y,0.);
      vec3 hz = hazeColor(vec3(d.x,y,d.z)); vec3 zen = vec3(.075,.19,.44);
      vec3 c = mix(hz, zen, 1.-exp(-y*3.1)); float s = max(dot(d,SUN_DIR),0.);
      c += vec3(1.,.62,.3)*(.30*pow(s,10.)+.8*pow(s,180.));
      if(d.y>.005){ vec2 p = d.xz/(d.y+.16)*1.15; float k = dens(p);
        float sh = dens(p+SUN_DIR.xz*.10); float lit = clamp(1.-sh*.85+.15*k,0.,1.);
        vec3 cc = mix(vec3(.36,.37,.47), vec3(1.35,1.06,.80), lit) + vec3(1.4,.8,.4)*pow(s,14.)*(1.-k*.6);
        c = mix(c, mix(hz,cc,smoothstep(.0,.30,d.y)), k*.88*smoothstep(.0,.13,d.y)); }
      c += uDisk*vec3(60.,42.,22.)*smoothstep(.99965,.99985,dot(d,SUN_DIR));
      gl_FragColor = vec4(c,1.); }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}
