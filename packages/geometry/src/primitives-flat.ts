import { Mesh, MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export interface PlaneOptions {
  readonly width?: number | undefined;
  readonly depth?: number | undefined;
  readonly widthSegments?: number | undefined;
  readonly depthSegments?: number | undefined;
  /** Facing axis orientation (default `'up'` on XZ facing `+Y`). */
  readonly facing?: 'up' | 'down' | 'front' | 'back' | 'right' | 'left' | undefined;
  readonly uvScale?: readonly [number, number] | undefined;
  readonly id?: string | undefined;
}

/**
 * Create a right-handed CCW plane mesh (default 1x1 on XZ plane facing `+Y`).
 */
export function createPlaneGeometry(options: PlaneOptions = {}): Mesh {
  const width = options.width ?? 1;
  const depth = options.depth ?? 1;
  const segX = Math.max(1, Math.floor(options.widthSegments ?? 1));
  const segZ = Math.max(1, Math.floor(options.depthSegments ?? 1));
  const facing = options.facing ?? 'up';
  const su = options.uvScale?.[0] ?? 1;
  const sv = options.uvScale?.[1] ?? 1;

  const cols = segX + 1;
  const rows = segZ + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  for (let iz = 0; iz < rows; iz++) {
    const v = iz / segZ;
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / segX;
      const x = u * width - halfW;
      const z = v * depth - halfD;
      const y = halfD - v * depth;
      if (facing === 'up') {
        positions.push(x, 0, z);
        normals.push(0, 1, 0);
      } else if (facing === 'down') {
        positions.push(x, 0, -z);
        normals.push(0, -1, 0);
      } else if (facing === 'back') {
        positions.push(-x, y, 0);
        normals.push(0, 0, -1);
      } else if (facing === 'right') {
        positions.push(0, y, -x);
        normals.push(1, 0, 0);
      } else if (facing === 'left') {
        positions.push(0, y, x);
        normals.push(-1, 0, 0);
      } else {
        positions.push(x, y, 0);
        normals.push(0, 0, 1);
      }
      uvs.push(u * su, (1 - v) * sv);
    }
  }

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * cols + ix;
      const b = a + cols;
      const c = b + 1;
      const d = a + 1;
      // Right-handed CCW when viewed from +Y (for 'up') or +Z (for 'front')
      indices.push(a, b, d, b, c, d);
    }
  }

  const id = options.id ?? 'ure.geometry.plane';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'Plane', [primitive]);
}

export interface SpriteQuadOptions {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  /** Normalized horizontal pivot in `[0, 1]` (default `0.5` center). */
  readonly pivotX?: number | undefined;
  /** Normalized vertical pivot in `[0, 1]` (default `0.5` center). */
  readonly pivotY?: number | undefined;
  readonly id?: string | undefined;
}

/**
 * Create a 2D / 2.5D Sprite quad in the XY plane facing `+Z` with customizable pivot.
 */
export function createSpriteQuadGeometry(options: SpriteQuadOptions = {}): Mesh {
  const w = options.width ?? 1;
  const h = options.height ?? 1;
  const px = options.pivotX ?? 0.5;
  const py = options.pivotY ?? 0.5;

  const left = -w * px;
  const right = left + w;
  const bottom = -h * py;
  const top = bottom + h;

  const positions = [left, bottom, 0, right, bottom, 0, right, top, 0, left, top, 0];
  const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  const indices = [0, 1, 2, 0, 2, 3];

  const id = options.id ?? 'ure.geometry.sprite-quad';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'SpriteQuad', [primitive]);
}

export interface BoxOptions {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly depth?: number | undefined;
  readonly widthSegments?: number | undefined;
  readonly heightSegments?: number | undefined;
  readonly depthSegments?: number | undefined;
  /** Optional world/repeat UV scale (`[su, sv]`, default `[1, 1]`). */
  readonly uvScale?: readonly [number, number] | undefined;
  readonly id?: string | undefined;
}

/**
 * Create a right-handed CCW box with crisp face splits, optional subdivisions, and UV scaling.
 */
export function createBoxGeometry(options: BoxOptions = {}): Mesh {
  const w = options.width ?? 1;
  const h = options.height ?? 1;
  const d = options.depth ?? 1;
  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;
  const ws = Math.max(1, Math.floor(options.widthSegments ?? 1));
  const hs = Math.max(1, Math.floor(options.heightSegments ?? 1));
  const ds = Math.max(1, Math.floor(options.depthSegments ?? 1));
  const su = options.uvScale?.[0] ?? 1;
  const sv = options.uvScale?.[1] ?? 1;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const addGridFace = (
    origin: readonly [number, number, number],
    uVec: readonly [number, number, number],
    vVec: readonly [number, number, number],
    normal: readonly [number, number, number],
    segU: number,
    segV: number,
  ): void => {
    const base = positions.length / 3;
    const cols = segU + 1;
    for (let j = 0; j <= segV; j++) {
      const vt = j / segV;
      for (let i = 0; i <= segU; i++) {
        const ut = i / segU;
        positions.push(
          origin[0] + uVec[0] * ut + vVec[0] * vt,
          origin[1] + uVec[1] * ut + vVec[1] * vt,
          origin[2] + uVec[2] * ut + vVec[2] * vt,
        );
        normals.push(normal[0], normal[1], normal[2]);
        uvs.push(ut * su, vt * sv);
      }
    }
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = base + j * cols + i;
        const b = a + 1;
        const c = a + cols;
        indices.push(a, b, c + 1, a, c + 1, c);
      }
    }
  };

  addGridFace([-hx, -hy, hz], [w, 0, 0], [0, h, 0], [0, 0, 1], ws, hs); // +Z
  addGridFace([hx, -hy, -hz], [-w, 0, 0], [0, h, 0], [0, 0, -1], ws, hs); // -Z
  addGridFace([hx, -hy, hz], [0, 0, -d], [0, h, 0], [1, 0, 0], ds, hs); // +X
  addGridFace([-hx, -hy, -hz], [0, 0, d], [0, h, 0], [-1, 0, 0], ds, hs); // -X
  addGridFace([-hx, hy, hz], [w, 0, 0], [0, 0, -d], [0, 1, 0], ws, ds); // +Y
  addGridFace([-hx, -hy, -hz], [w, 0, 0], [0, 0, d], [0, -1, 0], ws, ds); // -Y

  const id = options.id ?? 'ure.geometry.box';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'Box', [primitive]);
}
