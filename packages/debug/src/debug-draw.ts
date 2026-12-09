import {
  type AABB,
  type ColorLike,
  type Matrix4,
  type QuatLike,
  type Vec3Like,
  Vector3,
} from '@ure/math';

/** Packed floats per debug line vertex (`[x, y, z, r, g, b, a]`). */
export const DEBUG_LINE_VERTEX_FLOATS = 7;

const DEFAULT_COLOR: ColorLike = { r: 0.2, g: 1.0, b: 0.55, a: 1 };

const FRUSTUM_NDC_CORNERS: readonly (readonly [number, number, number])[] = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
];

const BOX_EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

function rotateVecByQuat(v: Vec3Like, q: QuatLike, out: Vector3): Vector3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return out.set(
    v.x + q.w * tx + (q.y * tz - q.z * ty),
    v.y + q.w * ty + (q.z * tx - q.x * tz),
    v.z + q.w * tz + (q.x * ty - q.y * tx),
  );
}

/**
 * Zero-GC immediate-mode 3D debug wireframe collector (URE-TD-001 §18.1–§18.2, ADR-0010).
 * Packs colored line segments into a single contiguous `Float32Array` for 1-draw-call rendering.
 */
export class DebugDrawBuffer {
  private buffer: Float32Array;
  private capacityVertices: number;
  private _vertexCount = 0;

  private readonly scratchCorners: readonly Vector3[] = Array.from(
    { length: 8 },
    () => new Vector3(),
  );
  private readonly scratchA = new Vector3();
  private readonly scratchB = new Vector3();
  private readonly scratchC = new Vector3();

  public constructor(initialLineCapacity: number = 1024) {
    this.capacityVertices = Math.max(64, initialLineCapacity * 2);
    this.buffer = new Float32Array(this.capacityVertices * DEBUG_LINE_VERTEX_FLOATS);
  }

  public get vertexCount(): number {
    return this._vertexCount;
  }

  public get lineCount(): number {
    return this._vertexCount >> 1;
  }

  public clear(): void {
    this._vertexCount = 0;
  }

  public getVertexSlice(): Float32Array {
    return this.buffer.subarray(0, this._vertexCount * DEBUG_LINE_VERTEX_FLOATS);
  }

  public drawLine(a: Vec3Like, b: Vec3Like, color: ColorLike = DEFAULT_COLOR): void {
    this.ensureCapacity(this._vertexCount + 2);
    let off = this._vertexCount * DEBUG_LINE_VERTEX_FLOATS;
    this.buffer[off++] = a.x;
    this.buffer[off++] = a.y;
    this.buffer[off++] = a.z;
    this.buffer[off++] = color.r;
    this.buffer[off++] = color.g;
    this.buffer[off++] = color.b;
    this.buffer[off++] = color.a;

    this.buffer[off++] = b.x;
    this.buffer[off++] = b.y;
    this.buffer[off++] = b.z;
    this.buffer[off++] = color.r;
    this.buffer[off++] = color.g;
    this.buffer[off++] = color.b;
    this.buffer[off] = color.a;

    this._vertexCount += 2;
  }

  public drawAABB(aabb: AABB, color: ColorLike = DEFAULT_COLOR): void {
    if (aabb.isEmpty()) return;
    const min = aabb.min;
    const max = aabb.max;
    this.scratchCorners[0]?.set(min.x, min.y, min.z);
    this.scratchCorners[1]?.set(max.x, min.y, min.z);
    this.scratchCorners[2]?.set(max.x, max.y, min.z);
    this.scratchCorners[3]?.set(min.x, max.y, min.z);
    this.scratchCorners[4]?.set(min.x, min.y, max.z);
    this.scratchCorners[5]?.set(max.x, min.y, max.z);
    this.scratchCorners[6]?.set(max.x, max.y, max.z);
    this.scratchCorners[7]?.set(min.x, max.y, max.z);
    this.emitBoxEdges(color);
  }

  public drawOrientedBox(
    center: Vec3Like,
    halfExtents: Vec3Like,
    rotation: QuatLike,
    color: ColorLike = DEFAULT_COLOR,
  ): void {
    const hx = halfExtents.x;
    const hy = halfExtents.y;
    const hz = halfExtents.z;
    const localSigns: readonly (readonly [number, number, number])[] = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ];
    for (let i = 0; i < 8; i++) {
      const s = localSigns[i];
      const dst = this.scratchCorners[i];
      if (!s || !dst) continue;
      this.scratchA.set(s[0] * hx, s[1] * hy, s[2] * hz);
      rotateVecByQuat(this.scratchA, rotation, dst).add(center);
    }
    this.emitBoxEdges(color);
  }

  public drawSphere(
    center: Vec3Like,
    radius: number,
    color: ColorLike = DEFAULT_COLOR,
    segments: number = 16,
  ): void {
    const segs = Math.max(8, segments);
    const step = (Math.PI * 2) / segs;
    for (let i = 0; i < segs; i++) {
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const c0 = Math.cos(a0) * radius;
      const s0 = Math.sin(a0) * radius;
      const c1 = Math.cos(a1) * radius;
      const s1 = Math.sin(a1) * radius;
      // XY ring
      this.scratchA.set(center.x + c0, center.y + s0, center.z);
      this.scratchB.set(center.x + c1, center.y + s1, center.z);
      this.drawLine(this.scratchA, this.scratchB, color);
      // XZ ring
      this.scratchA.set(center.x + c0, center.y, center.z + s0);
      this.scratchB.set(center.x + c1, center.y, center.z + s1);
      this.drawLine(this.scratchA, this.scratchB, color);
      // YZ ring
      this.scratchA.set(center.x, center.y + c0, center.z + s0);
      this.scratchB.set(center.x, center.y + c1, center.z + s1);
      this.drawLine(this.scratchA, this.scratchB, color);
    }
  }

  public drawRay(
    origin: Vec3Like,
    direction: Vec3Like,
    length: number,
    color: ColorLike = DEFAULT_COLOR,
  ): void {
    this.scratchA.set(
      origin.x + direction.x * length,
      origin.y + direction.y * length,
      origin.z + direction.z * length,
    );
    this.drawLine(origin, this.scratchA, color);
  }

  public drawCross(point: Vec3Like, size: number = 0.2, color: ColorLike = DEFAULT_COLOR): void {
    const h = size * 0.5;
    this.scratchA.set(point.x - h, point.y, point.z);
    this.scratchB.set(point.x + h, point.y, point.z);
    this.drawLine(this.scratchA, this.scratchB, color);
    this.scratchA.set(point.x, point.y - h, point.z);
    this.scratchB.set(point.x, point.y + h, point.z);
    this.drawLine(this.scratchA, this.scratchB, color);
    this.scratchA.set(point.x, point.y, point.z - h);
    this.scratchB.set(point.x, point.y, point.z + h);
    this.drawLine(this.scratchA, this.scratchB, color);
  }

  public drawAxes(origin: Vec3Like, size: number = 1): void {
    this.drawRay(origin, Vector3.RIGHT, size, { r: 1, g: 0.2, b: 0.2, a: 1 });
    this.drawRay(origin, Vector3.UP, size, { r: 0.2, g: 1, b: 0.3, a: 1 });
    this.drawRay(origin, { x: 0, y: 0, z: 1 }, size, { r: 0.25, g: 0.55, b: 1, a: 1 });
  }

  /** Draw a camera frustum's 12 wireframe edges from an inverted ViewProjection `Matrix4`. */
  public drawFrustum(invViewProjection: Matrix4, color: ColorLike = DEFAULT_COLOR): void {
    const e = invViewProjection.elements;
    for (let i = 0; i < 8; i++) {
      const c = FRUSTUM_NDC_CORNERS[i];
      const dst = this.scratchCorners[i];
      if (!c || !dst) continue;
      const x = c[0];
      const y = c[1];
      const z = c[2];
      const w = (e[3] ?? 0) * x + (e[7] ?? 0) * y + (e[11] ?? 0) * z + (e[15] ?? 1);
      const invW = Math.abs(w) > 1e-6 ? 1 / w : 1;
      dst.set(
        ((e[0] ?? 0) * x + (e[4] ?? 0) * y + (e[8] ?? 0) * z + (e[12] ?? 0)) * invW,
        ((e[1] ?? 0) * x + (e[5] ?? 0) * y + (e[9] ?? 0) * z + (e[13] ?? 0)) * invW,
        ((e[2] ?? 0) * x + (e[6] ?? 0) * y + (e[10] ?? 0) * z + (e[14] ?? 0)) * invW,
      );
    }
    this.emitBoxEdges(color);
  }

  private emitBoxEdges(color: ColorLike): void {
    for (let i = 0; i < BOX_EDGES.length; i++) {
      const edge = BOX_EDGES[i];
      if (!edge) continue;
      const a = this.scratchCorners[edge[0]];
      const b = this.scratchCorners[edge[1]];
      if (a && b) this.drawLine(a, b, color);
    }
  }

  private ensureCapacity(requiredVertices: number): void {
    if (requiredVertices <= this.capacityVertices) return;
    let nextCap = this.capacityVertices * 2;
    while (nextCap < requiredVertices) nextCap *= 2;
    const nextBuf = new Float32Array(nextCap * DEBUG_LINE_VERTEX_FLOATS);
    nextBuf.set(this.buffer.subarray(0, this._vertexCount * DEBUG_LINE_VERTEX_FLOATS));
    this.buffer = nextBuf;
    this.capacityVertices = nextCap;
  }

  /** Helper exposing scratch vector C only to keep unused field lint clean if extended. */
  protected get scratchTemp(): Vector3 {
    return this.scratchC;
  }
}
