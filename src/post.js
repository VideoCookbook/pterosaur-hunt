import * as THREE from 'three';
const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }';
export class Post {
  constructor(r, W, H, title) {
    this.r = r;
    this.W = W;
    this.H = H;
    const hf = { type: THREE.HalfFloatType, depthBuffer: false };
    this.scene = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
    this.acc = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType, depthBuffer: false });
    this.mips = [];
    for (let i = 1; i <= 7; i++)
      this.mips.push([0, 1].map(() => new THREE.WebGLRenderTarget(Math.max(2, W >> i), Math.max(2, H >> i), hf)));
    this.rays = new THREE.WebGLRenderTarget(W >> 2, H >> 2, hf);
    const M = (fs, u, o = {}) =>
      new THREE.ShaderMaterial({
        vertexShader: VS,
        fragmentShader: 'varying vec2 vUv;' + fs,
        uniforms: u,
        depthTest: false,
        depthWrite: false,
        ...o,
      });
    this.add = M(
      'uniform sampler2D t; uniform float k; void main(){ vec3 c = texture2D(t,vUv).rgb; c = clamp(c,0.,90.); if(!(c.r+c.g+c.b>=0.)) c=vec3(0.); gl_FragColor = vec4(c*k,k); }',
      { t: { value: null }, k: { value: 1 } },
      {
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendEquation: THREE.AddEquation,
        transparent: true,
      },
    );
    this.down = M(
      `uniform sampler2D t; uniform vec2 px; uniform float first; void main(){ vec3 s=vec3(0.); float w=0.; for(int j=-1;j<=2;j++)for(int i=-1;i<=2;i++){ vec2 o=(vec2(i,j)-.5); float g=exp(-dot(o,o)*.55); vec3 c=texture2D(t,vUv+o*px).rgb; if(first>.5){ float l=max(c.r,max(c.g,c.b)); g/=1.+l*.15; } s+=c*g; w+=g; } gl_FragColor=vec4(s/w,1.); }`,
      { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } },
    );
    this.up = M(
      `uniform sampler2D t, t2; uniform vec2 px; void main(){ vec3 s=vec3(0.); for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ float g=(2.-abs(float(i)))*(2.-abs(float(j))); s+=texture2D(t2,vUv+vec2(i,j)*px).rgb*g; } gl_FragColor=vec4(texture2D(t,vUv).rgb*.42+s/16.*.62,1.); }`,
      { t: { value: null }, t2: { value: null }, px: { value: new THREE.Vector2() } },
    );
    this.ray = M(
      `uniform sampler2D t; uniform vec2 sun; void main(){ vec3 s=vec3(0.); vec2 d=(sun-vUv)/48.*.85; vec2 p=vUv; float w=1.; for(int i=0;i<48;i++){ p+=d; vec2 q=clamp(p,0.,1.); vec3 c=texture2D(t,q).rgb; s+=min(max(c-1.55,0.),vec3(3.))*w; w*=.962; } gl_FragColor=vec4(s/22.,1.); }`,
      { t: { value: null }, sun: { value: new THREE.Vector2() } },
    );
    this.fin = M(
      `uniform sampler2D t, b, ry, ti; uniform float uFade, uTitle, uRay, uSeed, uExp, asp; 
      vec3 aces(vec3 v){ v*=uExp; v=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*v; vec3 a=v*(v+.0245786)-.000090537, c=v*(.983729*v+.4329510)+.238081; v=a/c; return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*v,0.,1.); }
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233))+uSeed)*43758.5453); }
      void main(){ vec2 q=vUv-.5; float r2=dot(q*vec2(asp,1.),q*vec2(asp,1.)); vec2 uv=vUv;
        vec3 c=texture2D(t,uv).rgb;
        c=mix(c,texture2D(b,uv).rgb*.62,.115); c+=texture2D(ry,uv).rgb*vec3(1.,.80,.55)*uRay;
        c=aces(c); c=pow(c,vec3(1./2.2)); c=mix(c,c*c*(3.-2.*c),.30); c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.10); c=c*vec3(1.012,1.,.978)+vec3(.004,.004,.010)*(1.-c);
        c*=1.-.34*smoothstep(.25,1.05,r2);
        vec4 tt=texture2D(ti,vUv); c=mix(c,tt.rgb*vec3(.98,.95,.88),tt.a*uTitle); c+=(h(vUv*1.7)-.5)*.022; c*=uFade; gl_FragColor=vec4(c,1.); }`,
      {
        t: { value: null },
        b: { value: null },
        ry: { value: null },
        ti: { value: title },
        uFade: { value: 1 },
        uTitle: { value: 0 },
        uRay: { value: 0 },
        uSeed: { value: 0 },
        uExp: { value: 1 },
        asp: { value: W / H },
      },
    );
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.add);
    this.quad.frustumCulled = false;
    this.qs = new THREE.Scene();
    this.qs.add(this.quad);
  }
  pass(m, target, clear = true) {
    this.quad.material = m;
    const a = this.r.autoClear;
    this.r.autoClear = clear;
    this.r.setRenderTarget(target);
    this.r.render(this.qs, this.cam);
    this.r.autoClear = a;
  }
  begin() {
    this.r.setRenderTarget(this.acc);
    this.r.setClearColor(0, 0);
    this.r.clear();
  }
  accumulate(k) {
    this.add.uniforms.t.value = this.scene.texture;
    this.add.uniforms.k.value = k;
    this.pass(this.add, this.acc, false);
  }
  finish(o, sun, vis) {
    let s = this.acc;
    this.mips.forEach((m, i) => {
      const u = this.down.uniforms;
      u.t.value = s.texture;
      u.px.value.set(1 / s.width, 1 / s.height);
      u.first.value = i ? 0 : 1;
      this.pass(this.down, m[0]);
      s = m[0];
    });
    this.ray.uniforms.t.value = this.mips[1][0].texture;
    this.ray.uniforms.sun.value.copy(sun);
    this.pass(this.ray, this.rays);
    for (let i = this.mips.length - 2; i >= 0; i--) {
      const u = this.up.uniforms,
        m = this.mips[i + 1];
      u.t.value = this.mips[i][0].texture;
      u.t2.value = s.texture;
      u.px.value.set(1 / m[0].width, 1 / m[0].height);
      this.pass(this.up, this.mips[i][1]);
      s = this.mips[i][1];
    }
    const u = this.fin.uniforms;
    u.t.value = this.acc.texture;
    u.b.value = s.texture;
    u.ry.value = this.rays.texture;
    u.uFade.value = o.fade;
    u.uTitle.value = o.title;
    u.uRay.value = vis * 0.55;
    u.uSeed.value = (o.w * 97.3) % 10;
    u.uExp.value = o.exp ?? 0.92;
    this.pass(this.fin, null);
  }
}
