import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const canvas = document.getElementById('c');
const countdownEl = document.getElementById('countdown');
const bigcountEl = document.getElementById('bigcount');
const greetingEl = document.getElementById('greeting');
const muteBtn = document.getElementById('mute');
const autoBtn = document.getElementById('auto');
const bootEl = document.getElementById('boot');

const isMobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 720;
const MAX_SPARKS = isMobile ? 6500 : 12000;
const MAX_SMOKE = isMobile ? 280 : 520;
const MAX_ROCKETS = 28;
const MAX_LIGHTS = isMobile ? 4 : 6;

const PALETTES = [
  { a: [1.0, 0.82, 0.38], b: [1.0, 0.28, 0.08] },
  { a: [1.0, 0.95, 0.72], b: [1.0, 0.55, 0.12] },
  { a: [0.55, 0.82, 1.0], b: [0.18, 0.28, 1.0] },
  { a: [1.0, 0.42, 0.62], b: [0.72, 0.08, 0.42] },
  { a: [0.55, 1.0, 0.62], b: [0.08, 0.55, 0.28] },
  { a: [0.92, 0.62, 1.0], b: [0.42, 0.12, 0.85] },
  { a: [1.0, 1.0, 1.0], b: [0.7, 0.82, 1.0] },
  { a: [1.0, 0.55, 0.18], b: [0.85, 0.08, 0.05] },
  { a: [0.35, 1.0, 0.95], b: [0.05, 0.45, 0.7] },
  { a: [1.0, 0.78, 0.22], b: [1.0, 0.18, 0.42] },
];

const SHELLS = [
  'peony', 'peony', 'chrysanthemum', 'chrysanthemum', 'willow', 'kamuro',
  'palm', 'ring', 'saturn', 'crossette', 'strobe', 'glitter', 'dragon',
  'multibreak', 'heart', 'mine',
];

const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function hexToRgb(hex) {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

class Pool {
  constructor(max, smoke = false) {
    this.max = max;
    this.smoke = smoke;
    this.free = new Int32Array(max);
    this.freeCount = max;
    for (let i = 0; i < max; i++) this.free[i] = max - 1 - i;
    this.alive = new Uint8Array(max);
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.col0 = new Float32Array(max * 3);
    this.col1 = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size = new Float32Array(max);
    this.baseSize = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.flags = new Uint8Array(max);
    this.seed = new Float32Array(max);
    this.trail = new Float32Array(max);
    this.drawSize = new Float32Array(max);
    this.drawAlpha = new Float32Array(max);
    this.drawCol = new Float32Array(max * 3);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.drawCol, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.drawSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.drawAlpha, 1));
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: 1 },
        uSmoke: { value: smoke ? 1 : 0 },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        uniform float uPixelRatio;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = min(28.0, aSize * uPixelRatio * (220.0 / max(1.0, -mv.z)));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        uniform float uSmoke;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = dot(p, p);
          if (r > 1.0) discard;
          float core = exp(-r * mix(4.8, 1.6, uSmoke));
          float halo = exp(-r * mix(1.7, 0.9, uSmoke));
          float a = vAlpha * mix(core + halo * 0.28, halo * 0.42, uSmoke);
          vec3 col = vColor * mix(0.72 + core * 0.28, 0.85, uSmoke);
          col = min(col, vec3(0.92));
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }

  spawn(x, y, z, vx, vy, vz, c0, c1, life, size, drag, grav, flags, trail) {
    if (this.freeCount === 0) this.recycleOldest();
    if (this.freeCount === 0) return -1;
    const i = this.free[--this.freeCount];
    const i3 = i * 3;
    this.alive[i] = 1;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col0[i3] = c0[0]; this.col0[i3 + 1] = c0[1]; this.col0[i3 + 2] = c0[2];
    this.col1[i3] = c1[0]; this.col1[i3 + 1] = c1[1]; this.col1[i3 + 2] = c1[2];
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.drag[i] = drag;
    this.grav[i] = grav;
    this.flags[i] = flags;
    this.seed[i] = Math.random() * 100;
    this.trail[i] = trail || 0;
    return i;
  }

  recycleOldest() {
    let oldest = -1;
    let minLife = 1e9;
    for (let i = 0; i < this.max; i++) {
      if (this.alive[i] && this.life[i] < minLife) {
        minLife = this.life[i];
        oldest = i;
      }
    }
    if (oldest >= 0) this.kill(oldest);
  }

  kill(i) {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    this.drawSize[i] = 0;
    this.drawAlpha[i] = 0;
    this.free[this.freeCount++] = i;
  }

  update(dt, wind, time, sparkPool) {
    const pos = this.pos, vel = this.vel;
    for (let i = 0; i < this.max; i++) {
      if (!this.alive[i]) {
        this.drawSize[i] = 0;
        this.drawAlpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.kill(i);
        continue;
      }
      const i3 = i * 3;
      const drag = Math.exp(-this.drag[i] * dt);
      vel[i3] = vel[i3] * drag + wind.x * dt;
      vel[i3 + 1] = vel[i3 + 1] * drag - this.grav[i] * dt;
      vel[i3 + 2] = vel[i3 + 2] * drag + wind.z * dt;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      if (pos[i3 + 1] < 0.05 && !this.smoke) {
        this.kill(i);
        continue;
      }

      const t = 1 - this.life[i] / this.maxLife[i];
      const fade = t < 0.08 ? t / 0.08 : Math.pow(1 - t, this.smoke ? 1.15 : 0.72);
      let bright = fade;
      const flags = this.flags[i];
      if (flags & 1) {
        const strobe = Math.sin(time * 38 + this.seed[i] * 12);
        bright *= strobe > 0.15 ? 1.05 : 0.08;
      }
      if (flags & 2) {
        bright *= 0.55 + 0.45 * Math.abs(Math.sin(time * 22 + this.seed[i] * 9));
        if (Math.random() < 0.08) bright *= 1.2;
      }
      if (flags & 4) bright *= 0.82 + 0.18 * Math.sin(time * 14 + this.seed[i]);
      bright = Math.min(bright, this.smoke ? 0.7 : 0.82);

      this.col[i3] = lerp(this.col0[i3], this.col1[i3], t);
      this.col[i3 + 1] = lerp(this.col0[i3 + 1], this.col1[i3 + 1], t);
      this.col[i3 + 2] = lerp(this.col0[i3 + 2], this.col1[i3 + 2], t);
      this.drawCol[i3] = Math.min(0.9, this.col[i3] * bright);
      this.drawCol[i3 + 1] = Math.min(0.9, this.col[i3 + 1] * bright);
      this.drawCol[i3 + 2] = Math.min(0.9, this.col[i3 + 2] * bright);
      this.drawAlpha[i] = this.smoke ? fade * 0.32 : Math.min(0.78, fade * 0.82);
      this.drawSize[i] = Math.min(this.smoke ? 7.5 : 2.4, this.baseSize[i] * (this.smoke ? 1 + t * 2.4 : 1 - t * 0.35));

      if (!this.smoke && this.trail[i] > 0 && sparkPool && Math.random() < this.trail[i]) {
        sparkPool.spawn(
          pos[i3], pos[i3 + 1], pos[i3 + 2],
          vel[i3] * 0.12 + rand(-0.3, 0.3),
          vel[i3 + 1] * 0.12 + rand(-0.2, 0.2),
          vel[i3 + 2] * 0.12 + rand(-0.3, 0.3),
          [this.col[i3], this.col[i3 + 1], this.col[i3 + 2]],
          [this.col1[i3] * 0.6, this.col1[i3 + 1] * 0.35, this.col1[i3 + 2] * 0.12],
          rand(0.35, 0.9),
          this.baseSize[i] * 0.45,
          1.6, 4.5, 4, 0
        );
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.86;
renderer.setClearColor(0x05060d, 1);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x070814, 0.012);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 400);
camera.position.set(0, 7.2, 28);
camera.lookAt(0, 10, 0);

const skyUniforms = {
  uFlash: { value: 0 },
  uFlashColor: { value: new THREE.Color(1, 0.82, 0.55) },
  uTime: { value: 0 },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(220, 24, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vP;
      uniform float uFlash;
      uniform vec3 uFlashColor;
      uniform float uTime;
      void main() {
        float h = clamp(normalize(vP).y * 0.5 + 0.5, 0.0, 1.0);
        vec3 top = vec3(0.012, 0.016, 0.045);
        vec3 mid = vec3(0.03, 0.035, 0.08);
        vec3 hor = vec3(0.09, 0.05, 0.055);
        vec3 col = mix(hor, mid, smoothstep(0.28, 0.52, h));
        col = mix(col, top, smoothstep(0.5, 0.95, h));
        col += uFlash * uFlashColor * (0.05 + 0.08 * (1.0 - h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
scene.add(sky);

const starCount = isMobile ? 700 : 1400;
const starPos = new Float32Array(starCount * 3);
const starSize = new Float32Array(starCount);
for (let i = 0; i < starCount; i++) {
  const r = rand(80, 200);
  const th = rand(0, Math.PI * 2);
  const ph = rand(0.08, 1.15);
  starPos[i * 3] = Math.cos(th) * Math.sin(ph) * r;
  starPos[i * 3 + 1] = Math.cos(ph) * r * 0.72 + 18;
  starPos[i * 3 + 2] = Math.sin(th) * Math.sin(ph) * r;
  starSize[i] = rand(0.6, 2.1);
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
const stars = new THREE.Points(starGeo, new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uPR: { value: renderer.getPixelRatio() } },
  vertexShader: `
    attribute float aSize; uniform float uTime; uniform float uPR; varying float vA;
    void main(){
      vA = 0.45 + 0.55 * abs(sin(uTime * 0.7 + position.x * 0.05 + position.z * 0.03));
      vec4 mv = modelViewMatrix * vec4(position,1.0);
      gl_PointSize = aSize * uPR * (180.0 / max(1.0, -mv.z));
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying float vA;
    void main(){
      vec2 p = gl_PointCoord * 2.0 - 1.0;
      float r = dot(p,p); if(r>1.0) discard;
      gl_FragColor = vec4(vec3(0.85,0.9,1.0), vA * exp(-r*3.2));
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
}));
scene.add(stars);

function makeSkyline() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x05060c });
  const winMat = new THREE.MeshBasicMaterial({ color: 0xc9a15a });
  let x = -46;
  while (x < 46) {
    const w = rand(1.4, 3.6);
    const h = rand(2.2, 11.5) * (Math.abs(x) < 8 ? 1.15 : 1);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, rand(1.2, 2.4)), mat);
    mesh.position.set(x + w * 0.5, h * 0.5, rand(-7.5, -4.2));
    g.add(mesh);
    if (h > 4 && Math.random() > 0.35) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.28), winMat);
      win.position.set(mesh.position.x + rand(-w * 0.25, w * 0.25), rand(1.2, h - 0.6), mesh.position.z + 1.25);
      g.add(win);
    }
    x += w + rand(0.15, 0.7);
  }
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 80),
    new THREE.MeshBasicMaterial({ color: 0x070910 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, 8);
  g.add(ground);
  return g;
}
scene.add(makeSkyline());

const waterUniforms = {
  uTime: { value: 0 },
  uFlash: { value: 0 },
  uFlashColor: { value: new THREE.Color(1, 0.8, 0.5) },
};
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(180, 50, 1, 1),
  new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `
      varying vec2 vUv; varying vec3 vW;
      uniform float uTime; uniform float uFlash; uniform vec3 uFlashColor;
      void main(){
        float wave = sin(vW.x * 0.35 + uTime * 0.8) * 0.012 + sin(vW.x * 1.1 - uTime * 1.3) * 0.008;
        vec3 col = vec3(0.012, 0.022, 0.04) + wave;
        float fade = smoothstep(0.0, 0.55, vUv.y);
        col += uFlash * uFlashColor * 0.06 * fade;
        gl_FragColor = vec4(col, 0.88);
      }
    `,
  })
);
water.rotation.x = -Math.PI / 2;
water.position.set(0, 0.02, 22);
scene.add(water);

const mortars = [];
const mortarGroup = new THREE.Group();
for (let i = 0; i < 9; i++) {
  const x = lerp(-16, 16, i / 8) + rand(-0.4, 0.4);
  const z = rand(-1.2, 1.4);
  const tube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.7, 8),
    new THREE.MeshBasicMaterial({ color: 0x1a1c22 })
  );
  tube.position.set(x, 0.35, z);
  mortarGroup.add(tube);
  mortars.push(new THREE.Vector3(x, 0.72, z));
}
scene.add(mortarGroup);

const sparks = new Pool(MAX_SPARKS, false);
const smoke = new Pool(MAX_SMOKE, true);
scene.add(smoke.points);
scene.add(sparks.points);

const reflectMat = sparks.mat.clone();
reflectMat.fragmentShader = sparks.mat.fragmentShader.replace(
  'gl_FragColor = vec4(col, a);',
  'gl_FragColor = vec4(col, a * 0.16);'
);
const reflect = new THREE.Points(sparks.geo, reflectMat);
reflect.scale.y = -1;
reflect.position.y = 0;
reflectMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
scene.add(reflect);

const lights = [];
for (let i = 0; i < MAX_LIGHTS; i++) {
  const l = new THREE.PointLight(0xffffff, 0, 48, 2);
  scene.add(l);
  lights.push({ light: l, life: 0, max: 1 });
}
scene.add(new THREE.AmbientLight(0x1a2238, 0.55));

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), isMobile ? 0.28 : 0.34, 0.32, 0.48);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const rockets = [];
const events = [];
const wind = { x: 0.35, z: 0.08 };
let autoShow = true;
let soundOn = false;
let audioCtx = null;
let flash = 0;
const FLASH_CAP = 0.2;
let flashColor = new THREE.Color(1, 0.82, 0.55);

function addFlash(amount) {
  flash = Math.min(FLASH_CAP, flash + amount);
}
let finaleDone = false;
let yearCelebrated = false;
let lastAuto = 0;
let fountainUntil = 0;
const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 6);
const aimHit = new THREE.Vector3();

function later(delay, fn) {
  events.push({ t: delay, fn });
}

function occupyLight(pos, color, intensity, life) {
  let slot = lights[0];
  for (const s of lights) if (s.life < slot.life) slot = s;
  slot.light.position.copy(pos);
  slot.light.color.copy(color);
  slot.light.intensity = intensity;
  slot.life = life;
  slot.max = life;
}

function puffSmoke(x, y, z, n, spread, size) {
  for (let i = 0; i < n; i++) {
    smoke.spawn(
      x + rand(-spread, spread), y + rand(-spread * 0.4, spread), z + rand(-spread, spread),
      rand(-0.6, 0.6), rand(0.2, 1.1), rand(-0.6, 0.6),
      [0.18, 0.18, 0.2], [0.08, 0.08, 0.09],
      rand(1.6, 3.4), size * rand(0.8, 1.3), 0.55, -0.15, 0, 0
    );
  }
}

function ignition(pos) {
  occupyLight(pos, new THREE.Color(1, 0.75, 0.35), 3.2, 0.18);
  addFlash(0.06);
  puffSmoke(pos.x, pos.y, pos.z, isMobile ? 6 : 10, 0.35, 1.4);
  for (let i = 0; i < (isMobile ? 14 : 24); i++) {
    sparks.spawn(
      pos.x, pos.y, pos.z,
      rand(-2.4, 2.4), rand(1.5, 6.5), rand(-2.4, 2.4),
      [1, 0.85, 0.4], [1, 0.3, 0.05],
      rand(0.18, 0.45), rand(0.7, 1.4), 1.8, 8, 4, 0
    );
  }
  playLaunch(pos);
}

function spawnRocket(target, shell, delay = 0) {
  const launch = () => {
    if (rockets.length >= MAX_ROCKETS) return;
    const mortar = mortars[(Math.random() * mortars.length) | 0];
    const dest = target ? target.clone() : new THREE.Vector3(rand(-14, 14), rand(16, 26), rand(-8, 2));
    dest.y = clamp(dest.y, 13, 30);
    const rocket = {
      pos: mortar.clone(),
      vel: new THREE.Vector3(rand(-0.4, 0.4), rand(18, 23), rand(-0.3, 0.3)),
      dest,
      shell: shell || pick(SHELLS),
      age: 0,
      wobble: rand(0, Math.PI * 2),
      hue: pick(PALETTES),
    };
    if (rocket.shell === 'mine' || rocket.shell === 'fountain') {
      ignition(mortar);
      if (rocket.shell === 'mine') burstMine(mortar, rocket.hue);
      else startFountain(mortar, rocket.hue);
      return;
    }
    ignition(mortar);
    rockets.push(rocket);
  };
  if (delay > 0) later(delay, launch);
  else launch();
}

function burstMine(pos, pal) {
  occupyLight(new THREE.Vector3(pos.x, pos.y + 2, pos.z), new THREE.Color(pal.a[0], pal.a[1], pal.a[2]), 4.2, 0.35);
  const n = isMobile ? 70 : 120;
  for (let i = 0; i < n; i++) {
    const a = rand(-0.7, 0.7);
    const b = rand(0, Math.PI * 2);
    const sp = rand(10, 18);
    sparks.spawn(
      pos.x, pos.y, pos.z,
      Math.sin(a) * Math.cos(b) * sp * 0.45,
      Math.cos(a) * sp,
      Math.sin(a) * Math.sin(b) * sp * 0.45,
      pal.a, pal.b, rand(0.7, 1.3), rand(1.1, 1.8), 0.9, 9, 4, 0.35
    );
  }
  puffSmoke(pos.x, pos.y + 0.4, pos.z, 8, 0.5, 1.6);
  playBoom(pos, 0.7);
}

function startFountain(pos, pal) {
  fountainUntil = clock.elapsedTime + 2.4;
  const tick = () => {
    if (clock.elapsedTime > fountainUntil) return;
    for (let i = 0; i < (isMobile ? 4 : 7); i++) {
      sparks.spawn(
        pos.x + rand(-0.08, 0.08), pos.y, pos.z,
        rand(-1.2, 1.2), rand(9, 14), rand(-1.2, 1.2),
        pal.a, pal.b, rand(0.6, 1.1), rand(0.8, 1.3), 0.7, 10, 4, 0.5
      );
    }
    later(0.05, tick);
  };
  tick();
}

function sphereDir() {
  const u = Math.random();
  const v = Math.random();
  const theta = 2 * Math.PI * u;
  const phi = Math.acos(2 * v - 1);
  return new THREE.Vector3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
}

function burst(pos, shell, pal, scale = 1) {
  const color = new THREE.Color(pal.a[0], pal.a[1], pal.a[2]);
  occupyLight(pos, color, 5.5 * scale, 0.45);
  addFlash(0.09 * scale);
  flashColor.copy(color);
  puffSmoke(pos.x, pos.y, pos.z, isMobile ? 8 : 14, 0.7 * scale, 2.1 * scale);
  playBoom(pos, scale);

  const quality = isMobile ? 0.72 : 1;
  if (shell === 'peony') burstPeony(pos, pal, 90 * quality * scale, 11 * scale, 1.15, 0.15);
  else if (shell === 'chrysanthemum') burstPeony(pos, pal, 110 * quality * scale, 12 * scale, 1.7, 0.85);
  else if (shell === 'willow' || shell === 'kamuro') burstWillow(pos, pal, shell === 'kamuro', quality * scale);
  else if (shell === 'palm') burstPalm(pos, pal, quality * scale);
  else if (shell === 'ring') burstRing(pos, pal, quality * scale, false);
  else if (shell === 'saturn') burstRing(pos, pal, quality * scale, true);
  else if (shell === 'crossette') burstCrossette(pos, pal, quality * scale);
  else if (shell === 'strobe') burstPeony(pos, pal, 80 * quality * scale, 10 * scale, 1.4, 0.1, 1);
  else if (shell === 'glitter') burstPeony(pos, pal, 100 * quality * scale, 10.5 * scale, 1.5, 0.25, 2);
  else if (shell === 'dragon') burstDragon(pos, pal, quality * scale);
  else if (shell === 'multibreak') burstMulti(pos, pal, quality * scale);
  else if (shell === 'heart') burstHeart(pos, pal, quality * scale);
  else burstPeony(pos, pal, 90 * quality * scale, 11 * scale, 1.2, 0.2);
}

function burstPeony(pos, pal, n, speed, life, trail, flags = 4) {
  n = n | 0;
  for (let i = 0; i < n; i++) {
    const d = sphereDir();
    const sp = speed * rand(0.82, 1.08);
    sparks.spawn(
      pos.x, pos.y, pos.z,
      d.x * sp, d.y * sp, d.z * sp,
      pal.a, pal.b, life * rand(0.85, 1.15), rand(1.15, 1.85), 0.85, 7.2, flags, trail
    );
  }
}

function burstWillow(pos, pal, kamuro, q) {
  const goldA = kamuro ? [1, 0.92, 0.55] : [1, 0.78, 0.28];
  const goldB = kamuro ? [1, 0.45, 0.08] : [0.7, 0.22, 0.04];
  const n = ((kamuro ? 70 : 90) * q) | 0;
  for (let i = 0; i < n; i++) {
    const d = sphereDir();
    d.y = Math.abs(d.y) * 0.55 + 0.15;
    d.normalize();
    const sp = rand(6.5, 10.5);
    sparks.spawn(
      pos.x, pos.y, pos.z,
      d.x * sp, d.y * sp, d.z * sp,
      goldA, goldB, rand(2.4, 3.6), rand(1.2, 1.9), 1.35, 5.4, 4, 0.95
    );
  }
}

function burstPalm(pos, pal, q) {
  const arms = 10;
  for (let a = 0; a < arms; a++) {
    const ang = (a / arms) * Math.PI * 2 + rand(-0.08, 0.08);
    const elev = rand(0.55, 1.05);
    const dir = new THREE.Vector3(Math.cos(ang) * Math.cos(elev), Math.sin(elev), Math.sin(ang) * Math.cos(elev));
    const steps = (16 * q) | 0;
    for (let s = 0; s < steps; s++) {
      const sp = 8 + s * 0.55;
      sparks.spawn(
        pos.x, pos.y, pos.z,
        dir.x * sp + rand(-0.4, 0.4), dir.y * sp + rand(-0.2, 0.3), dir.z * sp + rand(-0.4, 0.4),
        pal.a, [1, 0.45, 0.08], rand(1.3, 2.0), rand(1.6, 2.4), 0.7, 6.5, 4, 0.9
      );
    }
  }
}

function burstRing(pos, pal, q, saturn) {
  const n = ((saturn ? 70 : 90) * q) | 0;
  const tilt = rand(-0.4, 0.4);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const sp = 11.5 * rand(0.96, 1.04);
    const x = Math.cos(a) * sp;
    const z = Math.sin(a) * sp;
    const y = Math.sin(a) * tilt * sp * 0.25;
    sparks.spawn(pos.x, pos.y, pos.z, x, y, z, pal.a, pal.b, rand(1.15, 1.5), 1.45, 0.8, 6.8, 4, 0.2);
  }
  if (saturn) burstPeony(pos, pal, (36 * q) | 0, 5.2, 1.0, 0.1);
}

function burstCrossette(pos, pal, q) {
  const n = (12 * q + 6) | 0;
  for (let i = 0; i < n; i++) {
    const d = sphereDir();
    const sp = rand(8, 11);
    const star = {
      x: pos.x, y: pos.y, z: pos.z,
      vx: d.x * sp, vy: d.y * sp, vz: d.z * sp,
    };
    sparks.spawn(star.x, star.y, star.z, star.vx, star.vy, star.vz, pal.a, pal.b, 0.55, 1.8, 0.5, 6, 4, 0.4);
    later(0.48, () => {
      const px = star.x + star.vx * 0.48;
      const py = star.y + star.vy * 0.48 - 0.7;
      const pz = star.z + star.vz * 0.48;
      occupyLight(new THREE.Vector3(px, py, pz), new THREE.Color(pal.a[0], pal.a[1], pal.a[2]), 2.6, 0.18);
      addFlash(0.03);
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2 + rand(0, 0.4);
        sparks.spawn(
          px, py, pz,
          Math.cos(ang) * 6.5, rand(-1, 2), Math.sin(ang) * 6.5,
          pal.a, pal.b, rand(0.7, 1.05), 1.35, 0.9, 7, 4, 0.25
        );
      }
      playBoom(new THREE.Vector3(px, py, pz), 0.35);
    });
  }
}

function burstDragon(pos, pal, q) {
  burstPeony(pos, pal, (50 * q) | 0, 8, 0.9, 0.1, 2);
  const eggs = (10 * q + 6) | 0;
  for (let i = 0; i < eggs; i++) {
    const d = sphereDir();
    const delay = rand(0.25, 1.1);
    later(delay, () => {
      const p = pos.clone().addScaledVector(d, 6.5 * delay);
      p.y -= 2.2 * delay * delay;
      for (let k = 0; k < 10; k++) {
        const e = sphereDir();
        sparks.spawn(p.x, p.y, p.z, e.x * 4, e.y * 4, e.z * 4, [1, 0.95, 0.8], pal.b, rand(0.2, 0.45), 1.1, 1.4, 6, 2, 0);
      }
      playCrackle(p);
    });
  }
}

function burstMulti(pos, pal, q) {
  burstPeony(pos, pal, (40 * q) | 0, 6.5, 0.7, 0.1);
  later(0.28, () => burst(pos.clone().add(new THREE.Vector3(rand(-1, 1), rand(0.4, 1.4), rand(-1, 1))), pick(['peony', 'ring', 'chrysanthemum']), pick(PALETTES), 0.85));
  later(0.5, () => burst(pos.clone().add(new THREE.Vector3(rand(-2, 2), rand(-0.4, 1.2), rand(-1, 1))), pick(['willow', 'strobe', 'palm']), pick(PALETTES), 0.8));
}

function burstHeart(pos, pal, q) {
  const n = (110 * q) | 0;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    const sp = 0.42;
    sparks.spawn(
      pos.x, pos.y, pos.z,
      x * sp * 0.12, y * sp * 0.12 + 1.2, rand(-0.6, 0.6),
      [1, 0.35, 0.48], [0.85, 0.08, 0.22], rand(1.3, 1.8), 1.55, 0.75, 5.8, 4, 0.2
    );
  }
}

function updateRockets(dt, time) {
  for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i];
    r.age += dt;
    r.wobble += dt * 9;
    const to = r.dest.clone().sub(r.pos);
    r.vel.x += to.x * 0.55 * dt + Math.sin(r.wobble) * 1.8 * dt;
    r.vel.z += to.z * 0.55 * dt + Math.cos(r.wobble * 0.9) * 1.4 * dt;
    r.vel.y -= 9.5 * dt;
    if (r.pos.y > r.dest.y - 4) r.vel.y *= Math.exp(-1.8 * dt);
    r.vel.multiplyScalar(Math.exp(-0.18 * dt));
    r.pos.addScaledVector(r.vel, dt);

    sparks.spawn(
      r.pos.x, r.pos.y, r.pos.z,
      rand(-0.4, 0.4), rand(-1.2, 0.2), rand(-0.4, 0.4),
      [1, 0.9, 0.55], [1, 0.35, 0.05],
      rand(0.25, 0.55), rand(1.3, 2.0), 1.2, 3, 4, 0
    );
    if (Math.random() < 0.45) {
      sparks.spawn(
        r.pos.x, r.pos.y, r.pos.z,
        rand(-1.5, 1.5), rand(-2, 0.4), rand(-1.5, 1.5),
        [1, 0.7, 0.25], [0.8, 0.15, 0.02],
        rand(0.12, 0.28), 0.8, 2, 4, 2, 0
      );
    }
    sparks.spawn(r.pos.x, r.pos.y, r.pos.z, 0, 0, 0, [1, 0.95, 0.75], [1, 0.6, 0.2], 0.06, 3.4, 0, 0, 0, 0);

    const apex = r.vel.y < 1.6 || r.pos.y >= r.dest.y || r.age > 2.6;
    if (apex) {
      burst(r.pos.clone(), r.shell, r.hue, 1);
      rockets.splice(i, 1);
    }
  }
}

function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

function envGain(duration, peak) {
  const g = audioCtx.createGain();
  const now = audioCtx.currentTime;
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(peak, now + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  g.connect(audioCtx.destination);
  return g;
}

function noiseBuffer(seconds) {
  const n = Math.floor(audioCtx.sampleRate * seconds);
  const buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function playLaunch(pos) {
  if (!soundOn) return;
  ensureAudio();
  const dist = camera.position.distanceTo(pos);
  const delay = dist / 90;
  const t = audioCtx.currentTime + delay;
  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer(0.35);
  const f = audioCtx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 900;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.08 / (1 + dist * 0.03), t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
  src.connect(f); f.connect(g); g.connect(audioCtx.destination);
  src.start(t); src.stop(t + 0.35);
}

function playBoom(pos, scale) {
  if (!soundOn) return;
  ensureAudio();
  const dist = camera.position.distanceTo(pos);
  const delay = dist / 70;
  const t0 = audioCtx.currentTime + delay;
  const peak = clamp(0.22 * scale / (1 + dist * 0.025), 0.03, 0.28);

  const osc = audioCtx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(78, t0);
  osc.frequency.exponentialRampToValueAtTime(32, t0 + 0.45);
  const og = audioCtx.createGain();
  og.gain.setValueAtTime(0.0001, t0);
  og.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
  og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
  osc.connect(og); og.connect(audioCtx.destination);
  osc.start(t0); osc.stop(t0 + 0.58);

  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer(0.5);
  const f = audioCtx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 420;
  const ng = audioCtx.createGain();
  ng.gain.setValueAtTime(0.0001, t0);
  ng.gain.exponentialRampToValueAtTime(peak * 0.9, t0 + 0.015);
  ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.48);
  src.connect(f); f.connect(ng); ng.connect(audioCtx.destination);
  src.start(t0); src.stop(t0 + 0.5);
}

function playCrackle(pos) {
  if (!soundOn) return;
  ensureAudio();
  const dist = camera.position.distanceTo(pos);
  const t0 = audioCtx.currentTime + dist / 70;
  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer(0.08);
  const f = audioCtx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 1800;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.05, t0 + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
  src.connect(f); f.connect(g); g.connect(audioCtx.destination);
  src.start(t0); src.stop(t0 + 0.08);
}

function msUntilLocalMidnight() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next - now;
}

function formatRemain(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function triggerFinale() {
  if (finaleDone) return;
  finaleDone = true;
  greetingEl.classList.add('show');
  const salvo = isMobile ? 10 : 16;
  for (let i = 0; i < salvo; i++) {
    spawnRocket(
      new THREE.Vector3(rand(-16, 16), rand(16, 28), rand(-8, 2)),
      pick(SHELLS.filter((s) => s !== 'mine' && s !== 'fountain')),
      i * 0.08
    );
  }
  later(0.4, () => burstMine(mortars[2], pick(PALETTES)));
  later(0.55, () => startFountain(mortars[6], pick(PALETTES)));
  later(1.1, () => {
    for (let i = 0; i < 6; i++) spawnRocket(null, pick(['willow', 'kamuro', 'chrysanthemum', 'heart', 'saturn']), i * 0.12);
  });
}

function updateCountdown() {
  const now = new Date();
  const pastMidnight = now.getHours() === 0 && now.getMinutes() < 20;
  if (pastMidnight || yearCelebrated) {
    countdownEl.innerHTML = `<small>local time ${now.toLocaleTimeString()}</small>`;
    bigcountEl.classList.remove('show');
    greetingEl.classList.add('show');
    if (!yearCelebrated) {
      yearCelebrated = true;
      triggerFinale();
    }
    return;
  }
  const ms = msUntilLocalMidnight();
  const sec = Math.ceil(ms / 1000);
  countdownEl.innerHTML = `${formatRemain(ms)}<small>until midnight, local time</small>`;
  if (sec <= 10 && sec > 0) {
    bigcountEl.textContent = String(sec);
    bigcountEl.classList.add('show');
  } else {
    bigcountEl.classList.remove('show');
  }
  if (ms <= 0) {
    yearCelebrated = true;
    triggerFinale();
  }
}

function resize() {
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  bloom.setSize(w, h);
  sparks.mat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
  reflectMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
  smoke.mat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
  stars.material.uniforms.uPR.value = renderer.getPixelRatio();
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 150));
resize();

function pointerToTarget(ev) {
  const x = ev.clientX ?? ev.touches?.[0]?.clientX;
  const y = ev.clientY ?? ev.touches?.[0]?.clientY;
  pointer.x = (x / innerWidth) * 2 - 1;
  pointer.y = -(y / innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.ray.intersectPlane(aimPlane, aimHit)) {
    aimHit.x = clamp(aimHit.x, -20, 20);
    aimHit.y = clamp(aimHit.y, 12, 30);
    aimHit.z = clamp(aimHit.z, -10, 4);
    return aimHit.clone();
  }
  return new THREE.Vector3(rand(-10, 10), 20, -2);
}

function onPointer(ev) {
  if (ev.target.closest && ev.target.closest('button')) return;
  if (!soundOn && muteBtn.getAttribute('aria-pressed') === 'pending') {
    /* first gesture unlocks audio context later if they enable sound */
  }
  ensureAudio();
  const target = pointerToTarget(ev);
  spawnRocket(target, pick(SHELLS));
}
canvas.addEventListener('pointerdown', onPointer);

muteBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  soundOn = !soundOn;
  muteBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
  muteBtn.textContent = soundOn ? 'Sound on' : 'Sound off';
  if (soundOn) ensureAudio();
});
autoBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  autoShow = !autoShow;
  autoBtn.setAttribute('aria-pressed', autoShow ? 'true' : 'false');
});

function tick() {
  const dt = Math.min(clock.getDelta(), 0.033);
  const time = clock.elapsedTime;
  wind.x = 0.28 + Math.sin(time * 0.13) * 0.35;
  wind.z = Math.cos(time * 0.09) * 0.18;

  for (let i = events.length - 1; i >= 0; i--) {
    events[i].t -= dt;
    if (events[i].t <= 0) {
      const fn = events[i].fn;
      events.splice(i, 1);
      fn();
    }
  }

  if (autoShow && time - lastAuto > (finaleDone ? 0.55 : 0.85) + Math.random() * 0.45) {
    lastAuto = time;
    const salvo = Math.random() < 0.18 ? 3 : 1;
    for (let i = 0; i < salvo; i++) spawnRocket(null, pick(SHELLS), i * 0.1);
    if (Math.random() < 0.08) startFountain(pick(mortars), pick(PALETTES));
  }

  updateRockets(dt, time);
  sparks.update(dt, wind, time, sparks);
  smoke.update(dt, wind, time, null);

  flash = Math.min(FLASH_CAP, flash * Math.exp(-dt * 4.2));
  skyUniforms.uFlash.value = flash;
  skyUniforms.uFlashColor.value.copy(flashColor);
  skyUniforms.uTime.value = time;
  waterUniforms.uTime.value = time;
  waterUniforms.uFlash.value = flash;
  waterUniforms.uFlashColor.value.copy(flashColor);
  stars.material.uniforms.uTime.value = time;

  for (const s of lights) {
    if (s.life > 0) {
      s.life -= dt;
      s.light.intensity *= Math.exp(-dt * 5);
      if (s.life <= 0) s.light.intensity = 0;
    }
  }

  camera.position.x = Math.sin(time * 0.07) * 0.6;
  camera.lookAt(0, 10.5, 0);

  composer.render();
  requestAnimationFrame(tick);
}

updateCountdown();
setInterval(updateCountdown, 200);
spawnRocket(new THREE.Vector3(-6, 20, -2), 'chrysanthemum', 0.3);
spawnRocket(new THREE.Vector3(7, 22, -3), 'willow', 0.8);
spawnRocket(new THREE.Vector3(0, 24, -1), 'saturn', 1.4);

bootEl.classList.add('gone');
setTimeout(() => bootEl.remove(), 700);
tick();
