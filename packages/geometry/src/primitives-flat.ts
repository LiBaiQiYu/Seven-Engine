import { Mesh, MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export interface PlaneOptions {
  readonly width?: number | undefined;
  readonly depth?: number | undefined;
  readonly widthSegments?: number | undefined;
  readonly depthSegments?: number | undefined;
  /** `'up'` lies on XZ facing `+Y` (ground); `'front'` lies on XY facing `+Z` (wall/quad). */
  readonly facing?: 'up' | 'front' | undefined;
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
      if (facing === 'up') {
        const z = v * depth - halfD;
        positions.push(x, 0, z);
        normals.push(0, 1, 0);
        uvs.push(u, 1 - v);
      } else {
        const y = halfD - v * depth;
        positions.push(x, y, 0);
        normals.push(0, 0, 1);
        uvs.push(u, 1 - v);
      }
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
  readonly id?: string | undefined;
}

/**
 * Create a right-handed CCW box with 24 crisp face-split vertices and 36 indices.
 */
export function createBoxGeometry(options: BoxOptions = {}): Mesh {
  const hx = (options.width ?? 1) * 0.5;
  const hy = (options.height ?? 1) * 0.5;
  const hz = (options.depth ?? 1) * 0.5;

  // Each face: 4 corners in CCW order when looking at the face from outside.
  const faces: ReadonlyArray<{
    readonly normal: readonly [number, number, number];
    readonly corners: readonly [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ];
  }> = [
    // +Z front
    {
      normal: [0, 0, 1],
      corners: [
        [-hx, -hy, hz],
        [hx, -hy, hz],
        [hx, hy, hz],
        [-hx, hy, hz],
      ],
    },
    // -Z back
    {
      normal: [0, 0, -1],
      corners: [
        [hx, -hy, -hz],
        [-hx, -hy, -hz],
        [-hx, hy, -hz],
        [hx, hy, -hz],
      ],
    },
    // +X right
    {
      normal: [1, 0, 0],
      corners: [
        [hx, -hy, hz],
        [hx, -hy, -hz],
        [hx, hy, -hz],
        [hx, hy, hz],
      ],
    },
    // -X left
    {
      normal: [-1, 0, 0],
      corners: [
        [-hx, -hy, -hz],
        [-hx, -hy, hz],
        [-hx, hy, hz],
        [-hx, hy, -hz],
      ],
    },
    // +Y top
    {
      normal: [0, 1, 0],
      corners: [
        [-hx, hy, hz],
        [hx, hy, hz],
        [hx, hy, -hz],
        [-hx, hy, -hz],
      ],
    },
    // -Y bottom
    {
      normal: [0, -1, 0],
      corners: [
        [-hx, -hy, -hz],
        [hx, -hy, -hz],
        [hx, -hy, hz],
        [-hx, -hy, hz],
      ],
    },
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let f = 0; f < faces.length; f++) {
    const face = faces[f];
    if (!face) continue;
    const base = f * 4;
    const [nx, ny, nz] = face.normal;
    for (const [x, y, z] of face.corners) {
      positions.push(x, y, z);
      normals.push(nx, ny, nz);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const id = options.id ?? 'ure.geometry.box';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'Box', [primitive]);
}
