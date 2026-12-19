import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Uniforms } from './types';

/* ------------------------------------------------------------------ */
/* utils                                                                */
/* ------------------------------------------------------------------ */
export function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** radius of the main airway as a function of height and distance from its mouth */
export const airwayR = (y: number, s: number) => {
  let r = 2.05 + 1.15 * smooth(0, 12, y);
  r += 2.4 * Math.exp(-s / 2.5);
  r += 2.2 * smooth(-9, -16, y);
  return r;
};
export const airwayOpen = (y: number) => 0.93 * smooth(10, -8, y);

/**
 * Even arc-length resampling with interpolation. Picking the nearest dense
 * sample (the cheap version) leaves staircase kinks wherever the path bends;
 * interpolating between samples keeps tubes genuinely continuous.
 */
export function resample(points: THREE.Vector3[], step: number) {
  if (points.length < 2) return points.map((p) => p.clone());
  const out = [points[0].clone()];
  let walked = 0;
  let target = step;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = a.distanceTo(b);
    if (segLen < 1e-9) continue;
    while (walked + segLen >= target) {
      const t = (target - walked) / segLen;
      out.push(a.clone().lerp(b, t));
      target += step;
    }
    walked += segLen;
  }
  const last = points[points.length - 1];
  if (out[out.length - 1].distanceTo(last) > 1e-4) out.push(last.clone());
  return out;
}

/* ------------------------------------------------------------------ */
/* ribbed tube with real geometry ribs                                  */
/* ------------------------------------------------------------------ */
export function buildRibbedTube(
  pts: THREE.Vector3[],
  radii: number[],
  opens: number[],
  spacing: number,
  radial = 36,
  ribAmp = 0.1,
) {
  const n = pts.length;
  const vc = n * (radial + 1);
  const pos = new Float32Array(vc * 3);
  const nor = new Float32Array(vc * 3);
  const uv = new Float32Array(vc * 2);
  const aOpen = new Float32Array(vc);
  const aRib = new Float32Array(vc).fill(spacing);
  const s: number[] = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const rib = (x: number) => Math.pow(0.5 + 0.5 * Math.cos((Math.PI * 2 * x) / spacing), 3);
  const R = radii.map((r, i) => r * (1 + ribAmp * rib(s[i])));
  const Nv = new THREE.Vector3();
  const Bv = new THREE.Vector3();
  const T = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    T.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    if (i === 0) {
      Nv.set(0, 0, 1);
      if (Math.abs(T.z) > 0.9) Nv.set(1, 0, 0);
    }
    Nv.addScaledVector(T, -Nv.dot(T)).normalize();
    Bv.crossVectors(T, Nv).normalize();
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    const drds = (R[i1] - R[i0]) / Math.max(1e-4, s[i1] - s[i0]);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      dir.copy(Nv).multiplyScalar(c).addScaledVector(Bv, sn);
      const k = (i * (radial + 1) + j) * 3;
      pos[k] = pts[i].x + dir.x * R[i];
      pos[k + 1] = pts[i].y + dir.y * R[i];
      pos[k + 2] = pts[i].z + dir.z * R[i];
      dir.addScaledVector(T, -drds).normalize();
      nor[k] = dir.x;
      nor[k + 1] = dir.y;
      nor[k + 2] = dir.z;
      const vi = i * (radial + 1) + j;
      uv[vi * 2] = j / radial;
      uv[vi * 2 + 1] = s[i];
      aOpen[vi] = opens[i];
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aOpen', new THREE.BufferAttribute(aOpen, 1));
  g.setAttribute('aRib', new THREE.BufferAttribute(aRib, 1));
  g.setIndex(idx);
  return g;
}

/** recursive bronchial branching */
export function branchTree(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  radius: number,
  depth: number,
  rnd: () => number,
  out: THREE.BufferGeometry[],
) {
  if (depth <= 0 || radius < 0.16) return;
  const len = (4 + rnd() * 5) * (0.55 + radius * 0.7);
  const p = [origin.clone()];
  const d = dir.clone().normalize();
  const cur = origin.clone();
  // Five gentle control steps: enough curvature to feel organic, never a kink.
  for (let i = 0; i < 5; i++) {
    d.x += (rnd() - 0.5) * 0.22;
    d.y += (rnd() - 0.5) * 0.22;
    d.z += (rnd() - 0.5) * 0.14;
    d.normalize();
    cur.addScaledVector(d, len / 5);
    p.push(cur.clone());
  }
  const curve = new THREE.CatmullRomCurve3(p, false, 'catmullrom', 0.5);
  const samples = curve.getSpacedPoints(Math.ceil(len / 0.18));
  if (samples.length < 4) return;
  const radii = samples.map((_, i) => {
    const u = i / Math.max(1, samples.length - 1);
    return radius * (1 - 0.35 * u * u * (3 - 2 * u));
  });
  out.push(buildRibbedTube(samples, radii, samples.map(() => 0), 0.9, 20, 0.1));
  const kids = 2;
  for (let k = 0; k < kids; k++) {
    const at = k === 0 ? Math.floor(samples.length * (0.45 + rnd() * 0.15)) : samples.length - 1;
    const base = samples[at];
    const tan = samples[Math.min(samples.length - 1, at + 1)].clone().sub(samples[Math.max(0, at - 1)]).normalize();
    const ang = (k === 0 ? 1 : -1) * (0.45 + rnd() * 0.7);
    const nd = tan.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), ang).applyAxisAngle(new THREE.Vector3(0, 1, 0), (rnd() - 0.5) * 0.9);
    branchTree(base, nd, radius * 0.68, depth - 1, rnd, out);
  }
}

/* ------------------------------------------------------------------ */
/* lung silhouettes                                                     */
/* ------------------------------------------------------------------ */
const px = (x: number, y: number) => new THREE.Vector2((x - 390) / 13, (400 - y) / 13);
const RIGHT_PX: [number, number][] = [
  [438, 118], [458, 100], [490, 98], [530, 128], [580, 180], [630, 240], [668, 320], [690, 420],
  [694, 520], [684, 590], [640, 612], [580, 600], [500, 590], [444, 585], [432, 500], [428, 420],
  [430, 330], [418, 260], [420, 200],
];

export class Lobe {
  poly: THREE.Vector2[];
  min = new THREE.Vector2(1e9, 1e9);
  max = new THREE.Vector2(-1e9, -1e9);
  side: 1 | -1;
  constructor(side: 1 | -1) {
    this.side = side;
    const k = side === 1 ? 1 : 0.92;
    const ctrl = RIGHT_PX.map(([x, y]) => {
      const p = px(x, y);
      return new THREE.Vector3(p.x * side * k, p.y, 0);
    });
    const c = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal');
    this.poly = c.getPoints(240).map((p) => new THREE.Vector2(p.x, p.y));
    this.poly.forEach((p) => {
      this.min.min(p);
      this.max.max(p);
    });
  }
  inside(x: number, y: number) {
    let inside = false;
    const P = this.poly;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i];
      const b = P[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  edge(x: number, y: number) {
    let m = 1e9;
    const P = this.poly;
    for (let i = 0; i < P.length; i++) {
      const a = P[i];
      const b = P[(i + 1) % P.length];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const t = clamp(((x - a.x) * abx + (y - a.y) * aby) / (abx * abx + aby * aby + 1e-9));
      const dx = a.x + abx * t - x;
      const dy = a.y + aby * t - y;
      m = Math.min(m, dx * dx + dy * dy);
    }
    return Math.sqrt(m);
  }
  sample(rnd: () => number) {
    for (let k = 0; k < 400; k++) {
      const x = this.min.x + rnd() * (this.max.x - this.min.x);
      const y = this.min.y + rnd() * (this.max.y - this.min.y);
      if (!this.inside(x, y)) continue;
      const e = this.edge(x, y);
      const th = 2.2 + 9 * smooth(0, 7, e);
      return { x, y, z: (rnd() * 2 - 1) * th, e };
    }
    return { x: this.side * 12, y: 0, z: 0, e: 5 };
  }
}

/* ------------------------------------------------------------------ */
/* textures                                                             */
/* ------------------------------------------------------------------ */
export function makeGrunge() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(11);
  g.fillStyle = '#9a9a9a';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const v = Math.floor(70 + rnd() * 185);
    g.fillStyle = `rgba(${v},${v},${v},${0.05 + rnd() * 0.18})`;
    g.beginPath();
    g.arc(rnd() * S, rnd() * S, 1 + rnd() * rnd() * 34, 0, 7);
    g.fill();
  }
  for (let i = 0; i < 260; i++) {
    const v = rnd() > 0.5 ? 255 : 30;
    g.strokeStyle = `rgba(${v},${v},${v},${0.04 + rnd() * 0.16})`;
    g.lineWidth = 0.5 + rnd() * 1.4;
    const x = rnd() * S;
    const y = rnd() * S;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 120, y + (rnd() - 0.5) * 12);
    g.stroke();
  }
  for (let i = 0; i < 90; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const gr = g.createLinearGradient(0, y, 0, y + 20 + rnd() * 160);
    gr.addColorStop(0, 'rgba(10,10,10,0.35)');
    gr.addColorStop(1, 'rgba(10,10,10,0)');
    g.fillStyle = gr;
    g.fillRect(x, y, 1 + rnd() * 3, 200);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function makeSplat(r: number, gr: number, b: number, seed: number) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(seed);
  const col = (a: number) => `rgba(${r},${gr},${b},${a})`;
  const rg = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.32);
  rg.addColorStop(0, col(0.9));
  rg.addColorStop(0.35, col(0.35));
  rg.addColorStop(1, col(0));
  g.fillStyle = rg;
  g.fillRect(0, 0, S, S);
  g.lineCap = 'round';
  for (let i = 0; i < 150; i++) {
    const a = rnd() * Math.PI * 2;
    const r0 = 20 + rnd() * 60;
    const r1 = r0 + 30 + Math.pow(rnd(), 2) * 170;
    g.strokeStyle = col(0.2 + rnd() * 0.75);
    g.lineWidth = 0.6 + rnd() * rnd() * 7;
    g.beginPath();
    g.moveTo(S / 2 + Math.cos(a) * r0, S / 2 + Math.sin(a) * r0);
    g.lineTo(S / 2 + Math.cos(a) * r1, S / 2 + Math.sin(a) * r1);
    g.stroke();
  }
  for (let i = 0; i < 260; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 40 + Math.pow(rnd(), 1.6) * 210;
    g.fillStyle = col(0.2 + rnd() * 0.8);
    g.beginPath();
    g.arc(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, 0.6 + rnd() * rnd() * 4, 0, 7);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeEnv(renderer: THREE.WebGLRenderer) {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x000000);
  const panel = (w: number, h: number, hex: number, k: number, p: [number, number, number]) => {
    const col = new THREE.Color(hex).multiplyScalar(k);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
    m.position.set(...p);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(10, 22, 0x63c2cf, 2.4, [-12, 3, 5]);
  panel(10, 22, 0xdd688f, 2.4, [12, -1, 4]);
  panel(18, 1.2, 0xffffff, 1.5, [0, 12, -2]);
  panel(6, 14, 0x63c2cf, 1.4, [6, 4, -12]);
  panel(6, 14, 0xdd688f, 1.4, [-8, -2, -12]);
  panel(20, 3, 0xdd688f, 0.9, [0, -12, 4]);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(s, 0.02).texture;
  pm.dispose();
  return tex;
}

/* ------------------------------------------------------------------ */
/* the machine                                                          */
/* ------------------------------------------------------------------ */
export interface Excl {
  pts: THREE.Vector3[];
  rad: number[];
}

const PALETTE: [number, number, number, number][] = [
  [0.09, 0.095, 0.11, 3],
  [0.16, 0.17, 0.185, 2],
  [0.24, 0.25, 0.27, 1.5],
  [0.05, 0.05, 0.06, 3],
  [0.3, 0.31, 0.33, 1],
  [0.13, 0.14, 0.16, 2],
];
function pickColor(rnd: () => number, out: THREE.Color) {
  const tot = PALETTE.reduce((a, p) => a + p[3], 0);
  let r = rnd() * tot;
  for (const p of PALETTE) {
    r -= p[3];
    if (r <= 0) {
      const k = 0.75 + rnd() * 0.6;
      return out.setRGB(p[0] * k, p[1] * k, p[2] * k);
    }
  }
  return out.setRGB(0.1, 0.1, 0.1);
}

function gearGeometry(teeth = 16) {
  const sh = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const pts: [number, number][] = [[0.8, 0], [1, 0.14], [1, 0.42], [0.8, 0.58]];
    pts.forEach(([r, f], k) => {
      const x = Math.cos(a + f * step) * r;
      const y = Math.sin(a + f * step) * r;
      if (i === 0 && k === 0) sh.moveTo(x, y);
      else sh.lineTo(x, y);
    });
  }
  sh.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.22, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  for (let i = 0; i < 5; i++) {
    const h = new THREE.Path();
    const a = (i / 5) * Math.PI * 2;
    h.absarc(Math.cos(a) * 0.54, Math.sin(a) * 0.54, 0.15, 0, Math.PI * 2, true);
    sh.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.3, bevelEnabled: true, bevelSize: 0.055, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 10 });
  g.translate(0, 0, -0.15);
  return g;
}

export function buildMachine(U: Uniforms, excl: Excl, env: THREE.Texture, cableMat: THREE.ShaderMaterial) {
  const group = new THREE.Group();
  const rnd = mulberry32(2024);
  const lobes = [new Lobe(1), new Lobe(-1)];
  const grunge = makeGrunge();

  const free = (p: THREE.Vector3, r: number) => {
    for (let i = 0; i < excl.pts.length; i++) if (p.distanceToSquared(excl.pts[i]) < (excl.rad[i] + r) ** 2) return false;
    return true;
  };

  const mat = (rough: number, metal: number) =>
    new THREE.MeshStandardMaterial({ color: 0xffffff, map: grunge, roughnessMap: grunge, roughness: rough, metalness: metal, envMap: env, envMapIntensity: 0.55 });

  /* ---- piston-like parts --------------------------------------------- */
  type Piston = { c: THREE.Vector3; d: THREE.Vector3; L: number; r: number };
  const pistons: Piston[] = [];
  const carina = new THREE.Vector3(0, 12, 0);
  const tmp = new THREE.Vector3();
  const fieldDir = (p: THREE.Vector3) => {
    const m = rnd();
    let a: number;
    if (m < 0.45) a = Math.atan2(p.y - carina.y, p.x - carina.x) + (rnd() - 0.5) * 0.7 + (rnd() > 0.5 ? 0 : Math.PI);
    else if (m < 0.75) a = (rnd() > 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.14;
    else a = rnd() * Math.PI;
    const tilt = (rnd() - 0.5) * 0.5;
    return new THREE.Vector3(Math.cos(a) * Math.cos(tilt), Math.sin(a) * Math.cos(tilt), Math.sin(tilt)).normalize();
  };

  for (let i = 0; i < 2100; i++) {
    const lobe = lobes[i % 2];
    const s = lobe.sample(rnd);
    const c = new THREE.Vector3(s.x, s.y, s.z);
    const big = rnd() < 0.12;
    const L = (big ? 3 : 1) + Math.pow(rnd(), 2) * (big ? 6 : 4.5);
    const r = 0.14 + Math.pow(rnd(), 2) * (big ? 0.95 : 0.55);
    if (!free(c, L * 0.85 + r + 0.2)) continue;
    pistons.push({ c, d: fieldDir(c), L, r });
  }
  // vertical conduit crown above the trachea — kept short and high so the long
  // barrels do not dangle into the entry frame as striped poles.
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + rnd() * 0.3;
    if (Math.abs(a - Math.PI / 2) < 0.65) continue; // keep the approach to the mouth clear
    const rad = 7.6 + rnd() * 3.2;
    pistons.push({ c: new THREE.Vector3(Math.cos(a) * rad, 42 + rnd() * 14, Math.sin(a) * rad), d: new THREE.Vector3(0, 1, 0), L: 8 + rnd() * 10, r: 0.42 + rnd() * 0.5 });
  }

  const qa = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const N = pistons.length;

  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1);
  const barrels = new THREE.InstancedMesh(cyl, mat(0.72, 0.65), N);
  const capsM = new THREE.InstancedMesh(cyl, mat(0.75, 0.6), N * 2);
  const rodG = new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 1);
  const rods = new THREE.InstancedMesh(rodG, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.85, envMap: env, envMapIntensity: 0.7, map: grunge }), N);
  const speed = new Float32Array(N);
  const phase = new Float32Array(N);
  const amp = new Float32Array(N);

  pistons.forEach((p, i) => {
    qa.setFromUnitVectors(up, p.d);
    dummy.quaternion.copy(qa);
    dummy.position.copy(p.c);
    dummy.scale.set(p.r * 2, p.L, p.r * 2);
    dummy.updateMatrix();
    barrels.setMatrixAt(i, dummy.matrix);
    pickColor(rnd, col);
    barrels.setColorAt(i, col);
    const Lr = p.L * 0.9;
    dummy.position.copy(p.c).addScaledVector(p.d, p.L * 0.5 + Lr * 0.5 - p.L * 0.4);
    dummy.scale.set(p.r * 0.76, Lr, p.r * 0.76);
    dummy.updateMatrix();
    rods.setMatrixAt(i, dummy.matrix);
    rods.setColorAt(i, col.setRGB(0.8, 0.8, 0.85));
    for (let k = 0; k < 2; k++) {
      dummy.position.copy(p.c).addScaledVector(p.d, (k ? 0.5 : -0.5) * p.L * 0.96);
      dummy.scale.set(p.r * 2.6, 0.12 + p.r * 0.28, p.r * 2.6);
      dummy.updateMatrix();
      capsM.setMatrixAt(i * 2 + k, dummy.matrix);
      pickColor(rnd, col).multiplyScalar(0.8);
      capsM.setColorAt(i * 2 + k, col);
    }
    speed[i] = 0.5 + rnd() * 1.6;
    phase[i] = rnd() * 6.28;
    amp[i] = (0.2 + rnd() * 0.22) * (p.L / Lr);
  });
  rodG.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speed, 1));
  rodG.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
  rodG.setAttribute('aAmp', new THREE.InstancedBufferAttribute(amp, 1));
  const rm = rods.material as THREE.MeshStandardMaterial;
  rm.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.uniforms.uBreath = U.uBreath;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSpeed; attribute float aPhase; attribute float aAmp; uniform float uTime; uniform float uBreath;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n float ph = sin(uTime*aSpeed+aPhase)*.5+.5; float bb = mix(ph, uBreath, .62); transformed.y += aAmp*(bb-.5)*2.;');
  };
  rm.customProgramCacheKey = () => 'rod';
  [barrels, rods, capsM].forEach((m) => {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.frustumCulled = false;
    group.add(m);
  });

  /* ---- gears ---------------------------------------------------------- */
  const gearG = gearGeometry(16);
  const GN = 460;
  const gears = new THREE.InstancedMesh(gearG, mat(0.7, 0.65), GN);
  const gs = new Float32Array(GN);
  const gp = new Float32Array(GN);
  const ga = new Float32Array(GN);
  let gi = 0;
  for (let t = 0; t < 4000 && gi < GN; t++) {
    const lobe = lobes[t % 2];
    const s = lobe.sample(rnd);
    const sz = 0.7 + Math.pow(rnd(), 2.2) * 3.4;
    tmp.set(s.x, s.y, s.z);
    if (!free(tmp, sz * 1.3)) continue;
    dummy.position.copy(tmp);
    dummy.rotation.set((rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5, 0);
    dummy.scale.setScalar(sz);
    dummy.updateMatrix();
    gears.setMatrixAt(gi, dummy.matrix);
    pickColor(rnd, col);
    gears.setColorAt(gi, col);
    gs[gi] = (rnd() > 0.5 ? 1 : -1) * (0.25 + rnd() * 0.9) / Math.sqrt(sz);
    gp[gi] = rnd() * 6.28;
    gi++;
  }
  gears.count = gi;
  gearG.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(gs, 1));
  gearG.setAttribute('aPhase', new THREE.InstancedBufferAttribute(gp, 1));
  gearG.setAttribute('aAmp', new THREE.InstancedBufferAttribute(ga, 1));
  const gm = gears.material as THREE.MeshStandardMaterial;
  gm.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSpeed; attribute float aPhase; attribute float aAmp; uniform float uTime; mat2 rot2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n float gAng = uTime*aSpeed + aPhase; objectNormal.xy = rot2(gAng)*objectNormal.xy;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.xy = rot2(gAng)*transformed.xy;');
  };
  gm.customProgramCacheKey = () => 'gear';
  gears.instanceMatrix.needsUpdate = true;
  if (gears.instanceColor) gears.instanceColor.needsUpdate = true;
  gears.frustumCulled = false;
  group.add(gears);

  /* ---- junction blocks + LEDs ----------------------------------------- */
  const BN = 520;
  const boxes = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 2, 0.09), mat(0.82, 0.55), BN);
  let bi = 0;
  const LN = 700;
  const leds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), LN);
  let li = 0;
  for (let t = 0; t < 5000 && bi < BN; t++) {
    const lobe = lobes[t % 2];
    const s = lobe.sample(rnd);
    tmp.set(s.x, s.y, s.z);
    const sx = 0.5 + rnd() * rnd() * 3.2;
    const sy = 0.4 + rnd() * rnd() * 2.2;
    const sz = 0.5 + rnd() * 1.8;
    if (!free(tmp, Math.max(sx, sy, sz) * 0.9)) continue;
    const d = fieldDir(tmp);
    dummy.position.copy(tmp);
    dummy.rotation.set(0, 0, Math.atan2(d.y, d.x));
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boxes.setMatrixAt(bi, dummy.matrix);
    pickColor(rnd, col);
    boxes.setColorAt(bi, col);
    bi++;
    if (rnd() < 0.45 && li < LN) {
      const cy = rnd() > 0.5;
      const lp = new THREE.Vector3((rnd() - 0.5) * sx * 0.8, (rnd() - 0.5) * sy * 0.8, sz * 0.5 + 0.02).applyMatrix4(dummy.matrix);
      dummy.position.copy(lp);
      dummy.scale.set(0.14 + rnd() * 0.16, 0.14 + rnd() * 0.16, 0.06);
      dummy.updateMatrix();
      leds.setMatrixAt(li, dummy.matrix);
      leds.setColorAt(li, cy ? col.setRGB(0.3, 1.15, 1.35) : col.setRGB(1.35, 0.5, 0.95));
      li++;
    }
  }
  boxes.count = bi;
  leds.count = li;
  [boxes, leds].forEach((m) => {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.frustumCulled = false;
    group.add(m);
  });

  /* ---- cables ---------------------------------------------------------- */
  const rubber: THREE.BufferGeometry[] = [];
  const signal: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 520 && rubber.length + signal.length < 330; i++) {
    const lobe = lobes[i % 2];
    const s = lobe.sample(rnd);
    const a = new THREE.Vector3(s.x, s.y, s.z);
    const d = fieldDir(a).multiplyScalar(4 + rnd() * 11);
    const b = a.clone().add(d);
    if (!lobe.inside(b.x, b.y)) continue;
    const m = a.clone().lerp(b, 0.5).add(new THREE.Vector3((rnd() - 0.5) * 6, (rnd() - 0.5) * 6, (rnd() - 0.5) * 5));
    if (!free(a, 0.8) || !free(m, 0.8) || !free(b, 0.8)) continue;
    const curve = new THREE.CatmullRomCurve3([a, m, b]);
    const isSig = rnd() < 0.42;
    const rad = isSig ? 0.06 + rnd() * 0.1 : 0.08 + rnd() * 0.2;
    const g = new THREE.TubeGeometry(curve, 32, rad, 10, false);
    if (isSig) {
      const len = curve.getLength();
      const n = g.attributes.position.count;
      const c = new Float32Array(n * 3);
      const L = new Float32Array(n).fill(len);
      const S = new Float32Array(n).fill(rnd());
      const cy = rnd() > 0.5;
      for (let k = 0; k < n; k++) {
        c[k * 3] = cy ? 0.35 : 0.95;
        c[k * 3 + 1] = cy ? 0.85 : 0.4;
        c[k * 3 + 2] = cy ? 0.9 : 0.65;
      }
      g.setAttribute('aColor', new THREE.BufferAttribute(c, 3));
      g.setAttribute('aLen', new THREE.BufferAttribute(L, 1));
      g.setAttribute('aSeed', new THREE.BufferAttribute(S, 1));
      signal.push(g);
    } else rubber.push(g);
  }
  if (rubber.length) {
    const m = new THREE.Mesh(mergeGeometries(rubber)!, new THREE.MeshStandardMaterial({ color: 0x060608, roughness: 0.8, metalness: 0.15, envMap: env, envMapIntensity: 0.45 }));
    m.frustumCulled = false;
    group.add(m);
  }
  if (signal.length) {
    const m = new THREE.Mesh(mergeGeometries(signal)!, cableMat);
    m.frustumCulled = false;
    group.add(m);
  }

  /* ---- black silhouettes behind the machine + glowing rims -------------- */
  lobes.forEach((lobe) => {
    const shape = new THREE.Shape(lobe.poly);
    const back = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    back.position.z = -9;
    group.add(back);
    const pts = lobe.poly.map((p) => new THREE.Vector3(p.x, p.y, -9.05));
    const rim = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: lobe.side === 1 ? new THREE.Color(1.5, 0.35, 1.05) : new THREE.Color(0.2, 1.25, 1.55), toneMapped: false }),
    );
    group.add(rim);
  });

  return { group, lobes };
}
