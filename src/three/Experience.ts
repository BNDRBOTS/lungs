import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  GradeShader, tubeVert, tubeFrag, cableVert, cableFrag, ringVert, ringFrag, terrainVert, terrainLineFrag,
  terrainFillFrag, pointsVert, pointsFrag, dripVert, dripFrag,
} from './shaders';
import { airwayOpen, airwayR, branchTree, buildMachine, buildRibbedTube, clamp, makeEnv, makeSplat, mulberry32, resample, smooth } from './parts';
import type { Bus, Uniforms } from './types';
import type { LungSound } from './audio';

const CAM_PTS: [number, number, number][] = [
  [0, 8, 76], [0, 8.6, 69], [-3.5, 12, 50], [0, 29, 32], [0, 44, 15], [0, 40.5, 4], [0, 33, 0], [0, 24, 0],
  [0, 16, 0], [0.8, 11.5, 0], [5, 7.5, 0.3], [10.5, 2.5, 0.8], [14.5, -3.5, 0.5], [17, -9.5, -0.5],
  [18.6, -15.5, 0], [19.5, -23, 3], [21, -31, 12], [28, -36, 32], [42, -34, 56], [50, -30, 70],
];
const LEFT_PTS: [number, number, number][] = [
  [-3.6, 8.6, 0], [-6, 5.8, 0.3], [-10, 0.8, 0.5], [-14, -5, 0], [-17, -10, -1], [-18, -15.5, 0],
];

export class Experience {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 900);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private U: Uniforms = { uTime: { value: 0 }, uBreath: { value: 0 }, uAudio: { value: 0 } };
  private curve: THREE.CatmullRomCurve3;
  private camU = { uCam: { value: new THREE.Vector3() }, uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) } };
  private lightC: THREE.PointLight;
  private lightM: THREE.PointLight;
  private statics: { l: THREE.PointLight; base: number }[] = [];
  private terrainVis = { value: 0.2 };
  private splats: THREE.SpriteMaterial[] = [];
  private backdropU!: { value: number };
  private floorU!: { value: number };
  private pointUniforms: Record<string, { value: number }>;
  private time = 0;
  private smoothed = 0;
  private fov = 38;
  private last = performance.now();
  // Scratch vectors reused every frame: the flight loop must not allocate.
  private _pos = new THREE.Vector3();
  private _tan = new THREE.Vector3();
  private _target = new THREE.Vector3();
  private _hero = new THREE.Vector3();
  private _final = new THREE.Vector3(0, -14, 0);
  private _hv = new THREE.Vector3();
  private _f = new THREE.Vector3();
  private _look = new THREE.Vector3(0, 8, 0);
  private finePointer = window.matchMedia('(pointer: fine)');
  private disposed = false;
  private motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  private reducedMotion = this.motionQuery.matches;
  private onMotionChange = (event: MediaQueryListEvent) => {
    this.reducedMotion = event.matches;
    if (event.matches) {
      this.bus.px = 0;
      this.bus.py = 0;
      this.bus.tx = 0;
      this.bus.ty = 0;
    }
  };
  private onVisibility = () => this.renderer.setAnimationLoop(document.hidden ? null : this.frame);

  constructor(canvas: HTMLCanvasElement, private bus: Bus, private sound: LungSound) {
    const lowBudget = this.reducedMotion || (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4);
    const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer = renderer;
    // A previous owner of this canvas may have released its context (dispose);
    // restore it so a remount on the same canvas can render again.
    const loseCtx = renderer.extensions.get('WEBGL_lose_context') as { restoreContext: () => void } | null;
    if (loseCtx && renderer.getContext().isContextLost()) loseCtx.restoreContext();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, lowBudget ? 1.1 : coarsePointer ? 1.5 : 1.6));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.setClearColor(0x000000, 1);
    this.scene.fog = new THREE.FogExp2(0x000000, 0.0062);

    const U = this.U;
    const rnd = mulberry32(77);

    /* ---------------- camera flight path ---------------- */
    this.curve = new THREE.CatmullRomCurve3(CAM_PTS.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    const N = CAM_PTS.length - 1;
    const dense = this.curve.getPoints(2400);
    const iStart = dense.findIndex((p, i) => i / 2400 >= 4 / N && p.y <= 41.5);
    const iEnd = dense.findIndex((p, i) => i > iStart && p.y <= -17.5);
    const iFar = Math.floor((16 / N) * 2400);
    const tubeRaw = dense.slice(iStart, iEnd + 1);
    const tubePts = resample(tubeRaw, 0.16);
    tubePts.push(tubeRaw[tubeRaw.length - 1].clone());

    const arc = (pts: THREE.Vector3[]) => {
      const s = [0];
      for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + pts[i].distanceTo(pts[i - 1]));
      return s;
    };
    const sMain = arc(tubePts);
    const radMain = tubePts.map((p, i) => airwayR(p.y, sMain[i]));
    const openMain = tubePts.map((p) => airwayOpen(p.y));

    const leftCurve = new THREE.CatmullRomCurve3(LEFT_PTS.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    const leftPts = resample(leftCurve.getPoints(500), 0.16);
    const radLeft = leftPts.map((p) => airwayR(p.y, 99));
    const openLeft = leftPts.map((p) => airwayOpen(p.y));

    /* ---------------- materials ---------------- */
    const tubeMat = new THREE.ShaderMaterial({
      vertexShader: tubeVert,
      fragmentShader: tubeFrag,
      side: THREE.DoubleSide,
      uniforms: { ...this.camU, uTime: U.uTime, uAudio: U.uAudio, uBreath: U.uBreath },
    });
    const cableMat = new THREE.ShaderMaterial({
      vertexShader: cableVert,
      fragmentShader: cableFrag,
      uniforms: { uTime: U.uTime, uAudio: U.uAudio, uCam: this.camU.uCam },
    });

    /* ---------------- machine ---------------- */
    const excl = { pts: [] as THREE.Vector3[], rad: [] as number[] };
    resample(tubeRaw, 1.1).forEach((p) => {
      excl.pts.push(p);
      excl.rad.push(airwayR(p.y, 99) * 1.12 + 0.35);
    });
    for (let i = iEnd; i < iFar; i += 14) {
      excl.pts.push(dense[i]);
      excl.rad.push(3.2);
    }
    resample(leftPts, 1.1).forEach((p) => {
      excl.pts.push(p);
      excl.rad.push(airwayR(p.y, 99) * 1.12 + 0.35);
    });
    const env = makeEnv(renderer);
    const { group } = buildMachine(U, excl, env, cableMat);
    this.scene.add(group);

    /* ---------------- tunnels ---------------- */
    // Finer radial tessellation keeps the cylindrical airway round in close-up without changing its silhouette.
    const mainTube = buildRibbedTube(tubePts, radMain, openMain, 1.6, 64, 0.1);
    const leftTube = buildRibbedTube(leftPts, radLeft, openLeft, 1.6, 64, 0.1);
    const branches: THREE.BufferGeometry[] = [];
    const spawn = (pts: THREE.Vector3[], rad: number[], from: number) => {
      for (let i = 0; i < pts.length - 30; i += 24) {
        if (pts[i].y > from) continue;
        const tan = pts[i + 6].clone().sub(pts[Math.max(0, i - 6)]).normalize();
        const perp = new THREE.Vector3(-tan.y, tan.x, 0).normalize();
        for (const sg of [1, -1]) {
          // Start deep inside the airway wall so the branch tube intersects it with
          // solid overlap — no floating seam where it emerges — and sweep it back
          // along the flow so the junction reads as one continuous casting.
          const origin = pts[i].clone().addScaledVector(perp, sg * rad[i] * 0.45);
          const dir = perp.clone().multiplyScalar(sg * 0.62).addScaledVector(tan, 0.85);
          dir.z += (rnd() - 0.5) * 0.35;
          branchTree(origin, dir, 0.7 + rnd() * 0.5, 3, rnd, branches);
        }
      }
    };
    spawn(tubePts, radMain, 8.5);
    spawn(leftPts, radLeft, 100);
    const tubeMesh = new THREE.Mesh(mergeGeometries([mainTube, leftTube, ...branches])!, tubeMat);
    tubeMesh.frustumCulled = false;
    this.scene.add(tubeMesh);

    /* ---------------- lights ---------------- */
    this.lightC = new THREE.PointLight(0x63c2cf, 240, 0, 2);
    this.lightM = new THREE.PointLight(0xdd688f, 240, 0, 2);
    this.scene.add(this.lightC, this.lightM, new THREE.AmbientLight(0x10131a, 0.12));
    const addStatic = (hex: number, p: [number, number, number], i: number) => {
      const l = new THREE.PointLight(hex, i, 0, 2);
      l.position.set(...p);
      this.scene.add(l);
      this.statics.push({ l, base: i });
    };
    addStatic(0x63c2cf, [-22, 14, 14], 520);
    addStatic(0xdd688f, [24, 4, 14], 520);
    addStatic(0x63c2cf, [-12, -8, 7], 160);
    addStatic(0xdd688f, [9, 10, 8], 120);
    addStatic(0x9fc6d8, [0, 46, 10], 140);

    /* ---------------- paint splashes behind the silhouettes ---------------- */
    const splat = (c: [number, number, number], p: [number, number, number], size: number, seed: number, rot: number) => {
      const m = new THREE.SpriteMaterial({ map: makeSplat(c[0], c[1], c[2], seed), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.26, rotation: rot });
      const s = new THREE.Sprite(m);
      this.splats.push(m);
      s.position.set(p[0], p[1], -10.5);
      s.scale.setScalar(size);
      this.scene.add(s);
    };
    splat([105, 195, 205], [-20, 15, 0], 26, 3, 0.2);
    splat([95, 185, 200], [-25, -3, 0], 15, 8, 1.1);
    splat([220, 105, 150], [24, 11, 0], 24, 5, 2.4);
    splat([220, 105, 150], [22, -13, 0], 28, 9, 0.7);
    splat([105, 195, 205], [-9, 23, 0], 12, 14, 2);

    /* ---------------- radio rings ---------------- */
    const ringMat = (size: number, density: number, alpha: number) =>
      new THREE.ShaderMaterial({
        vertexShader: ringVert,
        fragmentShader: ringFrag,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uTime: U.uTime, uAudio: U.uAudio, uBreath: U.uBreath, uAlpha: { value: alpha }, uSize: { value: size }, uDensity: { value: density } },
      });
    const bdMat = ringMat(130, 0.19, 0.1);
    const flMat = ringMat(260, 0.12, 0.1);
    this.backdropU = bdMat.uniforms.uAlpha;
    this.floorU = flMat.uniforms.uAlpha;
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), bdMat);
    backdrop.position.set(0, 6, -14);
    this.scene.add(backdrop);
    const floorRings = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), flMat);
    floorRings.rotation.x = -Math.PI / 2;
    floorRings.position.set(0, -16.4, 0);
    this.scene.add(floorRings);

    /* ---------------- radio-wave landscape ---------------- */
    const NX = 260;
    const NZ = 120;
    const SX = 520;
    const SZ = 520;
    const lp = new Float32Array((NX + 1) * (NZ + 1) * 3);
    for (let r = 0; r <= NZ; r++)
      for (let i = 0; i <= NX; i++) {
        const k = (r * (NX + 1) + i) * 3;
        lp[k] = (i / NX - 0.5) * SX;
        lp[k + 1] = 0;
        lp[k + 2] = (r / NZ - 0.5) * SZ;
      }
    const li: number[] = [];
    for (let r = 0; r <= NZ; r++) for (let i = 0; i < NX; i++) li.push(r * (NX + 1) + i, r * (NX + 1) + i + 1);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    lg.setIndex(li);
    const tU = { uTime: U.uTime, uAudio: U.uAudio, uBreath: U.uBreath, uCam: this.camU.uCam, uVis: this.terrainVis };
    const lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({ vertexShader: terrainVert, fragmentShader: terrainLineFrag, uniforms: tU }));
    const fg = new THREE.PlaneGeometry(SX, SZ, NX, NZ);
    fg.rotateX(-Math.PI / 2);
    const fill = new THREE.Mesh(
      fg,
      new THREE.ShaderMaterial({ vertexShader: terrainVert, fragmentShader: terrainFillFrag, uniforms: tU, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 }),
    );
    [lines, fill].forEach((m) => {
      m.position.y = -62;
      m.frustumCulled = false;
      this.scene.add(m);
    });

    /* ---------------- particles ---------------- */
    const pn = 5200;
    const tn = 2400;
    const ppos = new Float32Array((pn + tn) * 3);
    const pcol = new Float32Array((pn + tn) * 3);
    const pseed = new Float32Array(pn + tn);
    const psize = new Float32Array(pn + tn);
    for (let i = 0; i < pn + tn; i++) {
      if (i < pn) {
        ppos[i * 3] = (rnd() - 0.5) * 150;
        ppos[i * 3 + 1] = -58 + rnd() * 110;
        ppos[i * 3 + 2] = -60 + rnd() * 160;
      } else {
        const t = 0.2 + rnd() * 0.55;
        const c = this.curve.getPointAt(t);
        const o = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize().multiplyScalar(Math.pow(rnd(), 0.6) * 4.5);
        ppos[i * 3] = c.x + o.x;
        ppos[i * 3 + 1] = c.y + o.y;
        ppos[i * 3 + 2] = c.z + o.z;
      }
      const m = rnd();
      const c = m < 0.7 ? [0.35, 0.36, 0.4] : m < 0.85 ? [0.25, 1.15, 1.3] : [1.35, 0.45, 1.05];
      pcol[i * 3] = c[0];
      pcol[i * 3 + 1] = c[1];
      pcol[i * 3 + 2] = c[2];
      pseed[i] = rnd();
      psize[i] = 0.6 + rnd() * rnd() * 3;
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
    pg.setAttribute('aColor', new THREE.BufferAttribute(pcol, 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(pseed, 1));
    pg.setAttribute('aSize', new THREE.BufferAttribute(psize, 1));
    this.pointUniforms = { uTime: U.uTime, uAudio: U.uAudio, uPx: { value: renderer.getPixelRatio() } };
    const pts = new THREE.Points(pg, new THREE.ShaderMaterial({ vertexShader: pointsVert, fragmentShader: pointsFrag, uniforms: this.pointUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    pts.frustumCulled = false;
    this.scene.add(pts);

    /* ---------------- dripping streaks ---------------- */
    const DN = 120;
    const dpos = new Float32Array(DN * 6);
    const dT = new Float32Array(DN * 2);
    const dLen = new Float32Array(DN * 2);
    const dSeed = new Float32Array(DN * 2);
    const dCol = new Float32Array(DN * 6);
    for (let i = 0; i < DN; i++) {
      const right = rnd() > 0.45;
      const x = right ? 7 + rnd() * 14 : -20 + rnd() * 13;
      const z = (rnd() - 0.5) * 12;
      const len = 5 + Math.pow(rnd(), 1.6) * 22;
      const sd = rnd();
      const c = right ? [1.3, 0.4, 1.0] : [0.25, 1.1, 1.35];
      for (let k = 0; k < 2; k++) {
        const j = i * 2 + k;
        dpos[j * 3] = x;
        dpos[j * 3 + 1] = -15.4;
        dpos[j * 3 + 2] = z;
        dT[j] = k;
        dLen[j] = len;
        dSeed[j] = sd;
        dCol[j * 3] = c[0];
        dCol[j * 3 + 1] = c[1];
        dCol[j * 3 + 2] = c[2];
      }
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
    dg.setAttribute('aT', new THREE.BufferAttribute(dT, 1));
    dg.setAttribute('aLen', new THREE.BufferAttribute(dLen, 1));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 1));
    dg.setAttribute('aColor', new THREE.BufferAttribute(dCol, 3));
    const drips = new THREE.LineSegments(dg, new THREE.ShaderMaterial({ vertexShader: dripVert, fragmentShader: dripFrag, uniforms: { uTime: U.uTime, uAudio: U.uAudio }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    drips.frustumCulled = false;
    this.scene.add(drips);

    /* ---------------- post ---------------- */
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: lowBudget ? 0 : coarsePointer ? 2 : 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.5, 0.8, 0.78);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);

    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', this.onPointer, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibility);
    this.motionQuery.addEventListener('change', this.onMotionChange);
    this.last = performance.now();
    renderer.setAnimationLoop(document.hidden ? null : this.frame);
  }

  private onPointer = (e: PointerEvent) => {
    // Parallax targets only: touch scrolling must never fight the camera, and the
    // smoothed values are eased in frame() so the pointer does not snap the view.
    if (this.reducedMotion || !this.finePointer.matches || e.pointerType === 'touch') return;
    this.bus.tx = clamp((e.clientX / window.innerWidth) * 2 - 1, -1, 1);
    this.bus.ty = clamp((e.clientY / window.innerHeight) * 2 - 1, -1, 1);
  };

  private resize = () => {
    // Size from the canvas itself (100dvh CSS) rather than the layout viewport, so
    // mobile browser chrome showing/hiding does not letterbox or soften the scene.
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || window.innerWidth));
    const h = Math.max(1, Math.round(rect.height || window.innerHeight));
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.pointUniforms.uPx.value = this.renderer.getPixelRatio();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private tgtA(t: number, out: THREE.Vector3) {
    // Keys are on the remapped arc timeline (u = t^1.6 in frame()), which
    // restores the original parametric pacing the windows below were tuned for.
    const k: [number, number][] = [[0, 8], [0.1, 9], [0.17, 24], [0.22, 38]];
    let y = k[k.length - 1][1];
    for (let i = 0; i < k.length - 1; i++)
      if (t <= k[i + 1][0]) {
        y = k[i][1] + ((k[i + 1][1] - k[i][1]) * (t - k[i][0])) / (k[i + 1][0] - k[i][0]);
        break;
      }
    return out.set(0, y, 0);
  }

  private frame = () => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    const time = this.time;
    const { U, bus, camera } = this;

    // smooth scroll
    const prev = this.smoothed;
    this.smoothed += (bus.target - this.smoothed) * (1 - Math.exp(-dt * 4.6));
    const t = clamp(this.smoothed, 0, 1) * 0.9999;
    // Pacing remap onto the arc-length curve: u = t^1.6 spends the early scroll
    // on the exterior approach and entry (where chapters I-II are staged), then
    // lets the fall through the base accelerate. Without it, arc-length travel
    // puts Chapter I deep inside a black bore. All flight windows below use u;
    // audio mapping keeps the raw scroll t.
    const u = Math.pow(t, 1.6);
    const speed = Math.abs(this.smoothed - prev) / Math.max(dt, 1e-3);
    const response = 1 - Math.exp(-dt * 6);
    bus.speed += (speed - bus.speed) * response;
    bus.progress = this.smoothed;

    // pointer parallax eases toward its target instead of snapping to the pointer
    const pl = 1 - Math.exp(-dt * 5);
    bus.px += (bus.tx - bus.px) * pl;
    bus.py += (bus.ty - bus.py) * pl;

    // breath + audio
    const b0 = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 0.9 - 1.2);
    const breath = b0 * b0 * (3 - 2 * b0);
    U.uTime.value = this.reducedMotion ? 0 : time;
    U.uBreath.value = breath;
    this.sound.setProgress(t);
    const lv = this.sound.on ? this.sound.level() : 0.1 + 0.2 * breath * breath + 0.12 * Math.max(0, Math.sin(time * 7.3) * Math.sin(time * 2.1));
    U.uAudio.value += (lv - U.uAudio.value) * (1 - Math.exp(-dt * 7.5));
    bus.level = U.uAudio.value;
    bus.breath = breath;
    for (let i = 0; i < 32; i++) {
      const synth = (0.5 + 0.5 * Math.sin(time * (1.2 + i * 0.37) + i * 1.7)) * (0.25 + 0.75 * Math.exp(-i * 0.06)) * (0.3 + U.uAudio.value * 1.6) * (0.6 + 0.4 * Math.sin(time * 9 + i * 3.1));
      bus.bins[i] = this.sound.on ? this.sound.bins[Math.min(63, i * 2)] / 255 : synth;
    }

    // camera flight (scratch vectors: no per-frame allocation in the hot loop).
    // Arc-length parameterization: constant travel speed along the curve instead
    // of parametric surges and stalls through the control points.
    const pos = this.curve.getPointAt(u, this._pos);
    const tan = this.curve.getTangentAt(u, this._tan);
    const target = this._target.copy(pos).addScaledVector(tan, 10);
    const hero = this.tgtA(u, this._hero);
    target.lerp(hero, 1 - smooth(0.2, 0.29, u));
    target.lerp(this._final, smooth(0.84, 0.98, u));
    const f = this._f.copy(target).sub(pos).normalize();
    const wv = smooth(0.55, 0.92, Math.abs(f.y));
    const spin = 0.5 * smooth(0.3, 0.5, u) + (Math.PI - 0.5) * smooth(0.66, 0.86, u);
    const hv = this._hv.set(-Math.sin(spin), 0, -Math.cos(spin));
    camera.up.set(0, 1 - wv, 0).addScaledVector(hv, wv).normalize();
    camera.position.copy(pos);
    if (!this.reducedMotion) {
      camera.position.y += Math.sin(time * 0.6) * 0.035 * (1 - smooth(0.2, 0.3, u));
    }
    // Damp the gaze itself: in tight bends the raw target whips around; an eased
    // look vector turns a corner the way a head would — continuously, never snapping.
    this._look.lerp(target, this.reducedMotion ? 1 : 1 - Math.exp(-dt * 3.2));
    camera.lookAt(this._look);
    camera.rotateY(this.reducedMotion ? 0 : -bus.px * 0.05);
    camera.rotateX(this.reducedMotion ? 0 : -bus.py * 0.035);
    camera.rotateZ(this.reducedMotion ? 0 : Math.sin(time * 0.31) * 0.007 + bus.px * 0.012 + 0.03 * Math.sin(this.smoothed * 14) * smooth(0.25, 0.5, u));

    const aspect = camera.aspect;
    const baseFov = aspect < 1 ? 38 + (1 - aspect) * 46 : 38;
    const wantFov = baseFov + (this.reducedMotion ? 0 : clamp(bus.speed * 26, 0, 10));
    this.fov += (wantFov - this.fov) * (1 - Math.exp(-dt * 4.8));
    camera.fov = this.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const e = camera.matrixWorld.elements;
    this.camU.uCam.value.copy(camera.position);
    this.camU.uRight.value.set(e[0], e[1], e[2]);
    this.camU.uUp.value.set(e[4], e[5], e[6]);
    this.lightC.position.copy(camera.position).addScaledVector(this.camU.uRight.value, -2.4).addScaledVector(this.camU.uUp.value, 0.6);
    this.lightM.position.copy(camera.position).addScaledVector(this.camU.uRight.value, 2.4).addScaledVector(this.camU.uUp.value, 0.6);
    const pulse = 1 + breath * 0.35 + U.uAudio.value * 0.8;
    this.lightC.intensity = 240 * pulse;
    this.lightM.intensity = 240 * pulse;
    this.statics.forEach((s, i) => (s.l.intensity = s.base * (0.8 + breath * 0.5 + U.uAudio.value * 0.6 + 0.06 * Math.sin(time * 3 + i))));
    const end = smooth(0.9, 1, u);
    this.backdropU.value = 0.1 * (1 - smooth(0.1, 0.22, u));
    this.floorU.value = 0.1 * Math.max(1 - smooth(0.12, 0.3, u), 0.2 * end);
    const sv = Math.max(1 - smooth(0.12, 0.24, u), 0.3 * end);
    this.splats.forEach((m) => (m.opacity = 0.26 * sv));
    this.terrainVis.value = 0.2 + 0.8 * smooth(0.55, 0.82, u);

    // post
    this.bloom.strength = 0.38 + U.uAudio.value * 0.3 + breath * 0.06;
    this.grade.uniforms.uTime.value = this.reducedMotion ? 0 : time;
    this.grade.uniforms.uAber.value = this.reducedMotion ? 0.004 : 0.004 + clamp(bus.speed * 0.1, 0, 0.008) + U.uAudio.value * 0.005;
    this.composer.render();
    if (!bus.ready) bus.ready = true;
  };

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointermove', this.onPointer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.motionQuery.removeEventListener('change', this.onMotionChange);
    this.renderer.dispose();
    // Release the GL context so remounts cannot exhaust the browser's context limit.
    this.renderer.forceContextLoss();
  }
}
