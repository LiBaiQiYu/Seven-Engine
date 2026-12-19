import { Vector3 } from '@ure/math';
import { MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export interface RoundedBoxOptions {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly depth?: number | undefined;
  readonly radius?: number | undefined;
  readonly segments?: number | undefined;
  readonly id?: string | undefined;
}

/**
 * Rounded box built by clamping a subdivided cube to an inner box and projecting vertices outward
 * by `radius` (smooth corner/edge normals, watertight indices).
 */
export function createRoundedBoxGeometry(options: RoundedBoxOptions = {}): MeshPrimitive {
  const w = Math.max(1e-4, options.width ?? 1);
  const h = Math.max(1e-4, options.height ?? 1);
  const d = Math.max(1e-4, options.depth ?? 1);
  const r = Math.max(0, Math.min(options.radius ?? 0.1, w * 0.5, h * 0.5, d * 0.5));
  const seg = Math.max(1, Math.floor(options.segments ?? 3));

  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;
  const ix = hx - r;
  const iy = hy - r;
  const iz = hz - r;

  // Build axis parameter samples clustering segments onto the two corner bands
  const axisSamples = (innerHalf: number, outerHalf: number): number[] => {
    if (r <= 1e-6) return [-outerHalf, outerHalf];
    const out: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (Math.PI * 0.5 * i) / seg;
      out.push(-innerHalf - Math.cos(a) * r);
    }
    for (let i = 0; i <= seg; i++) {
      const a = (Math.PI * 0.5 * i) / seg;
      out.push(innerHalf + Math.sin(a) * r);
    }
    return out;
  };

  const xs = axisSamples(ix, hx);
  const ys = axisSamples(iy, hy);
  const zs = axisSamples(iz, hz);

  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  const pushVertex = (px: number, py: number, pz: number, u: number, v: number): void => {
    const cx = Math.max(-ix, Math.min(ix, px));
    const cy = Math.max(-iy, Math.min(iy, py));
    const cz = Math.max(-iz, Math.min(iz, pz));
    let dx = px - cx;
    let dy = py - cy;
    let dz = pz - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-8) {
      dx /= len;
      dy /= len;
      dz /= len;
      pos.push(cx + dx * r, cy + dy * r, cz + dz * r);
      nrm.push(dx, dy, dz);
    } else {
      const ax = Math.abs(px / hx);
      const ay = Math.abs(py / hy);
      const az = Math.abs(pz / hz);
      if (ax >= ay && ax >= az) nrm.push(Math.sign(px) || 1, 0, 0);
      else if (ay >= az) nrm.push(0, Math.sign(py) || 1, 0);
      else nrm.push(0, 0, Math.sign(pz) || 1);
      pos.push(px, py, pz);
    }
    uvs.push(u, v);
  };

  const addFace = (
    uArr: readonly number[],
    vArr: readonly number[],
    map: (u: number, v: number) => readonly [number, number, number],
  ): void => {
    const base = pos.length / 3;
    const cols = uArr.length;
    const rows = vArr.length;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const [px, py, pz] = map(uArr[i] ?? 0, vArr[j] ?? 0);
        pushVertex(px, py, pz, i / (cols - 1), j / (rows - 1));
      }
    }
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = base + j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const dIdx = c + 1;
        idx.push(a, b, dIdx, a, dIdx, c);
      }
    }
  };

  // All 6 faces ordered so triangles wind CCW from outside
  addFace(xs, ys, (u, v) => [u, v, hz]); // +Z
  addFace(xs, ys, (u, v) => [-u, v, -hz]); // -Z
  addFace(zs, ys, (u, v) => [hx, v, -u]); // +X
  addFace(zs, ys, (u, v) => [-hx, v, u]); // -X
  addFace(xs, zs, (u, v) => [u, hy, -v]); // +Y
  addFace(xs, zs, (u, v) => [u, -hy, v]); // -Y

  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id: options.id ?? 'rounded-box',
    vertices: vBuf,
    indices: createIndexArray(idx, vBuf.vertexCount),
    topology: 'triangles',
  });
}

export interface TorusOptions {
  readonly radius?: number | undefined;
  readonly tubeRadius?: number | undefined;
  readonly radialSegments?: number | undefined;
  readonly tubularSegments?: number | undefined;
  readonly id?: string | undefined;
}

/** Torus lying in the XY plane around the Z axis (matching Three.js `TorusGeometry`). */
export function createTorusGeometry(options: TorusOptions = {}): MeshPrimitive {
  const R = Math.max(1e-4, options.radius ?? 1);
  const r = Math.max(1e-4, options.tubeRadius ?? 0.25);
  const radialSeg = Math.max(3, Math.floor(options.radialSegments ?? 8));
  const tubularSeg = Math.max(6, Math.floor(options.tubularSegments ?? 32));

  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let j = 0; j <= radialSeg; j++) {
    const v = (j / radialSeg) * Math.PI * 2;
    const cosV = Math.cos(v);
    const sinV = Math.sin(v);
    for (let i = 0; i <= tubularSeg; i++) {
      const u = (i / tubularSeg) * Math.PI * 2;
      const cosU = Math.cos(u);
      const sinU = Math.sin(u);
      const x = (R + r * cosV) * cosU;
      const y = (R + r * cosV) * sinU;
      const z = r * sinV;
      pos.push(x, y, z);
      nrm.push(cosV * cosU, cosV * sinU, sinV);
      uvs.push(i / tubularSeg, j / radialSeg);
    }
  }

  const row = tubularSeg + 1;
  for (let j = 1; j <= radialSeg; j++) {
    for (let i = 1; i <= tubularSeg; i++) {
      const a = row * j + i - 1;
      const b = row * (j - 1) + i - 1;
      const c = row * (j - 1) + i;
      const d = row * j + i;
      idx.push(a, b, d, b, c, d);
    }
  }

  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id: options.id ?? 'torus',
    vertices: vBuf,
    indices: createIndexArray(idx, vBuf.vertexCount),
    topology: 'triangles',
  });
}

export interface TubeOptions {
  readonly radius: number;
  readonly radialSegments?: number | undefined;
  readonly capEnds?: boolean | undefined;
  readonly id?: string | undefined;
}

/**
 * Sweep a circular cross-section along a 3D polyline using parallel-transport (Bishop) frames
 * so curved cables never twist or kink.
 */
export function createTubeGeometry(
  points: readonly (readonly [number, number, number])[],
  options: TubeOptions,
): MeshPrimitive {
  const n = points.length;
  if (n < 2) {
    return new MeshPrimitive({
      id: options.id ?? 'tube',
      vertices: createInterleavedVertexBuffer([], [], []),
      indices: new Uint16Array(0),
      topology: 'triangles',
    });
  }
  const r = Math.max(1e-4, options.radius);
  const radSeg = Math.max(3, Math.floor(options.radialSegments ?? 8));

  const zero: readonly [number, number, number] = [0, 0, 0];
  const tangents: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)] ?? zero;
    const b = points[Math.min(n - 1, i + 1)] ?? zero;
    const t = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (t.lengthSq() < 1e-12) t.set(0, 0, 1);
    else t.normalize();
    tangents.push(t);
  }

  // Initial normal perpendicular to tangent 0
  const t0 = tangents[0] ?? new Vector3(0, 0, 1);
  const ref = Math.abs(t0.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const normal = new Vector3().crossVectors(t0, ref).normalize();
  const binormal = new Vector3().crossVectors(t0, normal).normalize();

  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  let accumLen = 0;

  for (let i = 0; i < n; i++) {
    const p = points[i] ?? zero;
    const t = tangents[i] ?? t0;
    if (i > 0) {
      const prevP = points[i - 1] ?? zero;
      accumLen += Math.hypot(p[0] - prevP[0], p[1] - prevP[1], p[2] - prevP[2]);
      // Parallel-transport previous normal onto plane perpendicular to current tangent
      const dot = normal.dot(t);
      normal.x -= t.x * dot;
      normal.y -= t.y * dot;
      normal.z -= t.z * dot;
      if (normal.lengthSq() < 1e-10) {
        const fb = Math.abs(t.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
        normal.crossVectors(t, fb);
      }
      normal.normalize();
      binormal.crossVectors(t, normal).normalize();
    }

    for (let j = 0; j <= radSeg; j++) {
      const a = (j / radSeg) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = normal.x * ca + binormal.x * sa;
      const ny = normal.y * ca + binormal.y * sa;
      const nz = normal.z * ca + binormal.z * sa;
      pos.push(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r);
      nrm.push(nx, ny, nz);
      uvs.push(accumLen / (r * 2 * Math.PI), j / radSeg);
    }
  }

  const row = radSeg + 1;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radSeg; j++) {
      const a = i * row + j;
      const b = a + row;
      const c = b + 1;
      const d = a + 1;
      idx.push(a, b, d, b, c, d);
    }
  }

  if (options.capEnds) {
    const startP = points[0] ?? zero;
    const endP = points[n - 1] ?? zero;
    const sCenter = pos.length / 3;
    pos.push(startP[0], startP[1], startP[2]);
    nrm.push(-t0.x, -t0.y, -t0.z);
    uvs.push(0.5, 0.5);
    for (let j = 0; j < radSeg; j++) idx.push(sCenter, j + 1, j);
    const tLast = tangents[n - 1] ?? t0;
    const eBase = (n - 1) * row;
    const eCenter = pos.length / 3;
    pos.push(endP[0], endP[1], endP[2]);
    nrm.push(tLast.x, tLast.y, tLast.z);
    uvs.push(0.5, 0.5);
    for (let j = 0; j < radSeg; j++) idx.push(eCenter, eBase + j, eBase + j + 1);
  }

  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id: options.id ?? 'tube',
    vertices: vBuf,
    indices: createIndexArray(idx, vBuf.vertexCount),
    topology: 'triangles',
  });
}
