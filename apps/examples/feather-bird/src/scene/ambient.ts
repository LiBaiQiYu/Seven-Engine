import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type {
  ForwardRenderer,
  InstancedBillboardBatch,
  Material,
  RenderSubmissionItem,
  TextureHandle,
} from '@ure/renderer-core';
import { colorHex } from '../mathx';
import { dampAngle } from '../bird/util';
import { createBugAssets, type BugAssets } from './bug';

// What else is in the air, all of it sparse and quiet:
//   motes — specks of dust drifting on a slow breeze, catching the light as they turn
//   down  — now and then a ruffle shakes loose a wisp of down that floats away
//   fly   — once in a long while a small fly zips through, mostly out of focus
//   seeds — a passing parachute seed, carried across on the breeze (via the seed system)

const MOTES = 40;
const AMBIENT = 17;
const MAX_DOWN = 16;

export interface AmbientOptions {
  renderer: ForwardRenderer;
  /** where the middle of the picture is (the bird) */
  center: Vector3;
  /** let a parachute seed drift across: start point and breeze */
  passSeed?: (at: Vector3, wind: Vector3) => void;
}

export interface Ambient {
  /** a ruffle: dust off the plumage, and sometimes a wisp of down */
  shed(at: Vector3, out: Vector3, feather: boolean): void;
  flyBy(close?: boolean): void;
  flyNear(p: Vector3, r: number): Vector3 | null;
  update(dt: number): void;
  appendBillboards(out: InstancedBillboardBatch[], warmup?: boolean): void;
  appendSubmissions(out: RenderSubmissionItem[], warmup?: boolean): void;
  appendSketchSubmissions(out: RenderSubmissionItem[], inkMaterial: Material): void;
  dispose(): void;
}

function createSpeckTexture(renderer: ForwardRenderer): TextureHandle {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      let a = 0;
      if (r < 1) {
        const smooth = (e0: number, e1: number, x: number) => {
          const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
          return t * t * (3 - 2 * t);
        };
        const disc = 1 - smooth(0.82, 1.0, r);
        const rim = smooth(0.58, 0.94, r) * disc;
        a = disc * 0.72 + rim * 0.28;
      }
      const o = (y * size + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(a * 255);
    }
  }
  return renderer.uploadTexture({
    id: 'ambient.mote.tex',
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data,
  });
}

function createDownTexture(renderer: ForwardRenderer): TextureHandle {
  const w = 64;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  let data: Uint8Array;
  if (g) {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#fff';
    g.lineCap = 'round';
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const x0 = 32;
    g.globalAlpha = 0.9;
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(x0, 92);
    g.quadraticCurveTo(x0 + 2, 50, x0 - 1, 14);
    g.stroke();
    for (let i = 0; i < 70; i++) {
      const u = rnd();
      const y = 90 - u * 76;
      const x = x0 + (1 - u) * 1.5;
      const side = rnd() < 0.5 ? -1 : 1;
      const len = (10 + rnd() * 16) * (0.55 + 0.8 * Math.sin(Math.PI * (0.15 + u * 0.8)));
      const a = side * (0.5 + rnd() * 0.7);
      g.globalAlpha = 0.25 + rnd() * 0.45;
      g.lineWidth = 0.7 + rnd() * 0.7;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(
        x + Math.sin(a) * len * 0.5,
        y - Math.cos(a) * len * 0.3,
        x + Math.sin(a) * len,
        y - Math.cos(a) * len * (0.4 + rnd() * 0.5) + (rnd() - 0.5) * 6,
      );
      g.stroke();
    }
    const img = g.getImageData(0, 0, w, h);
    // Billboard textures are sampled raw (linear); paint the wisp white with the alpha mask.
    data = new Uint8Array(img.data.length);
    for (let i = 0; i < img.data.length; i += 4) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = img.data[i + 3] ?? 0;
    }
  } else {
    data = new Uint8Array(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data[i + 3] = 0;
  }
  return renderer.uploadTexture({
    id: 'ambient.down.tex',
    width: w,
    height: h,
    format: 'rgba8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data,
  });
}

interface Down {
  position: Vector3;
  vel: Vector3;
  away: Vector3;
  age: number;
  life: number;
  fall: number;
  phase: number;
  spin: number;
  angle: number;
}

export function createAmbient(o: AmbientOptions): Ambient {
  const { renderer, center } = o;
  const speckTex = createSpeckTexture(renderer);
  const downTex = createDownTexture(renderer);
  const moteColor = colorHex(0xfff7e6);
  const downColor = colorHex(0xc4bec8);

  // --- motes -------------------------------------------------------------------
  const motePos = new Float32Array(MOTES * 3);
  const moteVel: Vector3[] = [];
  const moteAge = new Float32Array(MOTES);
  const moteLife = new Float32Array(MOTES).fill(-1);
  const moteBase = new Float32Array(MOTES);
  const moteSeed = new Float32Array(MOTES);
  for (let i = 0; i < MOTES; i++) {
    moteSeed[i] = Math.random();
    moteVel.push(new Vector3());
  }
  const moteData = new Float32Array(MOTES * 12);
  let moteCount = 0;
  const moteBatch: InstancedBillboardBatch = {
    id: 'ambient.motes',
    instanceData: moteData,
    get instanceCount(): number {
      return moteCount;
    },
    texture: speckTex,
    blendMode: 'additive',
    bokeh: true,
    bokehMinPixels: 1.4,
  };

  const spawnMote = (i: number, at: Vector3 | null, v: Vector3 | null, lifeS: number): void => {
    if (at) {
      motePos[i * 3] = at.x;
      motePos[i * 3 + 1] = at.y;
      motePos[i * 3 + 2] = at.z;
    } else {
      motePos[i * 3] = center.x + (Math.random() - 0.5) * 3.6;
      motePos[i * 3 + 1] = center.y + (Math.random() - 0.45) * 2.0;
      motePos[i * 3 + 2] = center.z - 1.7 + Math.random() * 3.1;
    }
    const vel = moteVel[i];
    if (vel) vel.copy(v ?? { x: 0, y: 0, z: 0 });
    moteAge[i] = 0;
    moteLife[i] = lifeS;
    moteBase[i] =
      Math.random() < 0.85 ? 0.0025 + Math.random() * 0.003 : 0.006 + Math.random() * 0.005;
  };
  const freeMote = (): number => {
    for (let i = 0; i < MOTES; i++) if ((moteLife[i] ?? 0) < 0) return i;
    return -1;
  };

  // --- down --------------------------------------------------------------------
  const downs: Down[] = [];
  const downData = new Float32Array(MAX_DOWN * 12);
  let downCount = 0;
  const downBatch: InstancedBillboardBatch = {
    id: 'ambient.down',
    instanceData: downData,
    get instanceCount(): number {
      return downCount;
    },
    texture: downTex,
    blendMode: 'alpha',
    depthWrite: true,
    alphaCutoff: 0.12,
  };
  const downWarmData = new Float32Array(12);
  downWarmData[3] = 0;
  const downWarmBatch: InstancedBillboardBatch = {
    id: 'ambient.down.warm',
    instanceData: downWarmData,
    instanceCount: 1,
    texture: downTex,
    blendMode: 'alpha',
    depthWrite: true,
    alphaCutoff: 0.12,
  };

  // --- fly ---------------------------------------------------------------------
  const flyAssets: BugAssets = createBugAssets(renderer, {
    id: 'fly',
    bodyRadius: [0.008, 0.0075, 0.02],
    bodyColor: 0x15120f,
    wingLength: 0.032,
    wingWidth: 0.015,
    wingColor: 0xdfe6e0,
    wingAlpha: 0.22,
    wingY: 0.004,
  });
  const flyPos = new Vector3();
  const flyPrev = new Vector3();
  const flyQuat = new Quaternion();
  const flyWingQ = new Quaternion();
  const flyScale = new Vector3(1, 1, 1);
  const flyPoint = new Vector3();
  const flyPath: Vector3[] = [];
  let flyCurve: Vector3[] | null = null;
  let flyVisible = false;
  let flyT = 0;
  let flyDur = 2;
  let flyAt = 25 + Math.random() * 40;
  let flyYaw = 0;

  const samplePath = (pts: Vector3[], u: number, out: Vector3): Vector3 => {
    const n = pts.length;
    if (n === 0) return out.set(center.x, center.y, center.z);
    const f = Math.max(0, Math.min(1, u)) * (n - 1);
    const i = Math.min(Math.floor(f), n - 2);
    const t = f - i;
    const p0 = pts[Math.max(i - 1, 0)] ?? pts[0];
    const p1 = pts[i] ?? pts[0];
    const p2 = pts[i + 1] ?? p1;
    const p3 = pts[Math.min(i + 2, n - 1)] ?? p2;
    if (!p0 || !p1 || !p2 || !p3) return out.copy(center);
    const t2 = t * t;
    const t3 = t2 * t;
    out.set(
      0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
    );
    return out;
  };

  const flyBy = (close = false): void => {
    const side = Math.random() < 0.5 ? -1 : 1;
    const r = Math.random();
    const z = close
      ? 0.25 + Math.random() * 0.2
      : r < 0.4
        ? -0.7 + Math.random() * 0.5
        : r < 0.8
          ? -0.15 + Math.random() * 0.55
          : 0.8 + Math.random() * 0.6;
    const y0 = close ? center.y + 0.45 : center.y + (Math.random() - 0.4) * 1.0;
    flyPath.length = 0;
    const n = 6;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      flyPath.push(
        new Vector3(
          center.x + side * (-2.6 + 5.2 * u),
          y0 + (Math.random() - 0.5) * 0.35 + Math.sin(u * 5) * 0.08,
          z + (Math.random() - 0.5) * 0.4,
        ),
      );
    }
    flyCurve = flyPath;
    const p0 = flyPath[0];
    const p1 = flyPath[1];
    if (p0 && p1) {
      flyYaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      flyPos.copy(p0);
      flyPrev.copy(p0);
    }
    flyT = 0;
    flyDur = 2.2 + Math.random() * 1.4;
    flyVisible = true;
  };

  let seedAt = 15 + Math.random() * 25;
  const passSeed = (): void => {
    if (!o.passSeed) return;
    const side = Math.random() < 0.5 ? -1 : 1;
    const at = new Vector3(
      center.x - side * 2.3,
      center.y + 0.5 + Math.random() * 0.7,
      center.z - 1.3 + Math.random() * 2.4,
    );
    o.passSeed(
      at,
      new Vector3(side * (0.07 + Math.random() * 0.05), 0.012, (Math.random() - 0.5) * 0.02),
    );
  };

  // --- wind & update -----------------------------------------------------------
  const wind = new Vector3();
  const tmp = new Vector3();
  let time = 0;

  for (let i = 0; i < AMBIENT; i++) {
    spawnMote(i, null, null, 8 + Math.random() * 18);
    moteAge[i] = Math.random() * (moteLife[i] ?? 8);
  }

  const update = (dt: number): void => {
    time += dt;
    wind.set(
      Math.sin(time * 0.07) * 0.025 + Math.sin(time * 0.19 + 1) * 0.01,
      Math.sin(time * 0.11) * 0.006,
      Math.cos(time * 0.05) * 0.015,
    );

    // motes
    let live = 0;
    for (let i = 0; i < MOTES; i++) if ((moteLife[i] ?? 0) >= 0) live++;
    moteCount = 0;
    for (let i = 0; i < MOTES; i++) {
      const life = moteLife[i] ?? -1;
      if (life < 0) {
        if (live < AMBIENT && Math.random() < dt * 2) {
          spawnMote(i, null, null, 10 + Math.random() * 18);
          live++;
        } else continue;
      }
      moteAge[i] = (moteAge[i] ?? 0) + dt;
      const age = moteAge[i] ?? 0;
      const lf = moteLife[i] ?? 0;
      if (age > lf) {
        moteLife[i] = -1;
        continue;
      }
      const s = (moteSeed[i] ?? 0) * 50;
      const k = time * 0.4 + s;
      tmp
        .set(
          Math.sin(k * 1.3) * 0.012,
          Math.sin(k * 0.9 + 2) * 0.008 - 0.004,
          Math.cos(k * 1.1) * 0.01,
        )
        .add(wind);
      const vel = moteVel[i];
      if (vel) {
        vel.lerp(tmp, 1 - Math.exp(-dt * 0.8));
        motePos[i * 3] = (motePos[i * 3] ?? 0) + vel.x * dt;
        motePos[i * 3 + 1] = (motePos[i * 3 + 1] ?? 0) + vel.y * dt;
        motePos[i * 3 + 2] = (motePos[i * 3 + 2] ?? 0) + vel.z * dt;
      }
      const u = age / Math.max(lf, 1e-3);
      const size = (moteBase[i] ?? 0) * Math.min(1, u * 6, (1 - u) * 6);
      const seed = moteSeed[i] ?? 0;
      const kk = time * (0.6 + seed * 1.4) + seed * 40;
      const glint = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(kk) * Math.sin(kk * 2.3 + 1), 3);
      const off = moteCount * 12;
      moteData[off] = motePos[i * 3] ?? 0;
      moteData[off + 1] = motePos[i * 3 + 1] ?? 0;
      moteData[off + 2] = motePos[i * 3 + 2] ?? 0;
      moteData[off + 3] = size;
      moteData[off + 4] = moteColor.r * glint * 0.9;
      moteData[off + 5] = moteColor.g * glint * 0.9;
      moteData[off + 6] = moteColor.b * glint * 0.9;
      moteData[off + 7] = 1;
      moteData[off + 8] = seed * Math.PI * 2;
      moteData[off + 9] = 0;
      moteData[off + 10] = 1;
      moteData[off + 11] = 1;
      moteCount++;
    }

    // down
    downCount = 0;
    for (const d of downs) {
      d.age += dt;
      const k = time + d.phase;
      tmp
        .set(
          Math.sin(k * 1.4) * 0.05,
          -d.fall + Math.sin(k * 2.8) * 0.012,
          Math.cos(k * 1.1) * 0.03,
        )
        .add(wind)
        .addScaledVector(d.away, Math.exp(-d.age * 0.25));
      d.vel.lerp(tmp, 1 - Math.exp(-dt * 1.2));
      d.position.addScaledVector(d.vel, dt);
      d.angle += d.spin * dt;
      const scale = Math.max(0, Math.min(1, d.age * 3, (d.life - d.age) * 0.5));
      if (downCount < MAX_DOWN) {
        const off = downCount * 12;
        downData[off] = d.position.x;
        downData[off + 1] = d.position.y;
        downData[off + 2] = d.position.z;
        downData[off + 3] = 0.06 * scale;
        downData[off + 4] = downColor.r;
        downData[off + 5] = downColor.g;
        downData[off + 6] = downColor.b;
        downData[off + 7] = 1;
        downData[off + 8] = d.angle + Math.sin(k * 1.4) * 0.6;
        downData[off + 9] = 0;
        downData[off + 10] = 0.667;
        downData[off + 11] = 1;
        downCount++;
      }
    }
    for (let i = downs.length - 1; i >= 0; i--) {
      if ((downs[i]?.age ?? 0) > (downs[i]?.life ?? 0)) downs.splice(i, 1);
    }

    // fly
    if (dt > 0 && time > flyAt && !flyVisible) {
      flyBy();
      flyAt = time + 50 + Math.random() * 70;
    }
    if (flyVisible && flyCurve) {
      flyT += dt / flyDur;
      if (flyT >= 1) {
        flyVisible = false;
        flyCurve = null;
      } else {
        flyPrev.copy(flyPos);
        const u = Math.max(
          0,
          Math.min(1, flyT + (0.8 * Math.sin(Math.PI * 2 * flyT)) / (Math.PI * 2)),
        );
        samplePath(flyCurve, u, flyPoint);
        flyPos.copy(flyPoint);
        flyPos.x += Math.sin(time * 37) * 0.006;
        flyPos.y += Math.sin(time * 29 + 1) * 0.008;
        const vx = flyPos.x - flyPrev.x;
        const vz = flyPos.z - flyPrev.z;
        if (vx * vx + vz * vz > 1e-8) {
          flyYaw = dampAngle(flyYaw, Math.atan2(vx, vz), 6, dt);
        }
        const pitch = Math.max(
          -0.3,
          Math.min(0.3, (-(flyPos.y - flyPrev.y) / Math.max(dt, 1e-3)) * 0.4),
        );
        flyQuat.fromEuler(pitch, flyYaw, 0, 'YXZ');
      }
    }

    if (dt > 0 && time > seedAt) {
      passSeed();
      seedAt = time + 35 + Math.random() * 45;
    }
  };

  const flyWingB = new Quaternion();
  const flyBodyMatrix = new Matrix4();
  const flyWingA = new Matrix4();
  const flyWingBMatrix = new Matrix4();
  const flyLocal = new Matrix4();
  const flyLocalB = new Matrix4();
  const flyZero = new Vector3();
  const zAxis = new Vector3(0, 0, 1);
  const yAxis = new Vector3(0, 1, 0);

  return {
    shed(at: Vector3, out: Vector3, feather: boolean): void {
      const n = 2 + Math.floor(Math.random() * 2);
      for (let k = 0; k < n; k++) {
        const i = freeMote();
        if (i < 0) break;
        tmp.copy(out).scale(0.06 + Math.random() * 0.08);
        tmp.x += (Math.random() - 0.5) * 0.08;
        tmp.y += 0.02 + Math.random() * 0.06;
        tmp.z += (Math.random() - 0.5) * 0.08;
        spawnMote(
          i,
          new Vector3(
            at.x + (Math.random() - 0.5) * 0.08,
            at.y + (Math.random() - 0.5) * 0.12,
            at.z + (Math.random() - 0.5) * 0.08,
          ),
          tmp,
          4 + Math.random() * 5,
        );
        moteBase[i] = (moteBase[i] ?? 0.003) * 0.8;
      }
      if (!feather || downs.length >= MAX_DOWN) return;
      downs.push({
        position: at.clone(),
        vel: out
          .clone()
          .scale(0.3)
          .add(new Vector3(0, 0.1, 0)),
        away: out.clone().scale(0.06),
        age: 0,
        life: 16 + Math.random() * 10,
        fall: 0.045 + Math.random() * 0.03,
        phase: Math.random() * 100,
        spin: (Math.random() - 0.5) * 1.5,
        angle: Math.random() * 6.28,
      });
    },
    flyBy,
    flyNear(p: Vector3, r: number): Vector3 | null {
      return flyVisible && flyPos.distanceTo(p) < r ? flyPos : null;
    },
    update,
    appendBillboards(out: InstancedBillboardBatch[], warmup = false): void {
      if (moteCount > 0 || warmup) out.push(moteBatch);
      if (downCount > 0) out.push(downBatch);
      else if (warmup) out.push(downWarmBatch);
    },
    appendSubmissions(out: RenderSubmissionItem[], warmup = false): void {
      if (warmup && !flyVisible) {
        flyBodyMatrix.compose(flyZero, flyQuat, flyZero);
        out.push({
          mesh: flyAssets.bodyHandle,
          material: flyAssets.bodyMaterial,
          worldMatrix: flyBodyMatrix,
          castShadow: false,
        });
        out.push({
          mesh: flyAssets.wingHandle,
          material: flyAssets.wingMaterial,
          worldMatrix: flyBodyMatrix,
          castShadow: false,
          renderOrder: 2,
        });
        return;
      }
      if (!flyVisible) return;
      flyBodyMatrix.compose(flyPos, flyQuat, flyScale);
      out.push({
        mesh: flyAssets.bodyHandle,
        material: flyAssets.bodyMaterial,
        worldMatrix: flyBodyMatrix,
        castShadow: false,
      });
      const beat = Math.sin(time * 210) * 0.7;
      flyWingQ.fromAxisAngle(zAxis, beat);
      flyLocal.compose(flyZero, flyWingQ, flyScale);
      flyWingA.multiplyMatrices(flyBodyMatrix, flyLocal);
      out.push({
        mesh: flyAssets.wingHandle,
        material: flyAssets.wingMaterial,
        worldMatrix: flyWingA,
        castShadow: false,
        renderOrder: 2,
      });
      flyWingB.fromAxisAngle(yAxis, Math.PI).multiply(flyWingQ);
      flyLocalB.compose(flyZero, flyWingB, flyScale);
      flyWingBMatrix.multiplyMatrices(flyBodyMatrix, flyLocalB);
      out.push({
        mesh: flyAssets.wingHandle,
        material: flyAssets.wingMaterial,
        worldMatrix: flyWingBMatrix,
        castShadow: false,
        renderOrder: 2,
      });
    },
    appendSketchSubmissions(out: RenderSubmissionItem[], inkMaterial: Material): void {
      if (!flyVisible) return;
      flyBodyMatrix.compose(flyPos, flyQuat, flyScale);
      out.push({
        mesh: flyAssets.bodyWireHandle,
        material: inkMaterial,
        worldMatrix: flyBodyMatrix,
        renderOrder: 1,
        castShadow: false,
      });
      const beat = Math.sin(time * 210) * 0.7;
      flyWingQ.fromAxisAngle(zAxis, beat);
      flyLocal.compose(flyZero, flyWingQ, flyScale);
      flyWingA.multiplyMatrices(flyBodyMatrix, flyLocal);
      out.push({
        mesh: flyAssets.wingWireHandle,
        material: inkMaterial,
        worldMatrix: flyWingA,
        renderOrder: 1,
        castShadow: false,
      });
      flyWingB.fromAxisAngle(yAxis, Math.PI).multiply(flyWingQ);
      flyLocalB.compose(flyZero, flyWingB, flyScale);
      flyWingBMatrix.multiplyMatrices(flyBodyMatrix, flyLocalB);
      out.push({
        mesh: flyAssets.wingWireHandle,
        material: inkMaterial,
        worldMatrix: flyWingBMatrix,
        renderOrder: 1,
        castShadow: false,
      });
    },
    dispose(): void {
      renderer.destroyTexture(speckTex.id);
      renderer.destroyTexture(downTex.id);
      flyAssets.dispose();
    },
  };
}
