import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';

export interface WaterfallMeshOptions {
  readonly id?: string | undefined;
  /** Horizontal width of the waterfall curtain in meters (along local X). */
  readonly width: number;
  /** Vertical drop height in meters (extends from `y = 0` at top lip down to `y = -height`). */
  readonly height: number;
  /** Forward horizontal throw distance in meters along local `+Z` from lip to plunge base (default `height * 0.34`). */
  readonly throwDistance?: number | undefined;
  /** Horizontal lead-in apron behind `z = 0` (along `-Z`) so the cascade blends seamlessly with the upper river (default `0.45`). */
  readonly lipLead?: number | undefined;
  /** Number of 3D fluted water-jet columns sculpted across the width (default `6`). */
  readonly columnCount?: number | undefined;
  /** Radial protrusion depth in meters of the 3D water columns (default `0.48`). */
  readonly columnDepth?: number | undefined;
  /** Side-edge wrap thickness curving back into the cliff so edges look 3D rather than paper-thin (default `0.65`). */
  readonly edgeWrapDepth?: number | undefined;
  readonly segmentsX?: number | undefined;
  readonly segmentsY?: number | undefined;
}

/**
 * Generate a sculpted 3D volumetric parabolic-arc waterfall cascade mesh (ADR-0017 extension).
 *
 * Unlike a flat sheet, this mesh carves multi-lobed fluted water columns across `X`, wraps its
 * outer edges backward into the cliff wall for genuine side volume, and computes exact analytical
 * 3D surface normals via finite differences of `(x, y, z)` so directional sunlight models every
 * water jet in relief.
 */
export function createWaterfallMesh(options: WaterfallMeshOptions): Mesh {
  const id = options.id ?? 'ure:waterfall-cascade';
  const width = Math.max(0.5, options.width);
  const height = Math.max(0.5, options.height);
  const throwDist = Math.max(0.25, options.throwDistance ?? height * 0.34);
  const lipLead = Math.max(0, options.lipLead ?? 0.45);
  const columnCount = Math.max(2, options.columnCount ?? 6);
  const columnDepth = Math.max(0, options.columnDepth ?? 0.48);
  const edgeWrapDepth = Math.max(0, options.edgeWrapDepth ?? 0.65);
  const segX = Math.max(8, Math.floor(options.segmentsX ?? 44));
  const segY = Math.max(8, Math.floor(options.segmentsY ?? 26));

  const cols = segX + 1;
  const rows = segY + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const evalPoint = (u: number, v: number): [number, number, number] => {
    const x = (u - 0.5) * width;
    // Slight organic spread as water falls outward under gravity
    const spreadX = x * (1 + v * 0.035);
    // Smooth horizontal river crest arcing smoothly into gravity free-fall
    const y = -height * Math.pow(v, 1.78);
    const arc = 1 - Math.pow(1 - v, 1.62);
    const baseZ = -lipLead + (lipLead + throwDist) * arc;

    // Multi-lobed 3D fluted water jets (asymmetric harmonics so columns feel natural, never periodic)
    const fallEnv = Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.85) * (0.35 + 0.65 * v);
    const colA = Math.sin(u * Math.PI * columnCount * 2 - 0.6);
    const colB = Math.cos(u * Math.PI * (columnCount * 1.45) + 1.1) * 0.55;
    const colC = Math.sin(u * Math.PI * (columnCount * 2.8) + 2.4) * 0.25;
    const flutedZ = (colA * 0.55 + colB * 0.35 + colC * 0.2) * columnDepth * fallEnv;

    // Slight lip bulge where water accelerates over the brink
    const lipBulgeY = Math.sin(Math.min(1, v * 3.2) * Math.PI) * 0.14 * (0.5 + 0.5 * colA);

    // Wrap left/right edges smoothly back toward the cliff so the cascade has 3D side thickness
    const edgeDist = Math.min(u, 1 - u);
    const wrapT = Math.max(0, 1 - edgeDist / 0.09);
    const wrapBackZ = -wrapT * wrapT * edgeWrapDepth * (0.3 + 0.7 * v);

    return [spreadX, y + lipBulgeY, baseZ + flutedZ + wrapBackZ];
  };

  const eps = (1 / Math.max(segX, segY, 32)) * 0.45;
  let vi = 0;
  let ui = 0;
  for (let iy = 0; iy < rows; iy++) {
    const v = iy / segY;
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / segX;
      const p = evalPoint(u, v);
      const pU0 = evalPoint(Math.max(0, u - eps), v);
      const pU1 = evalPoint(Math.min(1, u + eps), v);
      const pV0 = evalPoint(u, Math.max(0, v - eps));
      const pV1 = evalPoint(u, Math.min(1, v + eps));

      // Tangent along +U (right) and +V (downward along waterfall)
      const tuX = pU1[0] - pU0[0];
      const tuY = pU1[1] - pU0[1];
      const tuZ = pU1[2] - pU0[2];
      const tvX = pV1[0] - pV0[0];
      const tvY = pV1[1] - pV0[1];
      const tvZ = pV1[2] - pV0[2];

      // Outward normal = cross(T_v, T_u) pointing +Y (at top lip) and +Z (front face)
      let nx = tvY * tuZ - tvZ * tuY;
      let ny = tvZ * tuX - tvX * tuZ;
      let nz = tvX * tuY - tvY * tuX;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      positions[vi] = p[0];
      positions[vi + 1] = p[1];
      positions[vi + 2] = p[2];

      normals[vi] = nx;
      normals[vi + 1] = ny;
      normals[vi + 2] = nz;
      vi += 3;

      uvs[ui] = u;
      uvs[ui + 1] = v;
      ui += 2;
    }
  }

  const rawIndices: number[] = [];
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      rawIndices.push(a, c, b, b, c, d);
    }
  }

  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices: createInterleavedVertexBuffer(positions, normals, uvs),
    indices: createIndexArray(rawIndices, vertCount),
  });
  return new Mesh(id, id, [primitive]);
}
