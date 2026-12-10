import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { type Vec3Like, Vector3, clamp } from '@ure/math';
import {
  type ClothCollider,
  applyClothAerodynamics,
  resolveClothColliders,
  solveClothConstraints,
  syncClothVertexBufferAndNormals,
} from './cloth-solver-kernels';
import type { WindField } from './wind-field';

export type { ClothCollider };
export type ClothPinPreset = 'top-edge' | 'top-corners' | 'left-edge' | 'four-corners' | 'none';
export type ClothOrientation = 'vertical-xy' | 'vertical-zy' | 'horizontal-xz';

export interface ClothOptions {
  readonly id?: string | undefined;
  readonly cols?: number | undefined;
  readonly rows?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly origin?: Vec3Like | undefined;
  readonly orientation?: ClothOrientation | undefined;
  readonly pinPreset?: ClothPinPreset | undefined;
  readonly gravity?: Vec3Like | undefined;
  readonly damping?: number | undefined;
  readonly stiffness?: number | undefined;
  readonly bendStiffness?: number | undefined;
  readonly windDrag?: number | undefined;
  readonly iterations?: number | undefined;
  readonly substeps?: number | undefined;
  readonly floorY?: number | undefined;
}

/**
 * Zero-GC Position-Based Dynamics (PBD / Verlet) Real-Time Cloth Simulator (`@ure/dynamics`, ADR-0023).
 */
export class ClothSimulator {
  public readonly id: string;
  public readonly cols: number;
  public readonly rows: number;
  public readonly vertexCount: number;
  public readonly mesh: Mesh;
  /** Direct reference to the interleaved GPU vertex buffer (`vertexCount * 8` floats). */
  public readonly vertexData: Float32Array;

  public stiffness: number;
  public bendStiffness: number;
  public windDrag: number;
  public damping: number;
  public iterations: number;
  public substeps: number;
  public floorY: number | null;
  public readonly gravity: Vector3;

  private readonly pos: Float32Array;
  private readonly prevPos: Float32Array;
  private readonly acc: Float32Array;
  private readonly invMass: Float32Array;
  private readonly triIndices: Uint16Array | Uint32Array;
  private readonly cA: Uint32Array;
  private readonly cB: Uint32Array;
  private readonly cRest: Float32Array;
  private readonly cIsBend: Uint8Array;
  private readonly constraintCount: number;
  private readonly scratchWind = new Vector3();

  public constructor(options: ClothOptions = {}) {
    this.id = options.id ?? 'ure:cloth';
    this.cols = Math.max(2, Math.floor(options.cols ?? 16));
    this.rows = Math.max(2, Math.floor(options.rows ?? 12));
    const width = Math.max(0.1, options.width ?? 2.4);
    const height = Math.max(0.1, options.height ?? 1.6);
    const origin = options.origin ?? { x: 0, y: 2.5, z: 0 };
    const orient = options.orientation ?? 'vertical-xy';

    this.stiffness = clamp(options.stiffness ?? 0.92, 0.05, 1.0);
    this.bendStiffness = clamp(options.bendStiffness ?? 0.28, 0, 0.85);
    this.windDrag = clamp(options.windDrag ?? 0.95, 0, 4.0);
    this.damping = clamp(options.damping ?? 0.988, 0.85, 0.999);
    this.iterations = Math.max(1, Math.min(16, Math.floor(options.iterations ?? 6)));
    this.substeps = Math.max(1, Math.min(4, Math.floor(options.substeps ?? 2)));
    this.floorY = options.floorY ?? null;
    this.gravity = new Vector3(
      options.gravity?.x ?? 0,
      options.gravity?.y ?? -9.81,
      options.gravity?.z ?? 0,
    );

    const wVerts = this.cols + 1;
    const hVerts = this.rows + 1;
    this.vertexCount = wVerts * hVerts;
    this.pos = new Float32Array(this.vertexCount * 3);
    this.prevPos = new Float32Array(this.vertexCount * 3);
    this.acc = new Float32Array(this.vertexCount * 3);
    this.invMass = new Float32Array(this.vertexCount).fill(1.0);

    const normals = new Float32Array(this.vertexCount * 3);
    const uvs = new Float32Array(this.vertexCount * 2);

    for (let r = 0; r < hVerts; r++) {
      const v = r / this.rows;
      for (let c = 0; c < wVerts; c++) {
        const u = c / this.cols;
        const idx = r * wVerts + c;
        let px = origin.x;
        let py = origin.y;
        let pz = origin.z;
        if (orient === 'vertical-xy') {
          px = origin.x + u * width;
          py = origin.y - v * height;
        } else if (orient === 'vertical-zy') {
          py = origin.y - v * height;
          pz = origin.z + u * width;
        } else {
          px = origin.x + (u - 0.5) * width;
          pz = origin.z + (v - 0.5) * height;
        }
        const o3 = idx * 3;
        this.pos[o3] = this.prevPos[o3] = px;
        this.pos[o3 + 1] = this.prevPos[o3 + 1] = py;
        this.pos[o3 + 2] = this.prevPos[o3 + 2] = pz;
        normals[o3 + 2] = orient === 'horizontal-xz' ? 0 : 1;
        normals[o3 + 1] = orient === 'horizontal-xz' ? 1 : 0;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = 1 - v;
      }
    }

    const idxList: number[] = [];
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const a = r * wVerts + c;
        const b = a + 1;
        const d = a + wVerts;
        const e = d + 1;
        idxList.push(a, d, b, b, d, e);
      }
    }
    this.triIndices = createIndexArray(idxList, this.vertexCount);

    const aArr: number[] = [];
    const bArr: number[] = [];
    const restArr: number[] = [];
    const bendArr: number[] = [];
    const addLink = (i0: number, i1: number, isBend: number): void => {
      const dx = (this.pos[i1 * 3] ?? 0) - (this.pos[i0 * 3] ?? 0);
      const dy = (this.pos[i1 * 3 + 1] ?? 0) - (this.pos[i0 * 3 + 1] ?? 0);
      const dz = (this.pos[i1 * 3 + 2] ?? 0) - (this.pos[i0 * 3 + 2] ?? 0);
      aArr.push(i0);
      bArr.push(i1);
      restArr.push(Math.hypot(dx, dy, dz));
      bendArr.push(isBend);
    };

    for (let r = 0; r < hVerts; r++) {
      for (let c = 0; c < wVerts; c++) {
        const i = r * wVerts + c;
        if (c + 1 < wVerts) addLink(i, i + 1, 0);
        if (r + 1 < hVerts) addLink(i, i + wVerts, 0);
        if (c + 1 < wVerts && r + 1 < hVerts) {
          addLink(i, i + wVerts + 1, 0);
          addLink(i + 1, i + wVerts, 0);
        }
        if (c + 2 < wVerts) addLink(i, i + 2, 1);
        if (r + 2 < hVerts) addLink(i, i + wVerts * 2, 1);
      }
    }
    this.constraintCount = aArr.length;
    this.cA = Uint32Array.from(aArr);
    this.cB = Uint32Array.from(bArr);
    this.cRest = Float32Array.from(restArr);
    this.cIsBend = Uint8Array.from(bendArr);

    this.applyPinPreset(options.pinPreset ?? 'top-edge');

    const vbuf = createInterleavedVertexBuffer(this.pos, normals, uvs);
    this.vertexData = vbuf.data;
    this.mesh = new Mesh(this.id, this.id, [
      new MeshPrimitive({ id: `${this.id}:0`, vertices: vbuf, indices: this.triIndices }),
    ]);
    syncClothVertexBufferAndNormals(this.pos, this.vertexData, this.triIndices, this.vertexCount);
  }

  public getVertexIndex(col: number, row: number): number {
    return clamp(row, 0, this.rows) * (this.cols + 1) + clamp(col, 0, this.cols);
  }

  public pinVertex(col: number, row: number, pinned: boolean = true): void {
    this.invMass[this.getVertexIndex(col, row)] = pinned ? 0 : 1;
  }

  public setPinPosition(col: number, row: number, position: Vec3Like): void {
    const idx = this.getVertexIndex(col, row);
    const o3 = idx * 3;
    this.invMass[idx] = 0;
    this.pos[o3] = this.prevPos[o3] = position.x;
    this.pos[o3 + 1] = this.prevPos[o3 + 1] = position.y;
    this.pos[o3 + 2] = this.prevPos[o3 + 2] = position.z;
  }

  public getVertexPosition(col: number, row: number, out: Vector3): Vector3 {
    const o3 = this.getVertexIndex(col, row) * 3;
    return out.set(this.pos[o3] ?? 0, this.pos[o3 + 1] ?? 0, this.pos[o3 + 2] ?? 0);
  }

  public applyPinPreset(preset: ClothPinPreset): void {
    this.invMass.fill(1.0);
    if (preset === 'top-edge') {
      for (let c = 0; c <= this.cols; c++) this.pinVertex(c, 0, true);
    } else if (preset === 'top-corners') {
      this.pinVertex(0, 0, true);
      this.pinVertex(this.cols, 0, true);
    } else if (preset === 'left-edge') {
      for (let r = 0; r <= this.rows; r++) this.pinVertex(0, r, true);
    } else if (preset === 'four-corners') {
      this.pinVertex(0, 0, true);
      this.pinVertex(this.cols, 0, true);
      this.pinVertex(0, this.rows, true);
      this.pinVertex(this.cols, this.rows, true);
    }
  }

  public step(
    deltaTime: number,
    wind?: WindField | null,
    colliders?: readonly ClothCollider[],
  ): void {
    const dtTotal = clamp(deltaTime, 0, 0.04);
    if (dtTotal <= 1e-6) return;
    const subDt = dtTotal / this.substeps;
    const dt2 = subDt * subDt;

    for (let s = 0; s < this.substeps; s++) {
      const gx = this.gravity.x;
      const gy = this.gravity.y;
      const gz = this.gravity.z;
      for (let i = 0; i < this.vertexCount; i++) {
        const o3 = i * 3;
        this.acc[o3] = gx;
        this.acc[o3 + 1] = gy;
        this.acc[o3 + 2] = gz;
      }
      if (wind && this.windDrag > 1e-4) {
        applyClothAerodynamics(
          this.pos,
          this.prevPos,
          this.acc,
          this.triIndices,
          subDt,
          wind,
          this.windDrag,
          this.scratchWind,
        );
      }

      const damp = this.damping;
      for (let i = 0; i < this.vertexCount; i++) {
        if ((this.invMass[i] ?? 0) <= 0) continue;
        const o3 = i * 3;
        const x = this.pos[o3] ?? 0;
        const y = this.pos[o3 + 1] ?? 0;
        const z = this.pos[o3 + 2] ?? 0;
        const px = this.prevPos[o3] ?? 0;
        const py = this.prevPos[o3 + 1] ?? 0;
        const pz = this.prevPos[o3 + 2] ?? 0;
        this.prevPos[o3] = x;
        this.prevPos[o3 + 1] = y;
        this.prevPos[o3 + 2] = z;
        this.pos[o3] = x + (x - px) * damp + (this.acc[o3] ?? 0) * dt2;
        this.pos[o3 + 1] = y + (y - py) * damp + (this.acc[o3 + 1] ?? 0) * dt2;
        this.pos[o3 + 2] = z + (z - pz) * damp + (this.acc[o3 + 2] ?? 0) * dt2;
      }

      solveClothConstraints(
        this.pos,
        this.invMass,
        this.cA,
        this.cB,
        this.cRest,
        this.cIsBend,
        this.constraintCount,
        this.iterations,
        this.stiffness,
        this.bendStiffness,
      );

      if (colliders && colliders.length > 0) {
        resolveClothColliders(this.pos, this.invMass, this.vertexCount, colliders);
      }
      if (this.floorY !== null) {
        for (let i = 0; i < this.vertexCount; i++) {
          if ((this.invMass[i] ?? 0) > 0 && (this.pos[i * 3 + 1] ?? 0) < this.floorY) {
            this.pos[i * 3 + 1] = this.floorY;
          }
        }
      }
    }

    syncClothVertexBufferAndNormals(this.pos, this.vertexData, this.triIndices, this.vertexCount);
  }
}
