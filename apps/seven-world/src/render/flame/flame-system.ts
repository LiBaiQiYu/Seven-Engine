import type {
  ForwardRenderer,
  InstancedBillboardBatch,
  InstancedMeshBatch,
} from '@ure/renderer-core';
import { FlameLighting } from './flame-lighting';
import { FlameParticles } from './flame-particles';
import {
  FLAME_LOD_FAR_METERS,
  FLAME_LOD_NEAR_METERS,
  resolveFlameAnchors,
  type FlameAnchorSpec,
  type ResolvedFlameAnchor,
} from './flame-profile';
import { FlameRenderer } from './flame-renderer';

export interface FlameSystemOptions {
  /** Maximum pooled dynamic point lights around the camera focus (default 8). */
  readonly maxLights?: number | undefined;
  /** Distance from focus beyond which flame lights are released (default 66m). */
  readonly lightCutoffDistance?: number | undefined;
}

export interface FlameSystemStats {
  readonly anchors: number;
  readonly flameBatches: number;
  readonly trianglesPerFlame: number;
  readonly flameTriangles: number;
  readonly sparkCount: number;
  readonly sparkCapacity: number;
  readonly smokeCount: number;
  readonly smokeCapacity: number;
  readonly activeLights: number;
  readonly lightPoolSize: number;
  readonly lod0: number;
  readonly lod1: number;
  readonly lod2: number;
  readonly lastUpdateCpuMs: number;
  readonly updateCpuMs: number;
}

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/**
 * Seven World environment flame system orchestrating:
 * - instanced procedural flame bodies (outer + inner shell, shader vertex/fragment animation + LOD),
 * - pooled sparks and optional smoke through existing GPU billboard pipelines,
 * - a distance-prioritized warm point-light pool with smooth cross-fades.
 *
 * Zero per-frame allocations are performed during `update()`.
 */
export class FlameSystem {
  private readonly anchors: readonly ResolvedFlameAnchor[];
  private readonly bodies: FlameRenderer;
  private readonly particles: FlameParticles;
  private readonly lighting: FlameLighting;
  private lod0 = 0;
  private lod1 = 0;
  private lod2 = 0;
  private lastUpdateCpuMs = 0;
  private smoothCpuMs = 0;
  private statsFrames = 0;

  public constructor(
    renderer: ForwardRenderer,
    specs: readonly FlameAnchorSpec[],
    options: FlameSystemOptions = {},
  ) {
    this.anchors = resolveFlameAnchors(specs);
    this.bodies = new FlameRenderer(renderer, this.anchors);
    this.particles = new FlameParticles(this.anchors);
    this.lighting = new FlameLighting(
      renderer.environment.pointLights,
      this.anchors,
      options.maxLights ?? 8,
      options.lightCutoffDistance ?? 66,
    );
  }

  public update(
    timeSec: number,
    dt: number,
    cameraPosition: { readonly x: number; readonly y: number; readonly z: number },
    focus: { readonly x: number; readonly y: number; readonly z: number },
    nightFactor: number,
  ): void {
    const t0 = nowMs();
    this.bodies.updateUniforms(
      timeSec,
      cameraPosition.x,
      cameraPosition.y,
      cameraPosition.z,
      nightFactor,
    );
    this.particles.update(
      dt,
      timeSec,
      cameraPosition.x,
      cameraPosition.y,
      cameraPosition.z,
      focus.x,
      focus.y,
      focus.z,
      nightFactor,
    );
    this.lighting.update(timeSec, dt, focus.x, focus.y, focus.z, nightFactor);
    this.countLods(cameraPosition.x, cameraPosition.y, cameraPosition.z);
    const elapsed = nowMs() - t0;
    this.lastUpdateCpuMs = elapsed;
    this.statsFrames++;
    this.smoothCpuMs += (elapsed - this.smoothCpuMs) * (this.statsFrames <= 8 ? 0.5 : 0.08);
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.bodies.getInstancedBatches();
  }

  public getBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.particles.getBatches();
  }

  public getPrewarmInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.bodies.getInstancedBatches();
  }

  public getPrewarmBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.particles.getPrewarmBatches();
  }

  public getStats(): FlameSystemStats {
    const bodyStats = this.bodies.getStats();
    const particleStats = this.particles.getStats();
    const lightStats = this.lighting.getStats();
    return {
      anchors: bodyStats.anchors,
      flameBatches: bodyStats.chunks,
      trianglesPerFlame: bodyStats.trianglesPerFlame,
      flameTriangles: bodyStats.totalTriangles,
      sparkCount: particleStats.sparkCount,
      sparkCapacity: particleStats.sparkCapacity,
      smokeCount: particleStats.smokeCount,
      smokeCapacity: particleStats.smokeCapacity,
      activeLights: lightStats.activeLights,
      lightPoolSize: lightStats.poolSize,
      lod0: this.lod0,
      lod1: this.lod1,
      lod2: this.lod2,
      lastUpdateCpuMs: this.lastUpdateCpuMs,
      updateCpuMs: this.smoothCpuMs,
    };
  }

  private countLods(camX: number, camY: number, camZ: number): void {
    let lod0 = 0;
    let lod1 = 0;
    let lod2 = 0;
    for (let i = 0; i < this.anchors.length; i++) {
      const a = this.anchors[i];
      if (!a || !a.enabled) continue;
      const dx = a.x - camX;
      const dy = a.y - camY;
      const dz = a.z - camZ;
      const d = Math.hypot(dx, dy, dz);
      if (d < FLAME_LOD_NEAR_METERS) lod0++;
      else if (d < FLAME_LOD_FAR_METERS) lod1++;
      else lod2++;
    }
    this.lod0 = lod0;
    this.lod1 = lod1;
    this.lod2 = lod2;
  }
}
