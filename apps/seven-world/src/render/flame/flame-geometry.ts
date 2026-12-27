import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';

export interface FlameBodyMeshOptions {
  readonly radialSegments?: number | undefined;
  readonly outerRings?: number | undefined;
  readonly innerRings?: number | undefined;
  readonly coreRadiusScale?: number | undefined;
  readonly coreHeightScale?: number | undefined;
}

/** Normalized teardrop envelope of the outer flame volume (`h` in `[0, 1]`). */
export function outerFlameRadius(h: number): number {
  const t = Math.max(0, Math.min(1, h));
  const bulge = 0.24 + 0.2 * Math.sin(Math.min(1, t * 1.8) * Math.PI * 0.5);
  return bulge * Math.pow(1 - t, 0.78) + 0.012;
}

interface ShellBuildSpec {
  readonly radialSegments: number;
  readonly rings: number;
  readonly height: number;
  readonly radiusScale: number;
  readonly radiusShape: (k: number) => number;
  /** Added to UV.y so the fragment can distinguish outer (`0`) and core (`1`) shells. */
  readonly uvOffset: number;
}

function appendLatheShell(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  spec: ShellBuildSpec,
): void {
  const baseVertex = positions.length / 3;
  const cols = spec.radialSegments + 1;
  const eps = 0.002;
  for (let ring = 0; ring <= spec.rings; ring++) {
    const k = ring / spec.rings;
    const y = k * spec.height;
    const radius = spec.radiusShape(k) * spec.radiusScale;
    const rPrev = spec.radiusShape(Math.max(0, k - eps)) * spec.radiusScale;
    const rNext = spec.radiusShape(Math.min(1, k + eps)) * spec.radiusScale;
    const dk = Math.min(1, k + eps) - Math.max(0, k - eps);
    const drdk = dk > 1e-6 ? (rNext - rPrev) / dk : 0;
    // Implicit surface gradient (r - R(k(y))) => (cos, -dR/dy, sin).
    const drdy = drdk / Math.max(1e-4, spec.height);
    for (let seg = 0; seg <= spec.radialSegments; seg++) {
      const u = seg / spec.radialSegments;
      const theta = u * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      positions.push(cos * radius, y, sin * radius);
      const ny = -drdy;
      const invLen = 1 / Math.hypot(1, ny);
      normals.push(cos * invLen, ny * invLen, sin * invLen);
      uvs.push(u, spec.uvOffset + k);
    }
  }
  for (let ring = 0; ring < spec.rings; ring++) {
    for (let seg = 0; seg < spec.radialSegments; seg++) {
      const a = baseVertex + ring * cols + seg;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Build one instanced flame body mesh combining:
 * - an outer teardrop lathe shell (`uv.y ∈ [0, 1]`) for the orange/gold flame silhouette;
 * - a smaller inner lathe shell (`uv.y ∈ [1, 2]`) for the white-hot core.
 *
 * The two shells share one draw call and one material; triangle order renders the outer shell
 * before the inner core so no depth write is needed and flame instances stay order-friendly.
 */
export function buildFlameBodyMesh(id: string, options: FlameBodyMeshOptions = {}): Mesh {
  const radialSegments = options.radialSegments ?? 10;
  const outerRings = options.outerRings ?? 9;
  const innerRings = options.innerRings ?? 6;
  const coreRadiusScale = options.coreRadiusScale ?? 0.54;
  const coreHeightScale = options.coreHeightScale ?? 0.72;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  appendLatheShell(positions, normals, uvs, indices, {
    radialSegments,
    rings: outerRings,
    height: 1,
    radiusScale: 1,
    radiusShape: outerFlameRadius,
    uvOffset: 0,
  });
  appendLatheShell(positions, normals, uvs, indices, {
    radialSegments,
    rings: innerRings,
    height: coreHeightScale,
    radiusScale: coreRadiusScale * 0.9,
    radiusShape: outerFlameRadius,
    uvOffset: 1,
  });

  const vertices = createInterleavedVertexBuffer(
    Float32Array.from(positions),
    Float32Array.from(normals),
    Float32Array.from(uvs),
  );
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices,
      indices: createIndexArray(indices, vertices.vertexCount),
    }),
  ]);
}
