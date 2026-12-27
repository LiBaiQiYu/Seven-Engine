import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
  createPlaneGeometry,
} from '@ure/geometry';
import { type Vec3Like, type Vector3, clamp } from '@ure/math';
import {
  type GerstnerWaveDesc,
  WATER_WAVE_PRESETS,
  type WaterPresetName,
  type WaterSurfaceSample,
  createEmptyWaterSample,
  packGerstnerUniforms,
  sampleGerstnerAtWorldXZ,
} from './gerstner';
import type { WaterRippleField } from './ripple-field';

export interface WaterSurfaceOptions {
  readonly baseLevel?: number | undefined;
  readonly waves?: readonly GerstnerWaveDesc[] | undefined;
  readonly preset?: WaterPresetName | undefined;
  readonly chopScale?: number | undefined;
  /** Fraction `[0, 1]` by which Gerstner wave height damps at shallow shorelines (default `0.8`). */
  readonly shoreWaveDamping?: number | undefined;
  readonly rippleField?: WaterRippleField | null | undefined;
  readonly rippleHeightScale?: number | undefined;
}

export interface WaterGridMeshOptions {
  readonly id?: string | undefined;
  readonly width: number;
  readonly depth: number;
  readonly segmentsX?: number | undefined;
  readonly segmentsZ?: number | undefined;
  /** Vertical margin added to local AABB to accommodate max Gerstner wave peaks (default `3.0`). */
  readonly maxWaveHeightMargin?: number | undefined;
  /** Optional local-space `(x, z)` inclusion predicate to clip water strictly to its wet basin. */
  readonly regionPredicate?: ((localX: number, localZ: number) => boolean) | undefined;
  /** When `true`, keep a quad only if all 4 corners satisfy `regionPredicate` (default `false`). */
  readonly strictRegionClip?: boolean | undefined;
}

/**
 * Unified CPU water surface representation combining 4-wave Gerstner swells,
 * shoreline wave damping, interactive 2D ripple field, underwater submersion detection,
 * and zero-GC Archimedes buoyancy sampling (ADR-0017).
 */
export class WaterSurface {
  public baseLevel: number;
  public chopScale: number;
  public shoreWaveDamping: number;
  public rippleHeightScale: number;
  public rippleField: WaterRippleField | null;
  private waves: GerstnerWaveDesc[];
  private readonly scratchSample = createEmptyWaterSample();

  public constructor(options: WaterSurfaceOptions = {}) {
    this.baseLevel = options.baseLevel ?? 0;
    this.chopScale = clamp(options.chopScale ?? 1.0, 0, 2.5);
    this.shoreWaveDamping = clamp(options.shoreWaveDamping ?? 0.8, 0, 1);
    this.rippleHeightScale = options.rippleHeightScale ?? 0.25;
    this.rippleField = options.rippleField ?? null;
    const srcWaves = options.waves ?? WATER_WAVE_PRESETS[options.preset ?? 'coastal'];
    this.waves = srcWaves.map((w) => ({ ...w }));
  }

  public getWaves(): readonly GerstnerWaveDesc[] {
    return this.waves;
  }

  public setPreset(preset: WaterPresetName): void {
    this.waves = WATER_WAVE_PRESETS[preset].map((w) => ({ ...w }));
  }

  public setWaves(waves: readonly GerstnerWaveDesc[]): void {
    this.waves = waves.map((w) => ({ ...w }));
  }

  /** Sample exact displaced height, analytical normal, crest factor & orbital flow at `(worldX, worldZ)`. */
  public sampleSurfaceAt(
    worldX: number,
    worldZ: number,
    time: number,
    out: WaterSurfaceSample,
  ): WaterSurfaceSample {
    const shoreFactor = this.rippleField
      ? this.rippleField.sampleShoreDepthFactor(worldX, worldZ)
      : 1;
    const shoreScale = 1 - this.shoreWaveDamping * (1 - shoreFactor);
    sampleGerstnerAtWorldXZ(
      worldX,
      worldZ,
      time,
      this.baseLevel,
      this.waves,
      out,
      shoreScale,
      this.chopScale,
    );
    if (this.rippleField) {
      out.height += this.rippleField.sampleRippleHeight(worldX, worldZ) * this.rippleHeightScale;
    }
    return out;
  }

  /** Fast exact dynamic water Y height query at `(worldX, worldZ, time)`. */
  public sampleHeightAt(worldX: number, worldZ: number, time: number): number {
    return this.sampleSurfaceAt(worldX, worldZ, time, this.scratchSample).height;
  }

  /** Positive depth in meters below the live Gerstner wave surface (`0` when above water). */
  public getSubmersionDepth(worldX: number, worldY: number, worldZ: number, time: number): number {
    const surfaceY = this.sampleHeightAt(worldX, worldZ, time);
    return Math.max(0, surfaceY - worldY);
  }

  /** Returns `true` when `(worldX, worldY, worldZ)` lies beneath the live displaced water surface. */
  public isPointUnderwater(worldX: number, worldY: number, worldZ: number, time: number): boolean {
    return this.getSubmersionDepth(worldX, worldY, worldZ, time) > 0;
  }

  /**
   * Zero-GC Archimedes buoyancy + hydrodynamic drag + orbital wave push acceleration sampler.
   * Integrates cleanly with `@ure/physics` `ForceField` or custom floating controllers without coupling.
   */
  public sampleBuoyancyAcceleration(
    position: Vec3Like,
    velocity: Vec3Like,
    bodyRadius: number,
    time: number,
    outAcceleration: Vector3,
    buoyancyStrength: number = 22.0,
    linearWaterDrag: number = 2.6,
    wavePushFactor: number = 0.65,
  ): boolean {
    const sample = this.sampleSurfaceAt(position.x, position.z, time, this.scratchSample);
    const r = Math.max(0.05, bodyRadius);
    const submersion = clamp((sample.height - (position.y - r)) / (2 * r), 0, 1);
    if (submersion <= 0.001) {
      outAcceleration.set(0, 0, 0);
      return false;
    }

    const relVx = velocity.x - sample.velocityX * wavePushFactor;
    const relVy = velocity.y;
    const relVz = velocity.z - sample.velocityZ * wavePushFactor;

    const drag = linearWaterDrag * submersion;
    const upForce = buoyancyStrength * submersion;
    outAcceleration.set(
      sample.normal.x * upForce * 0.28 - relVx * drag,
      upForce - relVy * drag * 1.45,
      sample.normal.z * upForce * 0.28 - relVz * drag,
    );
    return true;
  }

  /** Pack active 4-wave Gerstner parameters into GPU uniform buffers matching `WATER_VERTEX_SHADER`. */
  public packUniforms(outWaves: Float32Array, outParams: Float32Array): void {
    packGerstnerUniforms(this.waves, outWaves, outParams, this.chopScale);
  }
}

/**
 * Create a high-resolution subdivided water surface mesh with vertically expanded AABB bounds
 * so GPU vertex-displaced Gerstner wave crests are never falsely frustum-culled.
 */
export function createWaterGridMesh(options: WaterGridMeshOptions): Mesh {
  const segX = Math.max(4, Math.min(256, Math.round(options.segmentsX ?? 96)));
  const segZ = Math.max(4, Math.min(256, Math.round(options.segmentsZ ?? 96)));
  const margin = Math.max(0.5, options.maxWaveHeightMargin ?? 3.0);
  const id = options.id ?? 'ure:water-grid';

  if (!options.regionPredicate) {
    const mesh = createPlaneGeometry({
      id,
      width: options.width,
      depth: options.depth,
      widthSegments: segX,
      depthSegments: segZ,
    });
    mesh.bounds.min.y -= margin;
    mesh.bounds.max.y += margin;
    return mesh;
  }

  const predicate = options.regionPredicate;
  const strict = options.strictRegionClip ?? false;
  const cols = segX + 1;
  const rows = segZ + 1;
  const total = cols * rows;
  const inside = new Uint8Array(total);
  const xs = new Float32Array(total);
  const zs = new Float32Array(total);
  const halfW = options.width * 0.5;
  const halfD = options.depth * 0.5;

  for (let iz = 0; iz < rows; iz++) {
    const z = -halfD + (iz / segZ) * options.depth;
    for (let ix = 0; ix < cols; ix++) {
      const x = -halfW + (ix / segX) * options.width;
      const idx = iz * cols + ix;
      xs[idx] = x;
      zs[idx] = z;
      inside[idx] = predicate(x, z) ? 1 : 0;
    }
  }

  const remap = new Int32Array(total);
  remap.fill(-1);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let nextVert = 0;

  const emitVertex = (src: number): number => {
    const existing = remap[src] ?? -1;
    if (existing !== -1) return existing;
    const dst = nextVert++;
    remap[src] = dst;
    const x = xs[src] ?? 0;
    const z = zs[src] ?? 0;
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
    uvs.push(
      (x + halfW) / Math.max(1e-4, options.width),
      (z + halfD) / Math.max(1e-4, options.depth),
    );
    return dst;
  };

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const i00 = iz * cols + ix;
      const i10 = i00 + 1;
      const i01 = i00 + cols;
      const i11 = i01 + 1;
      const c0 = inside[i00] ?? 0;
      const c1 = inside[i10] ?? 0;
      const c2 = inside[i01] ?? 0;
      const c3 = inside[i11] ?? 0;
      const keep = strict ? c0 + c1 + c2 + c3 === 4 : c0 + c1 + c2 + c3 > 0;
      if (!keep) continue;
      const v00 = emitVertex(i00);
      const v10 = emitVertex(i10);
      const v01 = emitVertex(i01);
      const v11 = emitVertex(i11);
      indices.push(v00, v01, v10, v10, v01, v11);
    }
  }

  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const mesh = new Mesh(id, 'WaterGrid', [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices,
      indices: createIndexArray(indices, vertices.vertexCount),
    }),
  ]);
  mesh.bounds.min.y -= margin;
  mesh.bounds.max.y += margin;
  return mesh;
}
