import { createSphereGeometry } from '@ure/geometry';
import { Matrix4, Quaternion, SeededRandom, type Vec3Like, Vector3, clamp } from '@ure/math';
import {
  DEBUG_LINE_FLOATS,
  type InstancedBillboardBatch,
  type MeshHandle,
  RIBBON_VERTEX_FLOATS,
  type RibbonBatch,
} from '@ure/renderer-core/contract';
import type { DecalDesc, Material } from '@ure/renderer-core/material';
import type {
  ForwardRenderer,
  LocalFogVolume,
  RenderSubmissionItem,
} from '@ure/renderer-core/pipeline';
import { emitEnergyBeamGeometry } from './beam-generator';
import {
  type ShardInstanceState,
  type StylizedParticleBucket,
  appendVfxShardSubmissions,
  createIceShardMesh,
  createVfxParticleBuckets,
  createVfxShardMaterial,
  emitParticleTrackToBuckets,
  flushVfxParticleBuckets,
  initVfxShards,
} from './elemental-helpers';
import { createVfxRibbonBatch, emitFractalLightningRibbons } from './vfx-ribbons';
import type {
  VfxEffectRecipe,
  VfxFrameOutputs,
  VfxInstanceHandle,
  VfxManagerStats,
  VfxSpawnOptions,
} from './types';
import {
  type ParticleState,
  buildVfxDecalDesc,
  buildVfxDistortionSubmission,
  buildVfxLocalFog,
  buildVfxPortalSubmission,
  createVerticalPortalQuad,
  createVfxDistortionMaterial,
  createVfxPortalMaterial,
  initVfxParticle,
  stepVfxParticleTrack,
} from './vfx-tracks';

interface ActiveInstance {
  readonly id: number;
  readonly recipe: VfxEffectRecipe;
  readonly position: Vector3;
  readonly targetPosition: Vector3 | null;
  readonly rotation: Quaternion;
  readonly scale: number;
  readonly loop: boolean;
  readonly seed: number;
  age: number;
  stopping: boolean;
  readonly particlesByTrack: Map<number, ParticleState[]>;
  readonly shardsByTrack: Map<number, ShardInstanceState[]>;
  readonly shardMaterials: Map<number, Material>;
  readonly shardMatrices: Map<number, Matrix4[]>;
  readonly distortionMaterials: Map<number, Material>;
  readonly portalMaterials: Map<number, Material>;
  readonly worldMatrices: Map<number, Matrix4>;
}

const MAX_VFX_BILLBOARDS = 2048;
const MAX_BEAM_LINE_VERTICES = 2048;
const MAX_RIBBON_VERTICES = 4096;

/**
 * Deterministic Composable VFX Manager (`@ure/vfx`, ADR-0022).
 *
 * Orchestrates multi-track effect instances and emits ready-to-render decals, soft billboards,
 * distortion proxies, portal meshes, transient local fog volumes, and crackling beam geometry.
 */
export class VfxManager {
  private readonly instances = new Map<number, ActiveInstance>();
  private nextId = 1;
  private elapsed = 0;

  private proxySphereMesh: MeshHandle | null = null;
  private portalQuadMesh: MeshHandle | null = null;
  private iceShardMesh: MeshHandle | null = null;

  private readonly buckets: StylizedParticleBucket[] = createVfxParticleBuckets(MAX_VFX_BILLBOARDS);
  private readonly beamLineData = new Float32Array(MAX_BEAM_LINE_VERTICES * DEBUG_LINE_FLOATS);
  private readonly ribbonData = new Float32Array(MAX_RIBBON_VERTICES * RIBBON_VERTEX_FLOATS);

  private readonly outDecals: DecalDesc[] = [];
  private readonly outBillboards: InstancedBillboardBatch[] = [];
  private readonly outRibbons: RibbonBatch[] = [];
  private readonly outFogVolumes: LocalFogVolume[] = [];
  private readonly outSubmissions: RenderSubmissionItem[] = [];
  private readonly scratchVec = new Vector3();
  private readonly scratchScale = new Vector3();
  private readonly scratchRot = new Quaternion();

  private _stats: VfxManagerStats = {
    activeInstances: 0,
    activeParticles: 0,
    emittedDecals: 0,
    emittedFogVolumes: 0,
    emittedDistortions: 0,
    emittedBeamVertices: 0,
  };

  /** Upload shared lightweight proxy meshes onto `renderer` so distortion & portal tracks render directly. */
  public bindRenderer(renderer: ForwardRenderer): void {
    if (!this.proxySphereMesh) {
      this.proxySphereMesh = renderer.uploadMesh(
        createSphereGeometry({
          id: '__ure_vfx_proxy_sphere__',
          radius: 1.0,
          widthSegments: 24,
          heightSegments: 16,
        }),
      );
    }
    if (!this.portalQuadMesh) {
      this.portalQuadMesh = renderer.uploadMesh(createVerticalPortalQuad());
    }
    if (!this.iceShardMesh) {
      this.iceShardMesh = renderer.uploadMesh(createIceShardMesh());
    }
  }

  public spawn(recipe: VfxEffectRecipe, options: VfxSpawnOptions): VfxInstanceHandle {
    const id = this.nextId++;
    const seed = options.seed ?? id * 7919 + 17;
    const rng = new SeededRandom(seed);
    const position = new Vector3(options.position.x, options.position.y, options.position.z);
    const targetPosition = options.targetPosition
      ? new Vector3(options.targetPosition.x, options.targetPosition.y, options.targetPosition.z)
      : null;
    const rotation = options.rotation ? new Quaternion().copy(options.rotation) : new Quaternion();
    const scale = Math.max(0.05, options.scale ?? 1.0);
    const loop = options.loop ?? Boolean(recipe.loop);

    const particlesByTrack = new Map<number, ParticleState[]>();
    const shardsByTrack = new Map<number, ShardInstanceState[]>();
    const shardMaterials = new Map<number, Material>();
    const shardMatrices = new Map<number, Matrix4[]>();
    const distortionMaterials = new Map<number, Material>();
    const portalMaterials = new Map<number, Material>();
    const worldMatrices = new Map<number, Matrix4>();

    for (let ti = 0; ti < recipe.tracks.length; ti++) {
      const tr = recipe.tracks[ti];
      if (!tr) continue;
      if (tr.kind === 'particles') {
        const list: ParticleState[] = [];
        for (let p = 0; p < tr.count; p++) list.push(initVfxParticle(tr, rng, loop));
        particlesByTrack.set(ti, list);
      } else if (tr.kind === 'shards') {
        shardsByTrack.set(ti, initVfxShards(tr, rng));
        shardMaterials.set(ti, createVfxShardMaterial(id, ti, tr));
        shardMatrices.set(ti, []);
      } else if (tr.kind === 'distortion') {
        distortionMaterials.set(ti, createVfxDistortionMaterial(id, ti, tr));
        worldMatrices.set(ti, new Matrix4());
      } else if (tr.kind === 'portal-disc') {
        portalMaterials.set(ti, createVfxPortalMaterial(id, ti, tr));
        worldMatrices.set(ti, new Matrix4());
      }
    }

    this.instances.set(id, {
      id,
      recipe,
      position,
      targetPosition,
      rotation,
      scale,
      loop,
      seed,
      age: 0,
      stopping: false,
      particlesByTrack,
      shardsByTrack,
      shardMaterials,
      shardMatrices,
      distortionMaterials,
      portalMaterials,
      worldMatrices,
    });
    return { id, recipeId: recipe.id };
  }

  public setTargetPosition(handle: VfxInstanceHandle, target: Vec3Like): void {
    const inst = this.instances.get(handle.id);
    if (inst?.targetPosition) {
      inst.targetPosition.set(target.x, target.y, target.z);
    }
  }

  public stop(handle: VfxInstanceHandle): void {
    const inst = this.instances.get(handle.id);
    if (inst) inst.stopping = true;
  }

  public kill(handle: VfxInstanceHandle): void {
    this.instances.delete(handle.id);
  }

  public clear(): void {
    this.instances.clear();
  }

  public get activeCount(): number {
    return this.instances.size;
  }

  public get stats(): Readonly<VfxManagerStats> {
    return this._stats;
  }

  public update(deltaTime: number): void {
    const dt = Math.max(0, Math.min(0.1, deltaTime));
    this.elapsed += dt;

    const toDelete: number[] = [];
    for (const [id, inst] of this.instances) {
      inst.age += dt;
      if ((!inst.loop || inst.stopping) && inst.age >= inst.recipe.duration) {
        toDelete.push(id);
        continue;
      }
      for (const [ti, list] of inst.particlesByTrack) {
        const tr = inst.recipe.tracks[ti];
        if (tr && tr.kind === 'particles') {
          stepVfxParticleTrack(list, tr, dt, inst.loop, inst.stopping, this.elapsed);
        }
      }
    }

    for (let i = 0; i < toDelete.length; i++) {
      const id = toDelete[i];
      if (id !== undefined) this.instances.delete(id);
    }
  }

  public collectOutputs(): VfxFrameOutputs {
    this.outDecals.length = 0;
    this.outBillboards.length = 0;
    this.outRibbons.length = 0;
    this.outFogVolumes.length = 0;
    this.outSubmissions.length = 0;
    for (let b = 0; b < this.buckets.length; b++) {
      const bucket = this.buckets[b];
      if (bucket) bucket.count = 0;
    }

    let lineVerts = 0;
    let ribbonVerts = 0;
    let distCount = 0;
    const addBucket = this.buckets[0];
    const elecBucket = this.buckets[6];

    for (const inst of this.instances.values()) {
      const cycleAge = inst.loop ? inst.age % Math.max(0.05, inst.recipe.duration) : inst.age;

      for (let ti = 0; ti < inst.recipe.tracks.length; ti++) {
        const tr = inst.recipe.tracks[ti];
        if (!tr) continue;
        const start = tr.startTime ?? 0;
        const dur = tr.duration ?? inst.recipe.duration;
        const localAge = (inst.loop ? cycleAge : inst.age) - start;
        if (localAge < 0 || (!inst.loop && localAge > dur)) continue;
        const normT = clamp(localAge / Math.max(0.05, dur), 0, 1);

        if (tr.kind === 'decal') {
          this.outDecals.push(
            buildVfxDecalDesc(
              inst.id,
              ti,
              tr,
              inst.position,
              inst.scale,
              this.elapsed,
              inst.loop,
              localAge,
              dur,
            ),
          );
        } else if (tr.kind === 'local-fog') {
          this.outFogVolumes.push(
            buildVfxLocalFog(inst.id, ti, tr, inst.position, inst.scale, normT, inst.loop),
          );
        } else if (tr.kind === 'distortion' && this.proxySphereMesh) {
          const mat = inst.distortionMaterials.get(ti);
          const worldMat = inst.worldMatrices.get(ti);
          if (!mat || !worldMat) continue;
          this.outSubmissions.push(
            buildVfxDistortionSubmission(
              this.proxySphereMesh,
              mat,
              worldMat,
              tr,
              inst.position,
              inst.scale,
              normT,
              inst.loop,
              this.elapsed,
              this.scratchVec,
              this.scratchRot,
              this.scratchScale,
            ),
          );
          distCount++;
        } else if (tr.kind === 'portal-disc' && this.portalQuadMesh) {
          const mat = inst.portalMaterials.get(ti);
          const worldMat = inst.worldMatrices.get(ti);
          if (!mat || !worldMat) continue;
          this.outSubmissions.push(
            buildVfxPortalSubmission(
              this.portalQuadMesh,
              mat,
              worldMat,
              tr,
              inst.position,
              inst.rotation,
              inst.scale,
              inst.age,
              normT,
              inst.loop,
              this.elapsed,
              this.scratchVec,
              this.scratchScale,
            ),
          );
        } else if (tr.kind === 'energy-beam') {
          const sOff = tr.startOffset ?? { x: 0, y: 0, z: 0 };
          const eOff = tr.endOffset ?? { x: 4, y: 0, z: 0 };
          const startPos = {
            x: inst.position.x + sOff.x * inst.scale,
            y: inst.position.y + sOff.y * inst.scale,
            z: inst.position.z + sOff.z * inst.scale,
          };
          const endPos = inst.targetPosition ?? {
            x: inst.position.x + eOff.x * inst.scale,
            y: inst.position.y + eOff.y * inst.scale,
            z: inst.position.z + eOff.z * inst.scale,
          };
          const env = inst.loop ? 1 : Math.sin(normT * Math.PI);
          const nodeBucket = elecBucket ?? addBucket;
          if (nodeBucket) {
            const res = emitEnergyBeamGeometry(
              {
                start: startPos,
                end: endPos,
                segments: tr.segments ?? 14,
                strands: tr.strands ?? 2,
                jitterAmplitude: (tr.jitterAmplitude ?? 0.24) * inst.scale,
                time: this.elapsed,
                seed: inst.seed + ti * 31,
                coreColor: tr.coreColor,
                glowColor: tr.glowColor,
                sparkSize: (tr.sparkSize ?? 0.22) * inst.scale,
                intensityScale: env,
              },
              this.beamLineData,
              lineVerts,
              MAX_BEAM_LINE_VERTICES,
              nodeBucket.data,
              nodeBucket.count,
              nodeBucket.data.length / 12,
            );
            lineVerts = res.lineVertexCount;
            nodeBucket.count = res.billboardCount;
          }
          const ribHalfW = (tr.ribbonWidth ?? 0.14) * inst.scale;
          if (ribHalfW > 0.001) {
            ribbonVerts = emitFractalLightningRibbons(
              startPos,
              endPos,
              tr.segments ?? 16,
              tr.strands ?? 2,
              tr.forks ?? 2,
              (tr.jitterAmplitude ?? 0.34) * inst.scale,
              ribHalfW,
              this.elapsed,
              inst.seed + ti * 31,
              tr.coreColor,
              tr.glowColor,
              env,
              this.ribbonData,
              ribbonVerts,
              MAX_RIBBON_VERTICES,
            );
          }
        } else if (tr.kind === 'shards' && this.iceShardMesh) {
          const shards = inst.shardsByTrack.get(ti);
          const mat = inst.shardMaterials.get(ti);
          const mats = inst.shardMatrices.get(ti);
          if (shards && mat && mats) {
            appendVfxShardSubmissions(
              this.iceShardMesh,
              mat,
              shards,
              mats,
              tr,
              inst.position,
              inst.scale,
              localAge,
              dur,
              this.outSubmissions,
              this.scratchVec,
              this.scratchRot,
              this.scratchScale,
            );
          }
        } else if (tr.kind === 'particles') {
          const list = inst.particlesByTrack.get(ti);
          if (list) emitParticleTrackToBuckets(this.buckets, list, tr, inst.position, inst.scale);
        }
      }
    }

    const totalParticles = flushVfxParticleBuckets(this.buckets, this.elapsed, this.outBillboards);
    const ribbonBatch = createVfxRibbonBatch(this.ribbonData, ribbonVerts, this.elapsed);
    if (ribbonBatch) this.outRibbons.push(ribbonBatch);

    const beamLines: VfxFrameOutputs['beamLines'] =
      lineVerts >= 2
        ? { vertices: this.beamLineData, vertexCount: lineVerts, depthTest: true }
        : null;

    this._stats = {
      activeInstances: this.instances.size,
      activeParticles: totalParticles,
      emittedDecals: this.outDecals.length,
      emittedFogVolumes: this.outFogVolumes.length,
      emittedDistortions: distCount,
      emittedBeamVertices: lineVerts,
    };

    return {
      decals: this.outDecals,
      billboards: this.outBillboards,
      ribbons: this.outRibbons,
      fogVolumes: this.outFogVolumes,
      submissions: this.outSubmissions,
      beamLines,
    };
  }
}
