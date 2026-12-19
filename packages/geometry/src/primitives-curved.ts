import { PI, TWO_PI } from '@ure/math';
import { Mesh, MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export interface SphereOptions {
  readonly radius?: number | undefined;
  readonly widthSegments?: number | undefined;
  readonly heightSegments?: number | undefined;
  /** Polar angle start from `+Y` pole in radians (default `0`). */
  readonly phiStart?: number | undefined;
  /** Polar angle span in radians (default `Math.PI`). */
  readonly phiLength?: number | undefined;
  /** Azimuthal angle start in radians (default `0`). */
  readonly thetaStart?: number | undefined;
  /** Azimuthal angle span in radians (default `Math.PI * 2`). */
  readonly thetaLength?: number | undefined;
  readonly id?: string | undefined;
}

/** Create a right-handed CCW UV sphere (or dome/cap/wedge slice) centered at the origin. */
export function createSphereGeometry(options: SphereOptions = {}): Mesh {
  const radius = options.radius ?? 0.5;
  const wSeg = Math.max(3, Math.floor(options.widthSegments ?? 24));
  const hSeg = Math.max(2, Math.floor(options.heightSegments ?? 16));
  const phiStart = options.phiStart ?? 0;
  const phiLength = options.phiLength ?? PI;
  const thetaStart = options.thetaStart ?? 0;
  const thetaLength = options.thetaLength ?? TWO_PI;
  const phiEnd = phiStart + phiLength;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= hSeg; iy++) {
    const v = iy / hSeg;
    const phi = phiStart + v * phiLength;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let ix = 0; ix <= wSeg; ix++) {
      const u = ix / wSeg;
      const theta = thetaStart + u * thetaLength;
      const nx = sinPhi * Math.sin(theta);
      const ny = cosPhi;
      const nz = sinPhi * Math.cos(theta);

      positions.push(nx * radius, ny * radius, nz * radius);
      normals.push(nx, ny, nz);
      uvs.push(u, 1 - v);
    }
  }

  const stride = wSeg + 1;
  for (let iy = 0; iy < hSeg; iy++) {
    for (let ix = 0; ix < wSeg; ix++) {
      const a = iy * stride + ix;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;

      if (iy !== 0 || phiStart > 1e-6) {
        indices.push(a, b, d);
      }
      if (iy !== hSeg - 1 || phiEnd < PI - 1e-6) {
        indices.push(b, c, d);
      }
    }
  }

  const id = options.id ?? 'ure.geometry.sphere';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'Sphere', [primitive]);
}

export interface CylinderOptions {
  readonly radiusTop?: number | undefined;
  readonly radiusBottom?: number | undefined;
  readonly height?: number | undefined;
  readonly radialSegments?: number | undefined;
  readonly heightSegments?: number | undefined;
  readonly thetaStart?: number | undefined;
  readonly thetaLength?: number | undefined;
  readonly openEnded?: boolean | undefined;
  readonly openTop?: boolean | undefined;
  readonly openBottom?: boolean | undefined;
  readonly axis?: 'x' | 'y' | 'z' | undefined;
  readonly id?: string | undefined;
}

/** Create a right-handed CCW cylinder, frustum, wedge, or cone (default along `+Y`). */
export function createCylinderGeometry(options: CylinderOptions = {}): Mesh {
  const rTop = Math.max(0, options.radiusTop ?? 0.5);
  const rBottom = Math.max(0, options.radiusBottom ?? 0.5);
  const height = options.height ?? 1;
  const seg = Math.max(3, Math.floor(options.radialSegments ?? 24));
  const hSeg = Math.max(1, Math.floor(options.heightSegments ?? 1));
  const thetaStart = options.thetaStart ?? 0;
  const thetaLength = options.thetaLength ?? TWO_PI;
  const openTop = options.openTop ?? options.openEnded ?? false;
  const openBottom = options.openBottom ?? options.openEnded ?? false;
  const axis = options.axis ?? 'y';

  const halfH = height * 0.5;
  const slope = (rBottom - rTop) / height;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushP = (x: number, y: number, z: number) => {
    if (axis === 'x') positions.push(y, -x, z);
    else if (axis === 'z') positions.push(x, -z, y);
    else positions.push(x, y, z);
  };
  const pushN = (x: number, y: number, z: number) => {
    if (axis === 'x') normals.push(y, -x, z);
    else if (axis === 'z') normals.push(x, -z, y);
    else normals.push(x, y, z);
  };

  for (let iy = 0; iy <= hSeg; iy++) {
    const v = iy / hSeg;
    const y = halfH - v * height;
    const r = rTop + (rBottom - rTop) * v;
    for (let ix = 0; ix <= seg; ix++) {
      const u = ix / seg;
      const theta = thetaStart + u * thetaLength;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const nLen = Math.hypot(sinT, slope, cosT) || 1;
      pushP(r * sinT, y, r * cosT);
      pushN(sinT / nLen, slope / nLen, cosT / nLen);
      uvs.push(u, 1 - v);
    }
  }

  const stride = seg + 1;
  for (let iy = 0; iy < hSeg; iy++) {
    for (let ix = 0; ix < seg; ix++) {
      const a = iy * stride + ix;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      if (rTop > 0 || iy > 0) indices.push(a, b, d);
      if (rBottom > 0 || iy < hSeg - 1) indices.push(b, c, d);
    }
  }

  const addCap = (isTop: boolean, radius: number): void => {
    if (radius <= 0) return;
    const y = isTop ? halfH : -halfH;
    const ny = isTop ? 1 : -1;
    const centerIndex = positions.length / 3;
    pushP(0, y, 0);
    pushN(0, ny, 0);
    uvs.push(0.5, 0.5);

    const ringStart = positions.length / 3;
    for (let ix = 0; ix <= seg; ix++) {
      const theta = thetaStart + (ix / seg) * thetaLength;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      pushP(radius * sinT, y, radius * cosT);
      pushN(0, ny, 0);
      uvs.push(0.5 + sinT * 0.5, 0.5 + cosT * 0.5 * ny);
    }

    for (let ix = 0; ix < seg; ix++) {
      const cur = ringStart + ix;
      const next = cur + 1;
      if (isTop) indices.push(centerIndex, cur, next);
      else indices.push(centerIndex, next, cur);
    }
  };

  if (!openTop) addCap(true, rTop);
  if (!openBottom) addCap(false, rBottom);

  const id = options.id ?? 'ure.geometry.cylinder';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'Cylinder', [primitive]);
}

export interface ConeOptions {
  readonly radius?: number | undefined;
  readonly height?: number | undefined;
  readonly radialSegments?: number | undefined;
  readonly openEnded?: boolean | undefined;
  readonly id?: string | undefined;
}

/** Create a right-handed CCW cone centered vertically along the Y axis. */
export function createConeGeometry(options: ConeOptions = {}): Mesh {
  return createCylinderGeometry({
    radiusTop: 0,
    radiusBottom: options.radius ?? 0.5,
    height: options.height ?? 1,
    radialSegments: options.radialSegments,
    openEnded: options.openEnded,
    id: options.id ?? 'ure.geometry.cone',
  });
}

export interface CapsuleOptions {
  readonly radius?: number | undefined;
  /** Straight cylinder height between hemisphere centers (total height = length + 2*radius). */
  readonly length?: number | undefined;
  readonly radialSegments?: number | undefined;
  readonly capSegments?: number | undefined;
  readonly id?: string | undefined;
}

/** Create a right-handed CCW capsule aligned along the Y axis. */
export function createCapsuleGeometry(options: CapsuleOptions = {}): Mesh {
  const radius = options.radius ?? 0.5;
  const length = Math.max(0, options.length ?? 1);
  const radialSeg = Math.max(4, Math.floor(options.radialSegments ?? 20));
  const capSeg = Math.max(2, Math.floor(options.capSegments ?? 8));
  const halfLen = length * 0.5;

  // Build meridian rings from top pole to bottom pole.
  const rings: Array<{
    readonly y: number;
    readonly r: number;
    readonly ny: number;
    readonly nr: number;
    readonly v: number;
  }> = [];
  const totalHeight = length + 2 * radius;

  // Top hemisphere: phi in [0, PI/2]
  for (let i = 0; i <= capSeg; i++) {
    const phi = (i / capSeg) * (PI * 0.5);
    const nr = Math.sin(phi);
    const ny = Math.cos(phi);
    const y = halfLen + radius * ny;
    rings.push({ y, r: radius * nr, ny, nr, v: (y + halfLen + radius) / totalHeight });
  }
  // Bottom hemisphere: phi in [PI/2, PI]
  for (let i = 0; i <= capSeg; i++) {
    const phi = PI * 0.5 + (i / capSeg) * (PI * 0.5);
    const nr = Math.sin(phi);
    const ny = Math.cos(phi);
    const y = -halfLen + radius * ny;
    rings.push({ y, r: radius * nr, ny, nr, v: (y + halfLen + radius) / totalHeight });
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const ring of rings) {
    for (let ix = 0; ix <= radialSeg; ix++) {
      const u = ix / radialSeg;
      const theta = u * TWO_PI;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      positions.push(ring.r * sinT, ring.y, ring.r * cosT);
      normals.push(ring.nr * sinT, ring.ny, ring.nr * cosT);
      uvs.push(u, ring.v);
    }
  }

  const stride = radialSeg + 1;
  for (let iy = 0; iy < rings.length - 1; iy++) {
    for (let ix = 0; ix < radialSeg; ix++) {
      const a = iy * stride + ix;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      if (iy !== 0) {
        indices.push(a, b, d);
      }
      if (iy !== rings.length - 2) {
        indices.push(b, c, d);
      }
    }
  }

  const id = options.id ?? 'ure.geometry.capsule';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'Capsule', [primitive]);
}
