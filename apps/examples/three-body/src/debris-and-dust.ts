import type { PerspectiveCamera } from '@ure/camera';
import {
  Mesh,
  MeshPrimitive,
  computeCreasedNormals,
  createIndexArray,
  createInterleavedVertexBuffer,
  createSphereGeometry,
} from '@ure/geometry';
import { SeededRandom } from '@ure/math';
import type { IRenderBackend } from '@ure/renderer-core';
import type {
  ComputeAttractor,
  GpuComputeParticleSystem,
  GpuDeviceLike,
  WebGpuPostSceneHook,
} from '@ure/renderer-webgpu';
import { PLANET_INDEX, STAR_COUNT, type ThreeBodySimulation } from './simulation';

/** Build a crisp angular basalt rock fragment mesh for instanced 3D molten Roche debris. */
export function createMoltenRockMesh(): Mesh {
  const base = createSphereGeometry({ radius: 1, widthSegments: 7, heightSegments: 5 });
  const prim = base.primitives[0];
  if (!prim) return base;
  const posAttr = prim.vertices.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return base;

  const sf = prim.vertices.strideBytes / 4;
  const off = posAttr.offsetBytes / 4;
  const data = prim.vertices.data;
  const idx = prim.indices;
  const triCount = Math.floor((idx ? idx.length : prim.vertexCount) / 3);
  const positions: number[] = [];
  const uvs: number[] = [];
  const flatIndices: number[] = [];

  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = idx ? (idx[t * 3 + k] ?? 0) : t * 3 + k;
      const b = vi * sf + off;
      let x = data[b] ?? 0;
      let y = data[b + 1] ?? 0;
      let z = data[b + 2] ?? 0;
      const len = Math.hypot(x, y, z) || 1;
      x /= len;
      y /= len;
      z /= len;
      const ridge =
        1 +
        0.22 * Math.sin(x * 3.4 + y * 2.1) * Math.cos(z * 2.9 - x * 1.4) +
        0.13 * Math.sin(y * 5.2 - z * 4.1);
      positions.push(x * ridge, y * ridge * 0.84, z * ridge);
      uvs.push(Math.atan2(z, x) / (Math.PI * 2) + 0.5, y * 0.5 + 0.5);
      flatIndices.push(t * 3 + k);
    }
  }

  const baseBuf = createInterleavedVertexBuffer(positions, undefined, uvs);
  const indexArr = createIndexArray(flatIndices, baseBuf.vertexCount);
  const rawPrim = new MeshPrimitive({
    id: 'tb-molten-rock-p',
    vertices: baseBuf,
    indices: indexArr,
    topology: 'triangles',
  });
  return new Mesh('tb-molten-rock', 'tb-molten-rock', [computeCreasedNormals(rawPrim, 0.35)]);
}

function buildCosmicDustSeed(count: number, seed: number): Float32Array {
  const floats = 12;
  const out = new Float32Array(count * floats);
  const rng = new SeededRandom(seed);
  for (let i = 0; i < count; i++) {
    const base = i * floats;
    const arm = i % 3;
    const u = rng.nextRange(0, 1);
    const r = 3.2 + Math.pow(u, 0.72) * 26;
    const angle = arm * ((Math.PI * 2) / 3) + rng.nextRange(0, Math.PI * 2) + r * 0.08;
    const thickness = 0.65 + r * 0.14;
    const tilt = 0.24;
    const x = Math.cos(angle) * r;
    const yFlat = rng.nextRange(-thickness, thickness);
    const z = Math.sin(angle) * r;
    const y = yFlat * Math.cos(tilt) - z * Math.sin(tilt);
    const zr = yFlat * Math.sin(tilt) + z * Math.cos(tilt);
    const spd = Math.sqrt(8.5 / (r + 1.4));
    const tx = -Math.sin(angle);
    const tz = Math.cos(angle);
    const tempMix = Math.max(0, Math.min(1, 1 - r / 24));
    const maxLife = 8 + rng.nextRange(0, 10);

    out[base] = x;
    out[base + 1] = y;
    out[base + 2] = zr;
    out[base + 3] = rng.nextRange(0.2, maxLife);
    out[base + 4] = tx * spd;
    out[base + 5] = rng.nextRange(-0.18, 0.18);
    out[base + 6] = tz * spd;
    out[base + 7] = maxLife;
    // Delicate HDR cosmic dust: pinpoint warm amber inner filaments -> cool cyan-white outer veil.
    out[base + 8] = 0.045 + tempMix * 0.11;
    out[base + 9] = 0.065 + tempMix * 0.055;
    out[base + 10] = 0.145 - tempMix * 0.04;
    out[base + 11] = rng.nextRange(0.01, 0.028);
  }
  return out;
}

interface HookedWebGpuBackend extends IRenderBackend {
  getDevice?(): GpuDeviceLike | null;
  setPostSceneRenderHook?(hook: WebGpuPostSceneHook | null): void;
}

/**
 * Optional WebGPU Compute particle field (`>= 20,000` GPU-resident particles pulled by the 3 stars
 * and Trisolaris + divergence-free Curl-Noise, ADR-0104 / URE-0039). Cleanly inactive on WebGL2.
 */
export class TrisolarisComputeDust {
  private system: GpuComputeParticleSystem | null = null;
  private backend: HookedWebGpuBackend | null = null;
  private offLost: (() => void) | null = null;
  private offRestored: (() => void) | null = null;
  private visible = false;
  private readonly targetCount: number;
  private readonly attractors: { x: number; y: number; z: number; mass: number }[] = [
    { x: 0, y: 0, z: 0, mass: 0 },
    { x: 0, y: 0, z: 0, mass: 0 },
    { x: 0, y: 0, z: 0, mass: 0 },
    { x: 0, y: 0, z: 0, mass: 0 },
  ];
  private readonly stepParams: {
    dt: number;
    time: number;
    damping: number;
    maxSpeed: number;
    curlStrength: number;
    curlFrequency: number;
    softening: number;
    respawnRadius: number;
    attractors: readonly ComputeAttractor[];
  };
  private readonly right = { x: 1, y: 0, z: 0 };
  private readonly up = { x: 0, y: 1, z: 0 };
  private viewProj: { readonly elements: Float32Array } | null = null;

  constructor(mobile: boolean) {
    this.targetCount = mobile ? 20480 : 24576;
    this.stepParams = {
      dt: 0,
      time: 0,
      damping: 0.04,
      maxSpeed: 10,
      curlStrength: 0.42,
      curlFrequency: 0.16,
      softening: 1.8,
      respawnRadius: 16,
      attractors: this.attractors,
    };
  }

  public get isActive(): boolean {
    return this.system !== null && !this.system.isDeviceLost;
  }

  public get particleCount(): number {
    return this.system && !this.system.isDeviceLost ? this.system.count : 0;
  }

  async attach(backend: IRenderBackend): Promise<boolean> {
    this.dispose();
    if (backend.backendId !== 'webgpu') return false;
    const gpuBackend = backend as HookedWebGpuBackend;
    const device = gpuBackend.getDevice?.();
    if (!device || typeof gpuBackend.setPostSceneRenderHook !== 'function') return false;

    const { GpuComputeParticleSystem: Ctor, supportsWebGpuComputeParticles } =
      await import('@ure/renderer-webgpu');
    if (!supportsWebGpuComputeParticles(device)) return false;

    const seedData = buildCosmicDustSeed(this.targetCount, 20261219);
    const sys = new Ctor(device, {
      count: this.targetCount,
      seed: 20261219,
      initialData: seedData,
    });
    this.system = sys;
    this.backend = gpuBackend;

    gpuBackend.setPostSceneRenderHook((pass, format, hasDepth, samples, mrt) => {
      if (!this.visible || !this.viewProj || !this.system || this.system.isDeviceLost) return false;
      return this.system.render(
        pass,
        this.viewProj,
        this.right,
        this.up,
        format,
        hasDepth,
        samples,
        mrt,
      );
    });
    this.offLost = gpuBackend.onContextLost(() => {
      this.system?.handleDeviceLost();
    });
    this.offRestored = gpuBackend.onContextRestored(() => {
      const next = gpuBackend.getDevice?.();
      if (next && supportsWebGpuComputeParticles(next)) {
        this.system?.restore(next);
      }
    });
    return true;
  }

  stepAndPrepare(
    dt: number,
    elapsed: number,
    sim: ThreeBodySimulation,
    camera: PerspectiveCamera,
    isSurface: boolean,
  ): void {
    this.visible = !isSurface && this.isActive;
    if (!this.visible || !this.system || !this.backend) return;
    const device = this.backend.getDevice?.();
    if (!device) return;

    const G = sim.currentPreset.gravityG * 0.45;
    for (let s = 0; s < STAR_COUNT; s++) {
      const a = this.attractors[s];
      if (!a) continue;
      a.x = sim.pos[s * 3] ?? 0;
      a.y = sim.pos[s * 3 + 1] ?? 0;
      a.z = sim.pos[s * 3 + 2] ?? 0;
      a.mass = (sim.masses[s] ?? 1) * G;
    }
    const planetA = this.attractors[3];
    if (planetA) {
      planetA.x = sim.pos[PLANET_INDEX * 3] ?? 0;
      planetA.y = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
      planetA.z = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
      planetA.mass = 0.35 * G;
    }

    this.stepParams.dt = Math.min(dt, 0.033);
    this.stepParams.time = elapsed;
    const enc = device.createCommandEncoder({ label: 'tb.compute-dust' });
    if (this.system.step(enc, this.stepParams)) {
      device.queue.submit([enc.finish()]);
    }

    const snap = camera.getViewSnapshot();
    const e = snap.viewMatrix.elements;
    this.right.x = e[0] ?? 1;
    this.right.y = e[4] ?? 0;
    this.right.z = e[8] ?? 0;
    this.up.x = e[1] ?? 0;
    this.up.y = e[5] ?? 1;
    this.up.z = e[9] ?? 0;
    this.viewProj = snap.viewProjectionMatrix;
  }

  dispose(): void {
    this.backend?.setPostSceneRenderHook?.(null);
    this.offLost?.();
    this.offRestored?.();
    this.offLost = null;
    this.offRestored = null;
    this.system?.dispose();
    this.system = null;
    this.backend = null;
    this.visible = false;
  }
}
