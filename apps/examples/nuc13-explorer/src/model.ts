import { type MeshBVH, buildMeshBVH, intersectMeshBVH, intersectMeshRay } from '@ure/geometry';
import { AABB, Color, Matrix4, Ray, Vector3 } from '@ure/math';
import {
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  type Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type ScenePickHit,
  packMeshInstance,
} from '@ure/renderer-core';
import { PART_BY_ID, PARTS, type PartDef } from './data';
import {
  D,
  type GeoNode,
  H,
  W,
  addChild,
  createNode,
  traverseNodes,
  updateNodeMatrices,
} from './geo';
import type { MaterialPalette } from './materials';
import { buildBackplane, buildComputeElement } from './parts/board';
import { buildChassis } from './parts/chassis';
import { buildGPU } from './parts/gpu';
import {
  FAN_BOTTOM,
  FAN_TOP,
  buildAntennas,
  buildCables,
  buildCaseFan,
  buildDriveCage,
  buildPSU,
} from './parts/power';

const MOVE_TIME = 0.85;
const EPS = 0.1;
const HL = new Color(0.028, 0.262, 1.0, 1.0); // linear #2f8cff

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface PathSegment {
  readonly a: readonly [number, number, number];
  readonly b: readonly [number, number, number];
  readonly len: number;
}

interface PathInfo {
  readonly segs: readonly PathSegment[];
  readonly total: number;
}

function pathInfo(out?: readonly (readonly [number, number, number])[]): PathInfo {
  if (!out || out.length === 0) return { segs: [], total: 0 };
  const segs: PathSegment[] = [];
  let total = 0;
  let prev: readonly [number, number, number] = [0, 0, 0];
  for (const p of out) {
    const len = Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    segs.push({ a: prev, b: p, len });
    total += len;
    prev = p;
  }
  return { segs, total };
}

export function pathAt(info: PathInfo, s: number, out: Vector3): Vector3 {
  if (!info.total) return out.set(0, 0, 0);
  let d = Math.min(1, Math.max(0, s)) * info.total;
  for (let i = 0; i < info.segs.length; i++) {
    const sg = info.segs[i];
    if (!sg) continue;
    if (d <= sg.len || i === info.segs.length - 1) {
      const t = sg.len > 0 ? Math.min(1, d / sg.len) : 1;
      return out.set(
        sg.a[0] + (sg.b[0] - sg.a[0]) * t,
        sg.a[1] + (sg.b[1] - sg.a[1]) * t,
        sg.a[2] + (sg.b[2] - sg.a[2]) * t,
      );
    }
    d -= sg.len;
  }
  return out.set(0, 0, 0);
}

interface MeshEntry {
  readonly node: GeoNode;
  readonly handle: MeshHandle;
  readonly bvh: MeshBVH | null;
  readonly baseMat: Material;
  currentMat: Material;
  routeFade: number;
  override?: Material;
  lastTr?: boolean;
}

interface InstancedEntry {
  readonly node: GeoNode;
  readonly id: string;
  readonly handle: MeshHandle;
  readonly baseMat: Material;
  currentMat: Material;
  readonly localMatrices: readonly Matrix4[];
  readonly instanceData: Float32Array;
  readonly lastWorld: Float32Array;
  hasSynced: boolean;
  version: number;
  readonly batch: InstancedMeshBatch;
}

export interface PartState {
  readonly id: string;
  readonly def: PartDef;
  readonly obj: GeoNode;
  readonly info: PathInfo;
  s: number;
  gs: number;
  x: number;
  gx: number;
  alpha: number;
  ga: number;
  hl: number;
  gh: number;
  readonly off: Vector3;
  readonly own: Vector3;
  readonly meshes: MeshEntry[];
  readonly instanced: InstancedEntry[];
  readonly overrides: Map<Material, Material>;
  readonly perMesh: boolean;
  lookKey: number;
}

export type MeshUploader = (node: GeoNode) => MeshHandle;

/**
 * Pure simulation & assembly model (runs identically in browser and headless Node tests).
 * GPU upload is injected via optional `uploader`; omit it for headless physics/collision tests.
 */
export class Model {
  public readonly root: GeoNode;
  public readonly parts = new Map<string, PartState>();
  public readonly rotors: GeoNode[] = [];
  public readonly requiredBy = new Map<string, string[]>();
  public explode = false;
  public xray = false;
  public isolate: Set<string> | null = null;
  public selected: string | null = null;
  public hover: string | null = null;
  public lift = 0;

  private readonly tmpMat = new Matrix4();
  private readonly tmpInv = new Matrix4();
  private readonly tmpBox = new AABB();
  private readonly tmpBoxMin = new Vector3();
  private readonly tmpBoxMax = new Vector3();
  private readonly tmpRay = new Ray();
  private readonly tmpOrigin = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpRotEnd = new Vector3();
  private overrideSeq = 1;
  private readonly hasUploader: boolean;
  private meshCountCached = 0;
  private finCountCached = 0;

  public constructor(M: MaterialPalette, uploader?: MeshUploader) {
    this.hasUploader = Boolean(uploader);
    this.root = createNode('root');
    // Root translates mirrored model mm coords `(-x, y, z)` to world origin-centered space `(W/2 - x, y - H/2, z - D/2)`
    this.root.position = [W * 0.5, -H * 0.5, -D * 0.5];

    const ch = buildChassis(M);
    const ce = buildComputeElement(M);
    const gpu = buildGPU(M);
    const psu = buildPSU(M);
    const f1 = buildCaseFan(M, FAN_TOP);
    const f2 = buildCaseFan(M, FAN_BOTTOM);

    const objFor: Readonly<Record<string, GeoNode>> = {
      ...ch,
      backplane: buildBackplane(M),
      ceBoard: ce.ceBoard,
      ceCooler: ce.ceCooler,
      gpuBoard: gpu.gpuBoard,
      gpuCooler: gpu.gpuCooler,
      psu: psu.psu,
      fanTop: f1.fan,
      fanBottom: f2.fan,
      driveCage: buildDriveCage(M),
      cables: buildCables(M),
      antennas: buildAntennas(M),
    };
    this.rotors.push(ce.ceFan, ...gpu.gpuFans, psu.psuFan, f1.fanRotor, f2.fanRotor);

    for (const def of PARTS) {
      const obj = objFor[def.id];
      if (!obj) throw new Error(`missing geometry for part ${def.id}`);
      obj.partId = def.id;
      addChild(this.root, obj);

      const meshes: MeshEntry[] = [];
      const instanced: InstancedEntry[] = [];
      traverseNodes(obj, (node) => {
        if (node.mesh) {
          this.meshCountCached++;
          const handle = uploader
            ? uploader(node)
            : ({
                id: node.id,
                primitiveCount: 1,
                triangleCount: node.mesh.primitive.triangleCount,
                vertexCount: node.mesh.primitive.vertexCount,
              } as MeshHandle);
          meshes.push({
            node,
            handle,
            bvh: buildMeshBVH(node.mesh.primitive),
            baseMat: node.mesh.material,
            currentMat: node.mesh.material,
            routeFade: 1,
          });
        }
        if (node.instanced) {
          const count = node.instanced.localMatrices.length;
          if (count > 20) this.finCountCached += count;
          const handle = uploader
            ? uploader(node)
            : ({
                id: node.instanced.id,
                primitiveCount: 1,
                triangleCount: node.instanced.primitive.triangleCount,
                vertexCount: node.instanced.primitive.vertexCount,
              } as MeshHandle);
          const data = new Float32Array(count * MESH_INSTANCE_FLOATS);
          const batch: InstancedMeshBatch = {
            id: node.instanced.id,
            mesh: handle,
            material: node.instanced.material,
            instanceData: data,
            instanceCount: count,
            castShadow: node.instanced.castShadow,
            version: 1,
          };
          instanced.push({
            node,
            id: node.instanced.id,
            handle,
            baseMat: node.instanced.material,
            currentMat: node.instanced.material,
            localMatrices: node.instanced.localMatrices,
            instanceData: data,
            lastWorld: new Float32Array(16),
            hasSynced: false,
            version: 1,
            batch,
          });
        }
      });

      this.parts.set(def.id, {
        id: def.id,
        def,
        obj,
        info: pathInfo(def.out),
        s: 0,
        gs: 0,
        x: 0,
        gx: 0,
        alpha: 1,
        ga: 1,
        hl: 0,
        gh: 0,
        off: new Vector3(),
        own: new Vector3(),
        meshes,
        instanced,
        overrides: new Map(),
        perMesh: def.id === 'cables',
        lookKey: 0,
      });
    }

    for (const def of PARTS) {
      for (const r of def.requires ?? []) {
        let list = this.requiredBy.get(r);
        if (!list) {
          list = [];
          this.requiredBy.set(r, list);
        }
        list.push(def.id);
      }
    }
    this.applyAll();
  }

  public get meshCount(): number {
    return this.meshCountCached;
  }

  public get finCount(): number {
    return this.finCountCached;
  }

  public setOut(ids: readonly string[]): void {
    const set = new Set(ids);
    for (const p of this.parts.values()) p.gs = set.has(p.id) ? 1 : 0;
  }

  public setExplode(on: boolean): void {
    this.explode = on;
    for (const p of this.parts.values()) p.gx = on && p.def.explode ? 1 : 0;
  }

  public setIsolate(ids: readonly string[] | null): void {
    this.isolate = ids && ids.length ? new Set(ids) : null;
  }

  public setSelected(id: string | null): void {
    this.selected = id || null;
    for (const p of this.parts.values()) p.gh = p.id === this.selected ? 1 : 0;
  }

  public setHover(id: string | null): void {
    if (this.hover === id) return;
    this.hover = id || null;
    for (const p of this.parts.values()) {
      p.gh = p.id === this.selected ? 1 : p.id === this.hover ? 0.55 : 0;
    }
  }

  public setXray(on: boolean): void {
    this.xray = on;
  }

  public get busy(): boolean {
    for (const p of this.parts.values()) {
      if (
        Math.abs(p.s - p.gs) > 1e-4 ||
        Math.abs(p.x - p.gx) > 1e-4 ||
        Math.abs(p.alpha - p.ga) > 1e-3
      ) {
        return true;
      }
    }
    return false;
  }

  public update(dt: number): void {
    for (const p of this.parts.values()) {
      const d = p.gs - p.s;
      if (Math.abs(d) >= 1e-4) {
        const out = d > 0;
        const ok = out
          ? (p.def.requires ?? []).every((id) => (this.parts.get(id)?.s ?? 1) >= 0.999)
          : (this.requiredBy.get(p.id) ?? []).every((id) => (this.parts.get(id)?.s ?? 0) <= 0.001);
        if (ok) {
          p.s = Math.min(1, Math.max(0, p.s + (out ? 1 : -1) * (dt / MOVE_TIME)));
        }
      }
      const dx = p.gx - p.x;
      if (Math.abs(dx) >= 1e-4) {
        p.x = Math.min(1, Math.max(0, p.x + Math.sign(dx) * (dt / 1.1)));
      }
    }
    this.applyAll(dt);
  }

  public updateCables(): void {
    const p = this.parts.get('cables');
    if (!p) return;
    for (const m of p.meshes) {
      const links = m.node.mesh?.route?.links ?? [];
      let f = 1;
      for (const id of links) {
        const q = this.parts.get(id);
        if (q) f = Math.min(f, 1 - smooth(0, 0.25, q.s));
      }
      m.routeFade = f;
      m.node.visible = f > 0.02;
    }
  }

  public applyAll(dt: number = 1 / 60): void {
    const ka = 1 - Math.exp(-dt * 14);
    const kh = 1 - Math.exp(-dt * 16);
    let lift = 0;

    for (const p of this.parts.values()) {
      pathAt(p.info, p.s, p.own);
      if (p.def.explode) {
        p.own.x += p.def.explode[0] * p.x;
        p.own.y += p.def.explode[1] * p.x;
        p.own.z += p.def.explode[2] * p.x;
      }
      const par = p.def.parent ? this.parts.get(p.def.parent) : null;
      if (par) p.off.set(par.own.x + p.own.x, par.own.y + p.own.y, par.own.z + p.own.z);
      else p.off.copy(p.own);

      // Negate X offset because model space is X-mirrored into right-handed world-local coordinates
      p.obj.position = [-p.off.x, p.off.y, p.off.z];

      let a = 1;
      if (p.def.shell && !this.explode) a = Math.min(a, 1 - smooth(0.7, 1, p.s));
      if (this.isolate && !this.isolate.has(p.id)) a = 0;
      if (this.xray && (p.def.cat === 'shell' || p.def.cat === 'frame') && p.id !== this.selected) {
        a = Math.min(a, 0.14);
      }
      p.ga = a;
      p.alpha += (p.ga - p.alpha) * ka;
      if (Math.abs(p.alpha - p.ga) < 0.004) p.alpha = p.ga;
      p.hl += (p.gh - p.hl) * kh;
      if (Math.abs(p.hl - p.gh) < 0.004) p.hl = p.gh;

      this.applyLook(p);
      if (p.id === 'bottom') lift = Math.max(lift, p.s * 95);
      if (p.def.explode) lift = Math.max(lift, p.x * 95);
    }
    this.lift = lift;
    updateNodeMatrices(this.root);
    if (this.hasUploader) this.syncInstanceMatrices();
  }

  private getOverride(p: PartState, entry: { baseMat: Material; override?: Material }): Material {
    if (p.perMesh) {
      if (!entry.override) {
        entry.override = entry.baseMat.clone(`${entry.baseMat.id}__ov_${this.overrideSeq++}`);
      }
      return entry.override;
    }
    let c = p.overrides.get(entry.baseMat);
    if (!c) {
      c = entry.baseMat.clone(`${entry.baseMat.id}__ov_${this.overrideSeq++}`);
      p.overrides.set(entry.baseMat, c);
    }
    return c;
  }

  private applyLook(p: PartState): void {
    const need = p.alpha < 0.999 || p.hl > 0.001;
    const key = need ? 1 : 0;
    if (p.lookKey !== key) {
      p.lookKey = key;
      for (const m of p.meshes) {
        m.currentMat = need ? this.getOverride(p, m) : m.baseMat;
      }
      for (const inst of p.instanced) {
        inst.currentMat = need ? this.getOverride(p, inst) : inst.baseMat;
      }
    }
    if (need) {
      const hlAmt = Math.min(1, p.hl) * 0.3;
      const updateMat = (base: Material, mat: Material, a: number): void => {
        const tr = a < 0.999;
        mat.alphaMode = tr ? 'blend' : base.alphaMode;
        mat.depthWrite = tr ? a > 0.5 : base.depthWrite;
        mat.castShadow = tr ? false : base.castShadow;
        mat.baseColor.a = base.baseColor.a * a;
        mat.emissiveColor.set(
          base.emissiveColor.r + (HL.r - base.emissiveColor.r) * hlAmt,
          base.emissiveColor.g + (HL.g - base.emissiveColor.g) * hlAmt,
          base.emissiveColor.b + (HL.b - base.emissiveColor.b) * hlAmt,
          1,
        );
      };
      for (const m of p.meshes) {
        const a = p.perMesh ? p.alpha * m.routeFade : p.alpha;
        updateMat(m.baseMat, m.currentMat, a);
      }
      for (const inst of p.instanced) {
        updateMat(inst.baseMat, inst.currentMat, p.alpha);
      }
    }
    p.obj.visible = p.alpha > 0.01;
  }

  private syncInstanceMatrices(): void {
    for (const p of this.parts.values()) {
      for (const inst of p.instanced) {
        const baseWorld = inst.node.worldMatrix;
        const elems = baseWorld.elements;
        let dirty = !inst.hasSynced;
        if (!dirty) {
          for (let k = 0; k < 16; k++) {
            if (inst.lastWorld[k] !== elems[k]) {
              dirty = true;
              break;
            }
          }
        }
        if (dirty) {
          inst.lastWorld.set(elems);
          inst.hasSynced = true;
          for (let i = 0; i < inst.localMatrices.length; i++) {
            const lm = inst.localMatrices[i];
            if (!lm) continue;
            this.tmpMat.multiplyMatrices(baseWorld, lm);
            packMeshInstance(inst.instanceData, i, this.tmpMat);
          }
          inst.version++;
          inst.batch.version = inst.version;
        }
        inst.batch.material = inst.currentMat;
      }
    }
  }

  public collectSubmissions(
    outItems: RenderSubmissionItem[],
    outInstanced: InstancedMeshBatch[],
    minAlpha: number = 0,
  ): void {
    outItems.length = 0;
    outInstanced.length = 0;
    for (const p of this.parts.values()) {
      if (!p.obj.visible || p.alpha < minAlpha) continue;
      for (const m of p.meshes) {
        if (!m.node.visible) continue;
        outItems.push({
          mesh: m.handle,
          material: m.currentMat,
          worldMatrix: m.node.worldMatrix,
          castShadow: m.currentMat.castShadow,
        });
      }
      for (const inst of p.instanced) {
        if (!inst.node.visible) continue;
        outInstanced.push(inst.batch);
      }
    }
  }

  /** Resolve a session-level pick hit to the owning NUC13 part id. */
  public partForPick(hit: Pick<ScenePickHit, 'mesh' | 'batchId' | 'instanceIndex'>): string | null {
    for (const p of this.parts.values()) {
      if (!p.obj.visible || p.alpha <= 0.3) continue;
      if (hit.batchId !== null) {
        for (const inst of p.instanced) {
          if (inst.batch.id === hit.batchId) return p.id;
        }
        continue;
      }
      for (const m of p.meshes) {
        if (m.handle.id === hit.mesh.id) return p.id;
      }
    }
    return null;
  }

  /** Broadphase AABB + exact triangle ray-cast against all visible solid parts. */
  public pick(worldRay: Ray): string | null {
    let bestT = Infinity;
    let bestId: string | null = null;

    for (const p of this.parts.values()) {
      if (!p.obj.visible || p.alpha <= 0.3) continue;
      const wb = this.worldBox(p);
      if (!wb) continue;
      // Convert model mm AABB `[x0,y0,z0,x1,y1,z1]` into world space `(-x + W/2, y - H/2, z - D/2)`
      this.tmpBox.set(
        this.tmpBoxMin.set(W * 0.5 - wb[3], wb[1] - H * 0.5, wb[2] - D * 0.5),
        this.tmpBoxMax.set(W * 0.5 - wb[0], wb[4] - H * 0.5, wb[5] - D * 0.5),
      );
      if (worldRay.intersectAABB(this.tmpBox) === null) continue;

      for (const m of p.meshes) {
        if (!m.node.visible || !m.node.mesh) continue;
        this.tmpInv.copy(m.node.worldMatrix);
        if (!this.tmpInv.invert()) continue;
        this.tmpInv.transformPoint(worldRay.origin, this.tmpOrigin);
        this.tmpRotEnd.set(
          worldRay.origin.x + worldRay.direction.x,
          worldRay.origin.y + worldRay.direction.y,
          worldRay.origin.z + worldRay.direction.z,
        );
        this.tmpInv.transformPoint(this.tmpRotEnd, this.tmpDir);
        this.tmpDir.x -= this.tmpOrigin.x;
        this.tmpDir.y -= this.tmpOrigin.y;
        this.tmpDir.z -= this.tmpOrigin.z;
        const len = Math.hypot(this.tmpDir.x, this.tmpDir.y, this.tmpDir.z);
        if (len < 1e-8) continue;
        this.tmpDir.scale(1 / len);
        this.tmpRay.set(this.tmpOrigin, this.tmpDir);
        const hit = m.bvh
          ? intersectMeshBVH(m.bvh, this.tmpRay, true)
          : intersectMeshRay(m.node.mesh.primitive, this.tmpRay, true);
        if (hit) {
          const worldT = hit.distance / len;
          if (worldT < bestT) {
            bestT = worldT;
            bestId = p.id;
          }
        }
      }

      // Check instanced fins/screws via their world AABB fallback so fans/coolers stay easy to select
      for (const inst of p.instanced) {
        if (!inst.node.visible || !inst.node.instanced) continue;
        const hitT = worldRay.intersectAABB(this.tmpBox);
        if (hitT !== null && hitT < bestT && p.meshes.length === 0) {
          bestT = hitT;
          bestId = p.id;
        }
      }
    }
    return bestId;
  }

  public worldBox(p: PartState): [number, number, number, number, number, number] | null {
    let b: [number, number, number, number, number, number] | null = null;
    for (const bx of p.def.boxes) {
      const x0 = bx[0] + p.off.x;
      const x1 = bx[1] + p.off.x;
      const y0 = bx[2] + p.off.y;
      const y1 = bx[3] + p.off.y;
      const z0 = bx[4] + p.off.z;
      const z1 = bx[5] + p.off.z;
      if (!b) b = [x0, y0, z0, x1, y1, z1];
      else {
        b[0] = Math.min(b[0], x0);
        b[1] = Math.min(b[1], y0);
        b[2] = Math.min(b[2], z0);
        b[3] = Math.max(b[3], x1);
        b[4] = Math.max(b[4], y1);
        b[5] = Math.max(b[5], z1);
      }
    }
    return b;
  }

  public collisions(): { a: string; b: string; depth: number }[] {
    const solid = [...this.parts.values()].filter(
      (p) => p.alpha > 0.5 && p.def.boxes.length > 0 && !p.def.ghost,
    );
    const out: { a: string; b: string; depth: number }[] = [];
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const A = solid[i];
        const B = solid[j];
        if (!A || !B) continue;
        if (A.off.distanceToSq(B.off) < 1e-6) continue;
        let worst = 0;
        for (const ba of A.def.boxes) {
          for (const bb of B.def.boxes) {
            const dx =
              Math.min(ba[1] + A.off.x, bb[1] + B.off.x) -
              Math.max(ba[0] + A.off.x, bb[0] + B.off.x);
            if (dx <= EPS) continue;
            const dy =
              Math.min(ba[3] + A.off.y, bb[3] + B.off.y) -
              Math.max(ba[2] + A.off.y, bb[2] + B.off.y);
            if (dy <= EPS) continue;
            const dz =
              Math.min(ba[5] + A.off.z, bb[5] + B.off.z) -
              Math.max(ba[4] + A.off.z, bb[4] + B.off.z);
            if (dz <= EPS) continue;
            worst = Math.max(worst, Math.min(dx, dy, dz));
          }
        }
        if (worst > EPS) out.push({ a: A.id, b: B.id, depth: +worst.toFixed(2) });
      }
    }
    return out;
  }

  public snapshot(): Record<string, { s: number; x: number; alpha: number; off: number[] }> {
    const o: Record<string, { s: number; x: number; alpha: number; off: number[] }> = {};
    for (const p of this.parts.values()) {
      o[p.id] = {
        s: +p.s.toFixed(4),
        x: +p.x.toFixed(4),
        alpha: +p.alpha.toFixed(3),
        off: [+p.off.x.toFixed(2), +p.off.y.toFixed(2), +p.off.z.toFixed(2)],
      };
    }
    return o;
  }
}

export { PART_BY_ID };
