import { Matrix4, Ray, Vector3 } from '@ure/math';
import { describe, expect, it } from 'vitest';
import {
  type MeshPrimitive,
  circleLoop2D,
  computeVertexNormals,
  createBoxGeometry,
  createRoundedBoxGeometry,
  createTorusGeometry,
  createTubeGeometry,
  extrudeShape2D,
  intersectMeshRay,
  mergeMeshPrimitives,
  rectLoop2D,
  roundedRectLoop2D,
  transformMeshPrimitive,
  triangulatePolygon2D,
} from '../src/index';

function triangleNormalZ(
  pts: readonly (readonly [number, number])[],
  i0: number,
  i1: number,
  i2: number,
): number {
  const a = pts[i0] ?? [0, 0];
  const b = pts[i1] ?? [0, 0];
  const c = pts[i2] ?? [0, 0];
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function assertOutwardWinding(prim: MeshPrimitive, minDot: number): void {
  const d = prim.vertices.data;
  const st = prim.vertices.strideBytes / 4;
  const nAttr = prim.vertices.attributes.find((a) => a.semantic === 'NORMAL');
  const ix = prim.indices;
  expect(nAttr).toBeDefined();
  expect(ix).toBeDefined();
  if (!nAttr || !ix) return;
  const nOff = nAttr.offsetBytes / 4;
  for (let t = 0; t < prim.triangleCount; t++) {
    const i0 = ix[t * 3] ?? 0;
    const i1 = ix[t * 3 + 1] ?? 0;
    const i2 = ix[t * 3 + 2] ?? 0;
    const a = new Vector3(d[i0 * st] ?? 0, d[i0 * st + 1] ?? 0, d[i0 * st + 2] ?? 0);
    const b = new Vector3(d[i1 * st] ?? 0, d[i1 * st + 1] ?? 0, d[i1 * st + 2] ?? 0);
    const c = new Vector3(d[i2 * st] ?? 0, d[i2 * st + 1] ?? 0, d[i2 * st + 2] ?? 0);
    const gN = new Vector3().crossVectors(
      new Vector3().subVectors(b, a),
      new Vector3().subVectors(c, a),
    );
    if (gN.lengthSq() < 1e-8) continue;
    gN.normalize();
    const vN = new Vector3(
      d[i0 * st + nOff] ?? 0,
      d[i0 * st + nOff + 1] ?? 0,
      d[i0 * st + nOff + 2] ?? 0,
    );
    expect(gN.dot(vN)).toBeGreaterThan(minDot);
  }
}

describe('@ure/geometry ADR-0098 modeling & processing ops', () => {
  it('triangulates polygons with holes into CCW (+Z) triangles matching net area', () => {
    const outer = rectLoop2D(0, 0, 100, 100);
    const hole1 = rectLoop2D(10, 10, 30, 30);
    const hole2 = circleLoop2D(70, 50, 15, 16);
    const pts = [...outer, ...hole1, ...hole2];
    const tris = triangulatePolygon2D(outer, [hole1, hole2]);
    expect(tris.length).toBeGreaterThan(0);
    expect(tris.length % 3).toBe(0);

    let totalArea = 0;
    for (let i = 0; i < tris.length; i += 3) {
      const cross = triangleNormalZ(pts, tris[i] ?? 0, tris[i + 1] ?? 0, tris[i + 2] ?? 0);
      expect(cross).toBeGreaterThan(-1e-6);
      totalArea += cross * 0.5;
    }
    const expectedCircleArea = 16 * 0.5 * 15 * 15 * Math.sin((2 * Math.PI) / 16);
    const expected = 100 * 100 - 20 * 20 - expectedCircleArea;
    expect(totalArea).toBeCloseTo(expected, 2);
  });

  it('extrudes a rounded plate with hole and bevel with valid bounds and normals', () => {
    const outer = roundedRectLoop2D(0, 0, 80, 40, 6, 4);
    const hole = circleLoop2D(40, 20, 10, 16);
    const prim = extrudeShape2D(outer, [hole], { depth: 4, bevel: 0.5 });
    expect(prim.triangleCount).toBeGreaterThan(40);
    expect(prim.bounds.min.x).toBeCloseTo(0, 3);
    expect(prim.bounds.max.x).toBeCloseTo(80, 3);
    expect(prim.bounds.min.z).toBeCloseTo(0, 3);
    expect(prim.bounds.max.z).toBeCloseTo(4, 3);

    const holeHit = intersectMeshRay(prim, new Ray(new Vector3(40, 20, 20), new Vector3(0, 0, -1)));
    expect(holeHit).toBeNull();
    const solidHit = intersectMeshRay(
      prim,
      new Ray(new Vector3(12, 20, 20), new Vector3(0, 0, -1)),
    );
    expect(solidHit).not.toBeNull();
    expect(solidHit?.distance).toBeCloseTo(16, 3);
    assertOutwardWinding(prim, 0.95);
  });

  it('flips triangle winding and transforms normals with inverse-transpose when det < 0', () => {
    const box = createBoxGeometry({ width: 2, height: 4, depth: 6 }).primitives[0];
    expect(box).toBeDefined();
    if (!box) return;
    const mirror = new Matrix4().makeScale(-1, 2, 1);
    const flipped = transformMeshPrimitive(box, mirror);

    expect(flipped.bounds.min.x).toBeCloseTo(-1, 5);
    expect(flipped.bounds.max.x).toBeCloseTo(1, 5);
    expect(flipped.bounds.min.y).toBeCloseTo(-4, 5);
    expect(flipped.bounds.max.y).toBeCloseTo(4, 5);
    assertOutwardWinding(flipped, 0.99);
  });

  it('merges primitives, recomputes normals, and constructs rounded box, torus, and tube', () => {
    const rb = createRoundedBoxGeometry({ width: 10, height: 6, depth: 4, radius: 1, segments: 2 });
    const tor = createTorusGeometry({
      radius: 10,
      tubeRadius: 1,
      radialSegments: 8,
      tubularSegments: 16,
    });
    const tube = createTubeGeometry(
      [
        [0, 0, 0],
        [10, 0, 0],
        [10, 10, 0],
        [10, 10, 10],
      ],
      { radius: 1.5, radialSegments: 8, capEnds: true },
    );

    expect(rb.bounds.max.x).toBeCloseTo(5, 4);
    expect(tor.bounds.max.x).toBeCloseTo(11, 4);
    expect(tor.bounds.max.z).toBeCloseTo(1, 4);
    expect(tube.triangleCount).toBeGreaterThan(40);

    const merged = mergeMeshPrimitives([
      rb,
      { primitive: tor, matrix: new Matrix4().makeTranslation(0, 20, 0) },
    ]);
    expect(merged.triangleCount).toBe(rb.triangleCount + tor.triangleCount);

    const recomputed = computeVertexNormals(merged.vertices, merged.indices);
    expect(recomputed.vertexCount).toBe(merged.vertexCount);
    const hit = intersectMeshRay(rb, new Ray(new Vector3(0, 0, 20), new Vector3(0, 0, -1)));
    expect(hit).not.toBeNull();
    expect(hit?.distance).toBeCloseTo(18, 3);
  });
});
