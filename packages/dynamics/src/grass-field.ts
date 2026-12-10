import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { SeededRandom, type Vec3Like, clamp } from '@ure/math';

/** Packed floats per GPU grass blade instance: `[x, y, z, yaw, height, width, colorVar, lean]`. */
export const GRASS_INSTANCE_STRIDE = 8;

export const MAX_GRASS_INTERACTORS = 8;

export interface GrassScatterOptions {
  readonly count: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly minHeight?: number | undefined;
  readonly maxHeight?: number | undefined;
  readonly minWidth?: number | undefined;
  readonly maxWidth?: number | undefined;
  readonly seed?: number | undefined;
  readonly getHeightAt?: ((x: number, z: number) => number) | undefined;
  /** Optional placement mask predicate returning `false` on water, cliffs, or paved paths. */
  readonly canPlaceAt?: ((x: number, z: number, y: number) => boolean) | undefined;
}

export interface GrassInteractorState {
  x: number;
  y: number;
  z: number;
  radius: number;
}

/**
 * Create a curved, tapered 7-vertex / 5-triangle 3D grass blade prototype (`height = 1.0`, `width = 1.0`).
 * `texcoord.y` stores exact normalized blade height `[0, 1]` for GPU wind bending, root AO & tip SSS.
 */
export function createGrassBladeGeometry(id: string = 'ure:grass-blade'): Mesh {
  const positions = new Float32Array([
    // Row 0 (root y = 0.00, full width 1.0)
    -0.5, 0.0, 0.0, 0.5, 0.0, 0.0,
    // Row 1 (y = 0.34, width 0.80, subtle forward curve)
    -0.4, 0.34, 0.03, 0.4, 0.34, 0.03,
    // Row 2 (y = 0.68, width 0.46, graceful arch)
    -0.23, 0.68, 0.11, 0.23, 0.68, 0.11,
    // Row 3 (pointed tip apex y = 1.00)
    0.0, 1.0, 0.24,
  ]);
  // Subtle V-fold ridge normals so directional sunlight catches angled highlights across meadows
  const normals = new Float32Array([
    -0.26, 0.3, 0.92, 0.26, 0.3, 0.92, -0.24, 0.36, 0.9, 0.24, 0.36, 0.9, -0.18, 0.46, 0.87, 0.18,
    0.46, 0.87, 0.0, 0.62, 0.78,
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 0.34, 1, 0.34, 0, 0.68, 1, 0.68, 0.5, 1.0]);
  const indices = createIndexArray([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6], 7);

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(positions, normals, uvs),
      indices,
    }),
  ]);
}

/**
 * Deterministic terrain-aware meadow scattering into a tightly packed GPU instance buffer
 * (`[worldX, worldY, worldZ, yawRad, height, width, colorVar, lean]`, 8 floats/blade).
 */
export function scatterGrassField(options: GrassScatterOptions): {
  readonly instanceData: Float32Array;
  readonly instanceCount: number;
} {
  const rng = new SeededRandom(options.seed ?? 41801);
  const target = Math.max(0, Math.floor(options.count));
  const minH = options.minHeight ?? 0.42;
  const maxH = options.maxHeight ?? 0.95;
  const minW = options.minWidth ?? 0.075;
  const maxW = options.maxWidth ?? 0.135;
  const data = new Float32Array(target * GRASS_INSTANCE_STRIDE);

  let placed = 0;
  const maxAttempts = Math.max(target * 4, 256);
  for (let attempt = 0; attempt < maxAttempts && placed < target; attempt++) {
    const x = options.minX + (options.maxX - options.minX) * rng.nextFloat();
    const z = options.minZ + (options.maxZ - options.minZ) * rng.nextFloat();
    const y = options.getHeightAt ? options.getHeightAt(x, z) : 0;
    if (options.canPlaceAt && !options.canPlaceAt(x, z, y)) continue;

    // Clump height & color variation organically via smooth spatial wave + per-blade jitter
    const patch = 0.5 + 0.5 * Math.sin(x * 0.28 + z * 0.21) * Math.cos(x * 0.19 - z * 0.31);
    const height = minH + (maxH - minH) * clamp(patch * 0.55 + rng.nextFloat() * 0.55, 0, 1);
    const width = minW + (maxW - minW) * rng.nextFloat();
    const yaw = rng.nextFloat() * Math.PI * 2;
    const colorVar = clamp(patch * 0.6 + rng.nextFloat() * 0.4, 0, 1);
    const lean = 0.15 + rng.nextFloat() * 0.45;

    const o = placed * GRASS_INSTANCE_STRIDE;
    data[o] = x;
    data[o + 1] = y;
    data[o + 2] = z;
    data[o + 3] = yaw;
    data[o + 4] = height;
    data[o + 5] = width;
    data[o + 6] = colorVar;
    data[o + 7] = lean;
    placed++;
  }

  return {
    instanceData: placed === target ? data : data.subarray(0, placed * GRASS_INSTANCE_STRIDE),
    instanceCount: placed,
  };
}

/**
 * Elastic spring-recovering interactive grass trampling tracker (`up to 8` GPU interactor spheres).
 *
 * Slot 0 tracks the active moving hero/sphere directly; slots 1..7 record recent footprint trail
 * nodes that decay smoothly over time so grass visibly parts and springs upright behind movement.
 */
export class GrassTrampleTrail {
  private readonly slots: GrassInteractorState[] = [];
  private lastStampX = 1e6;
  private lastStampZ = 1e6;
  private nextTrailSlot = 1;
  private readonly recoveryRate: number;
  private readonly stampSpacing: number;

  public constructor(options?: {
    readonly recoveryRate?: number | undefined;
    readonly stampSpacing?: number | undefined;
  }) {
    this.recoveryRate = Math.max(0.15, options?.recoveryRate ?? 1.15);
    this.stampSpacing = Math.max(0.25, options?.stampSpacing ?? 0.85);
    for (let i = 0; i < MAX_GRASS_INTERACTORS; i++) {
      this.slots.push({ x: 0, y: -1000, z: 0, radius: 0 });
    }
  }

  /** Update the primary moving interactor and advance elastic spring recovery of trail wakes. */
  public updatePrimary(position: Vec3Like, radius: number, deltaTime: number): void {
    const dt = clamp(deltaTime, 0, 0.1);
    const head = this.slots[0];
    if (head) {
      head.x = position.x;
      head.y = position.y;
      head.z = position.z;
      head.radius = Math.max(0, radius);
    }

    const moved = Math.hypot(position.x - this.lastStampX, position.z - this.lastStampZ);
    if (radius > 0.1 && moved >= this.stampSpacing) {
      this.lastStampX = position.x;
      this.lastStampZ = position.z;
      const slot = this.slots[this.nextTrailSlot];
      if (slot) {
        slot.x = position.x;
        slot.y = position.y;
        slot.z = position.z;
        slot.radius = radius * 0.92;
      }
      this.nextTrailSlot =
        this.nextTrailSlot >= MAX_GRASS_INTERACTORS - 1 ? 1 : this.nextTrailSlot + 1;
    }

    const decay = Math.exp(-this.recoveryRate * dt);
    for (let i = 1; i < MAX_GRASS_INTERACTORS; i++) {
      const s = this.slots[i];
      if (!s || s.radius <= 0) continue;
      s.radius *= decay;
      if (s.radius < 0.05) {
        s.radius = 0;
        s.y = -1000;
      }
    }
  }

  /** Stamp an extra radial depression (e.g., wind shockwave or spell impact) into the trail slots. */
  public stampImpulse(position: Vec3Like, radius: number): void {
    const slot = this.slots[this.nextTrailSlot];
    if (slot) {
      slot.x = position.x;
      slot.y = position.y;
      slot.z = position.z;
      slot.radius = Math.max(0.2, radius);
    }
    this.nextTrailSlot =
      this.nextTrailSlot >= MAX_GRASS_INTERACTORS - 1 ? 1 : this.nextTrailSlot + 1;
  }

  public get interactors(): readonly GrassInteractorState[] {
    return this.slots;
  }
}
