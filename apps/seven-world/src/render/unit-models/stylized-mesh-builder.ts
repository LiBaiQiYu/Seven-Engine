import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3, type Vec3Like } from '@ure/math';
import { swatchUv, type UnitSwatch } from './unit-palette-atlas';

export interface PrismOptions {
  readonly botW: number;
  readonly botD: number;
  readonly topW: number;
  readonly topD: number;
  readonly h: number;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly z?: number | undefined;
  readonly rx?: number | undefined;
  readonly ry?: number | undefined;
  readonly rz?: number | undefined;
  readonly swatch: UnitSwatch;
  readonly bone: number;
  readonly topBone?: number | undefined;
  readonly topBoneWeight?: number | undefined;
}

export interface FacetedCylinderOptions {
  readonly rBot: number;
  readonly rTop: number;
  readonly h: number;
  readonly sides?: number | undefined;
  readonly capBot?: boolean | undefined;
  readonly capTop?: boolean | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly z?: number | undefined;
  readonly rx?: number | undefined;
  readonly ry?: number | undefined;
  readonly rz?: number | undefined;
  readonly sx?: number | undefined;
  readonly sz?: number | undefined;
  readonly swatch: UnitSwatch;
  readonly bone: number;
  readonly topBone?: number | undefined;
  readonly topBoneWeight?: number | undefined;
}

export interface RingOptions {
  readonly radius: number;
  readonly tubeRadius: number;
  readonly radialSegs?: number | undefined;
  readonly tubularSegs?: number | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly z?: number | undefined;
  readonly rx?: number | undefined;
  readonly ry?: number | undefined;
  readonly rz?: number | undefined;
  readonly swatch: UnitSwatch;
  readonly bone: number;
}

/**
 * Pure CPU low-poly stylized character builder producing a single merged skinned or static `Mesh`
 * mapped cleanly into the 4×4 PBR palette atlas (`TEXCOORD_0` only, 100% WebGPU/WebGL2 parity).
 */
export class SkinnedMeshBuilder {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];
  private readonly joints: number[] = [];
  private readonly weights: number[] = [];
  private readonly q = new Quaternion();
  private readonly m = new Matrix4();
  private readonly v = new Vector3();

  private pushVertex(
    lx: number,
    ly: number,
    lz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    boneA: number,
    boneB: number,
    wB: number,
  ): number {
    const e = this.m.elements;
    const wx = (e[0] ?? 1) * lx + (e[4] ?? 0) * ly + (e[8] ?? 0) * lz + (e[12] ?? 0);
    const wy = (e[1] ?? 0) * lx + (e[5] ?? 1) * ly + (e[9] ?? 0) * lz + (e[13] ?? 0);
    const wz = (e[2] ?? 0) * lx + (e[6] ?? 0) * ly + (e[10] ?? 1) * lz + (e[14] ?? 0);

    const wnx = (e[0] ?? 1) * nx + (e[4] ?? 0) * ny + (e[8] ?? 0) * nz;
    const wny = (e[1] ?? 0) * nx + (e[5] ?? 1) * ny + (e[9] ?? 0) * nz;
    const wnz = (e[2] ?? 0) * nx + (e[6] ?? 0) * ny + (e[10] ?? 1) * nz;
    const nl = Math.hypot(wnx, wny, wnz) || 1;

    const index = this.pos.length / 3;
    this.pos.push(wx, wy, wz);
    this.norm.push(wnx / nl, wny / nl, wnz / nl);
    this.uv.push(u, v);

    const wb = Math.max(0, Math.min(1, wB));
    const wa = 1 - wb;
    if (wb > 1e-4 && boneB !== boneA) {
      this.joints.push(boneA, boneB, 0, 0);
      this.weights.push(wa, wb, 0, 0);
    } else {
      this.joints.push(boneA, 0, 0, 0);
      this.weights.push(1, 0, 0, 0);
    }
    return index;
  }

  private setTransform(
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void {
    this.q.fromEuler(rx, ry, rz);
    this.v.set(sx, sy, sz);
    this.m.compose({ x, y, z }, this.q, this.v);
  }

  /** Add a tapered armor/torso/blade prism centered in X/Z, extending from `y = -h/2` to `+h/2`. */
  public addTaperedPrism(opts: PrismOptions): this {
    this.setTransform(
      opts.x ?? 0,
      opts.y ?? 0,
      opts.z ?? 0,
      opts.rx ?? 0,
      opts.ry ?? 0,
      opts.rz ?? 0,
    );
    const bw = opts.botW * 0.5;
    const bd = opts.botD * 0.5;
    const tw = opts.topW * 0.5;
    const td = opts.topD * 0.5;
    const hh = opts.h * 0.5;

    const c: readonly [number, number, number][] = [
      [-bw, -hh, bd],
      [bw, -hh, bd],
      [bw, -hh, -bd],
      [-bw, -hh, -bd],
      [-tw, hh, td],
      [tw, hh, td],
      [tw, hh, -td],
      [-tw, hh, -td],
    ];
    const faces: readonly {
      idx: readonly [number, number, number, number];
      vTop: number;
      vBot: number;
    }[] = [
      { idx: [0, 1, 5, 4], vBot: 0, vTop: 1 }, // +Z front
      { idx: [1, 2, 6, 5], vBot: 0, vTop: 1 }, // +X right
      { idx: [2, 3, 7, 6], vBot: 0, vTop: 1 }, // -Z back
      { idx: [3, 0, 4, 7], vBot: 0, vTop: 1 }, // -X left
      { idx: [4, 5, 6, 7], vBot: 1, vTop: 1 }, // +Y top
      { idx: [3, 2, 1, 0], vBot: 0, vTop: 0 }, // -Y bot
    ];

    const boneB = opts.topBone ?? opts.bone;
    const wTop = opts.topBoneWeight ?? 0;

    for (const f of faces) {
      const p0 = c[f.idx[0]];
      const p1 = c[f.idx[1]];
      const p2 = c[f.idx[2]];
      const p3 = c[f.idx[3]];
      if (!p0 || !p1 || !p2 || !p3) continue;
      const e1x = p1[0] - p0[0];
      const e1y = p1[1] - p0[1];
      const e1z = p1[2] - p0[2];
      const e2x = p2[0] - p0[0];
      const e2y = p2[1] - p0[1];
      const e2z = p2[2] - p0[2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;

      const [u0, v0] = swatchUv(opts.swatch, 0, f.vBot);
      const [u1, v1] = swatchUv(opts.swatch, 1, f.vBot);
      const [u2, v2] = swatchUv(opts.swatch, 1, f.vTop);
      const [u3, v3] = swatchUv(opts.swatch, 0, f.vTop);
      const w0 = f.vBot > 0.5 ? wTop : 0;
      const w2 = f.vTop > 0.5 ? wTop : 0;

      const i0 = this.pushVertex(p0[0], p0[1], p0[2], nx, ny, nz, u0, v0, opts.bone, boneB, w0);
      const i1 = this.pushVertex(p1[0], p1[1], p1[2], nx, ny, nz, u1, v1, opts.bone, boneB, w0);
      const i2 = this.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, u2, v2, opts.bone, boneB, w2);
      const i3 = this.pushVertex(p3[0], p3[1], p3[2], nx, ny, nz, u3, v3, opts.bone, boneB, w2);
      this.idx.push(i0, i1, i2, i0, i2, i3);
    }
    return this;
  }

  /** Add a faceted cylinder/cone/frustum extending from `y = -h/2` to `+h/2`. */
  public addFacetedCylinder(opts: FacetedCylinderOptions): this {
    const sides = Math.max(3, Math.floor(opts.sides ?? 8));
    this.setTransform(
      opts.x ?? 0,
      opts.y ?? 0,
      opts.z ?? 0,
      opts.rx ?? 0,
      opts.ry ?? 0,
      opts.rz ?? 0,
      opts.sx ?? 1,
      1,
      opts.sz ?? 1,
    );
    const hh = opts.h * 0.5;
    const boneB = opts.topBone ?? opts.bone;
    const wTop = opts.topBoneWeight ?? 0;
    const slope = opts.rBot - opts.rTop;
    const sideLen = Math.hypot(opts.h, slope) || 1;
    const nY = slope / sideLen;
    const nR = opts.h / sideLen;

    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const uA = i / sides;
      const uB = (i + 1) / sides;
      const [uv0x, uv0y] = swatchUv(opts.swatch, uA, 0);
      const [uv1x, uv1y] = swatchUv(opts.swatch, uB, 0);
      const [uv2x, uv2y] = swatchUv(opts.swatch, uB, 1);
      const [uv3x, uv3y] = swatchUv(opts.swatch, uA, 1);

      const i0 = this.pushVertex(
        c0 * opts.rBot,
        -hh,
        s0 * opts.rBot,
        c0 * nR,
        nY,
        s0 * nR,
        uv0x,
        uv0y,
        opts.bone,
        boneB,
        0,
      );
      const i1 = this.pushVertex(
        c1 * opts.rBot,
        -hh,
        s1 * opts.rBot,
        c1 * nR,
        nY,
        s1 * nR,
        uv1x,
        uv1y,
        opts.bone,
        boneB,
        0,
      );
      const i2 = this.pushVertex(
        c1 * opts.rTop,
        hh,
        s1 * opts.rTop,
        c1 * nR,
        nY,
        s1 * nR,
        uv2x,
        uv2y,
        opts.bone,
        boneB,
        wTop,
      );
      const i3 = this.pushVertex(
        c0 * opts.rTop,
        hh,
        s0 * opts.rTop,
        c0 * nR,
        nY,
        s0 * nR,
        uv3x,
        uv3y,
        opts.bone,
        boneB,
        wTop,
      );
      this.idx.push(i0, i2, i1, i0, i3, i2);
    }

    if ((opts.capBot ?? true) && opts.rBot > 1e-4) {
      const [cu, cv] = swatchUv(opts.swatch, 0.5, 0);
      const center = this.pushVertex(0, -hh, 0, 0, -1, 0, cu, cv, opts.bone, boneB, 0);
      for (let i = 0; i < sides; i++) {
        const a0 = (i / sides) * Math.PI * 2;
        const a1 = ((i + 1) / sides) * Math.PI * 2;
        const p0 = this.pushVertex(
          Math.cos(a0) * opts.rBot,
          -hh,
          Math.sin(a0) * opts.rBot,
          0,
          -1,
          0,
          cu,
          cv,
          opts.bone,
          boneB,
          0,
        );
        const p1 = this.pushVertex(
          Math.cos(a1) * opts.rBot,
          -hh,
          Math.sin(a1) * opts.rBot,
          0,
          -1,
          0,
          cu,
          cv,
          opts.bone,
          boneB,
          0,
        );
        this.idx.push(center, p0, p1);
      }
    }

    if ((opts.capTop ?? true) && opts.rTop > 1e-4) {
      const [cu, cv] = swatchUv(opts.swatch, 0.5, 1);
      const center = this.pushVertex(0, hh, 0, 0, 1, 0, cu, cv, opts.bone, boneB, wTop);
      for (let i = 0; i < sides; i++) {
        const a0 = (i / sides) * Math.PI * 2;
        const a1 = ((i + 1) / sides) * Math.PI * 2;
        const p0 = this.pushVertex(
          Math.cos(a0) * opts.rTop,
          hh,
          Math.sin(a0) * opts.rTop,
          0,
          1,
          0,
          cu,
          cv,
          opts.bone,
          boneB,
          wTop,
        );
        const p1 = this.pushVertex(
          Math.cos(a1) * opts.rTop,
          hh,
          Math.sin(a1) * opts.rTop,
          0,
          1,
          0,
          cu,
          cv,
          opts.bone,
          boneB,
          wTop,
        );
        this.idx.push(center, p1, p0);
      }
    }
    return this;
  }

  /** Add a faceted torus ring on the XZ plane (rotate via `rx`/`ry`/`rz`). */
  public addRing(opts: RingOptions): this {
    const rSegs = Math.max(4, Math.floor(opts.radialSegs ?? 6));
    const tSegs = Math.max(8, Math.floor(opts.tubularSegs ?? 16));
    this.setTransform(
      opts.x ?? 0,
      opts.y ?? 0,
      opts.z ?? 0,
      opts.rx ?? 0,
      opts.ry ?? 0,
      opts.rz ?? 0,
    );
    const base = this.pos.length / 3;
    for (let t = 0; t <= tSegs; t++) {
      const theta = (t / tSegs) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      for (let r = 0; r <= rSegs; r++) {
        const phi = (r / rSegs) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const dist = opts.radius + opts.tubeRadius * cp;
        const lx = dist * ct;
        const ly = opts.tubeRadius * sp;
        const lz = dist * st;
        const nx = cp * ct;
        const ny = sp;
        const nz = cp * st;
        const [u, v] = swatchUv(opts.swatch, t / tSegs, (sp + 1) * 0.5);
        this.pushVertex(lx, ly, lz, nx, ny, nz, u, v, opts.bone, opts.bone, 0);
      }
    }
    const stride = rSegs + 1;
    for (let t = 0; t < tSegs; t++) {
      for (let r = 0; r < rSegs; r++) {
        const a = base + t * stride + r;
        const b = a + stride;
        this.idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    return this;
  }

  /** Helper to translate a part relative to a bone rest position cleanly. */
  public static offset(
    base: Vec3Like,
    dx: number,
    dy: number,
    dz: number,
  ): [number, number, number] {
    return [base.x + dx, base.y + dy, base.z + dz];
  }

  public buildMesh(id: string, includeSkinning = true): Mesh {
    const vCount = this.pos.length / 3;
    const vertices = createInterleavedVertexBuffer(this.pos, this.norm, this.uv);
    return new Mesh(id, id, [
      new MeshPrimitive({
        id: `${id}:0`,
        vertices,
        indices: createIndexArray(this.idx, vCount),
        ...(includeSkinning
          ? {
              skinning: {
                joints: new Uint16Array(this.joints),
                weights: new Float32Array(this.weights),
              },
            }
          : {}),
      }),
    ]);
  }
}
