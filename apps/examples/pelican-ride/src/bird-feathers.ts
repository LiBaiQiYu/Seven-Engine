import { Matrix4 } from '@ure/math';
import { type FeatherAnchor, buildAnchors, buildFeatherMesh } from './feather-anchors';
import type { FeatherEra } from './feather-regions';
import {
  type ForwardRenderer,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  Material,
  type MeshHandle,
  createSubsurfaceParams,
  packMeshInstance,
} from '@ure/renderer-core';

export type { FeatherEra } from './feather-regions';

export interface FeatherParents {
  readonly torso: Matrix4;
  readonly neck: Matrix4;
  readonly head: Matrix4;
}

/**
 * GPU-instanced soft plumage layer attached to the 3D brass/coast pelicans.
 * Uses the engine's PBR subsurface translucency on one instanced draw call.
 */
export class BirdFeathers {
  public readonly meshId: string;
  public readonly material: Material;
  private readonly anchors: readonly FeatherAnchor[];
  private readonly data: Float32Array;
  private readonly batchId: string;
  private readonly tmpLocal = new Matrix4();
  private readonly tmpWorld = new Matrix4();
  private meshHandle: MeshHandle;
  private batch: InstancedMeshBatch;
  private version = 1;

  public constructor(renderer: ForwardRenderer, era: FeatherEra, density: number = 3) {
    this.meshId = `${era}-feathers-mesh`;
    this.batchId = `${era}-feathers`;
    this.material = new Material({
      id: `${era}-feathers-material`,
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 0.985, b: 0.955, a: 1 },
      roughness: 0.8,
      metallic: 0,
      doubleSided: true,
      castShadow: false,
      receiveShadow: true,
      subsurface: createSubsurfaceParams({
        strength: era === 'coast' ? 1.0 : 0.95,
        color: { r: 1, g: 0.8, b: 0.64, a: 1 },
        power: 2.4,
        distortion: 0.45,
      }),
    });
    this.meshHandle = renderer.uploadMesh(buildFeatherMesh(this.meshId));
    this.anchors = buildAnchors(era, density);
    this.data = new Float32Array(this.anchors.length * MESH_INSTANCE_FLOATS);
    for (let i = 0; i < this.anchors.length; i++) {
      const base = i * MESH_INSTANCE_FLOATS;
      const anchor = this.anchors[i];
      this.data[base] = 1;
      this.data[base + 5] = 1;
      this.data[base + 10] = 1;
      this.data[base + 15] = 1;
      this.data[base + 16] = anchor?.tintR ?? 1;
      this.data[base + 17] = anchor?.tintG ?? 1;
      this.data[base + 18] = anchor?.tintB ?? 1;
      this.data[base + 19] = 1;
    }
    this.batch = {
      id: this.batchId,
      mesh: this.meshHandle,
      material: this.material,
      instanceData: this.data,
      instanceCount: this.anchors.length,
      castShadow: false,
      version: this.version,
    };
  }

  public get current(): InstancedMeshBatch {
    return this.batch;
  }

  public get count(): number {
    return this.anchors.length;
  }

  public refresh(renderer: ForwardRenderer): void {
    const handle = renderer.getMeshHandle(this.meshId);
    if (!handle) throw Error(`Missing feather mesh ${this.meshId}`);
    this.meshHandle = handle;
    this.version++;
    this.batch = {
      id: this.batchId,
      mesh: this.meshHandle,
      material: this.material,
      instanceData: this.data,
      instanceCount: this.anchors.length,
      castShadow: false,
      version: this.version,
    };
  }

  public pose(parents: FeatherParents, seconds: number, speed: number): void {
    const vigor = Math.max(0.25, Math.min(1.8, speed));
    const local = this.tmpLocal.elements;
    for (let i = 0; i < this.anchors.length; i++) {
      const a = this.anchors[i];
      if (!a) continue;
      const parent = a.parent === 0 ? parents.torso : a.parent === 1 ? parents.neck : parents.head;
      const wave =
        Math.sin(seconds * (3.6 + vigor * 1.3) + a.phase) * (0.05 + 0.07 * vigor) +
        Math.sin(seconds * 9.1 + a.phase * 2.3) * 0.018;
      const theta = wave * a.flutter;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const sx = a.sx * c + a.nx * s;
      const sy = a.sy * c + a.ny * s;
      const sz = a.sz * c + a.nz * s;
      const nx = a.nx * c - a.sx * s;
      const ny = a.ny * c - a.sy * s;
      const nz = a.nz * c - a.sz * s;
      const len = a.length * (1 + 0.015 * Math.sin(seconds * 5.7 + a.phase));
      local[0] = sx * a.width;
      local[1] = sy * a.width;
      local[2] = sz * a.width;
      local[3] = 0;
      local[4] = a.tx * len;
      local[5] = a.ty * len;
      local[6] = a.tz * len;
      local[7] = 0;
      local[8] = nx;
      local[9] = ny;
      local[10] = nz;
      local[11] = 0;
      local[12] = a.px;
      local[13] = a.py;
      local[14] = a.pz;
      local[15] = 1;
      this.tmpWorld.multiplyMatrices(parent, this.tmpLocal);
      packMeshInstance(this.data, i, this.tmpWorld);
      const base = i * MESH_INSTANCE_FLOATS;
      this.data[base + 16] = a.tintR;
      this.data[base + 17] = a.tintG;
      this.data[base + 18] = a.tintB;
      this.data[base + 19] = 1;
    }
    this.version++;
    this.batch.version = this.version;
  }
}
