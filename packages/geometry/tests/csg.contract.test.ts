import { describe, expect, it } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  CsgSolid,
  Mesh,
  MeshPrimitive,
  computeMeshSignedVolume,
  createBoxGeometry,
  createCylinderGeometry,
  createInterleavedVertexBuffer,
  createSphereGeometry,
  csgIntersect,
  csgSubtract,
  csgUnion,
  transformMeshPrimitive,
} from '../src';

function translatedMesh(mesh: Mesh, x: number, y: number, z: number, name: string): Mesh {
  const m = new Matrix4().makeTranslation(x, y, z);
  return new Mesh(
    name,
    name,
    mesh.primitives.map((p) => transformMeshPrimitive(p, m, `${name}-p`)),
  );
}

function transformedMesh(mesh: Mesh, m: Matrix4, name: string): Mesh {
  return new Mesh(
    name,
    name,
    mesh.primitives.map((p) => transformMeshPrimitive(p, m, `${name}-p`)),
  );
}

function assertFiniteAttributes(mesh: Mesh): void {
  for (const prim of mesh.primitives) {
    const data = prim.vertices.data;
    for (let i = 0; i < data.length; i++) {
      expect(Number.isFinite(data[i])).toBe(true);
    }
  }
}

describe('ADR-0105 solid CSG boolean operations', () => {
  it('satisfies inclusion-exclusion volume identities for overlapping boxes', () => {
    const a = translatedMesh(createBoxGeometry({ width: 2, height: 2, depth: 2 }), 0, 0, 0, 'a');
    const b = translatedMesh(createBoxGeometry({ width: 2, height: 2, depth: 2 }), 1, 0, 0, 'b');

    const u = csgUnion(a, b);
    const i = csgIntersect(a, b);
    const s = csgSubtract(a, b);

    const va = computeMeshSignedVolume(a);
    const vb = computeMeshSignedVolume(b);
    const vu = computeMeshSignedVolume(u);
    const vi = computeMeshSignedVolume(i);
    const vs = computeMeshSignedVolume(s);

    expect(va).toBeCloseTo(8, 5);
    expect(vb).toBeCloseTo(8, 5);
    expect(vi).toBeCloseTo(4, 5);
    expect(vu).toBeCloseTo(12, 5);
    expect(vs).toBeCloseTo(4, 5);
    expect(vu + vi).toBeCloseTo(va + vb, 5);
    expect(vs).toBeCloseTo(va - vi, 5);
    assertFiniteAttributes(u);
    assertFiniteAttributes(i);
    assertFiniteAttributes(s);
  });

  it('handles disjoint solids via fast AABB path without altering volumes', () => {
    const a = translatedMesh(createBoxGeometry({ width: 1, height: 1, depth: 1 }), 0, 0, 0, 'a');
    const b = translatedMesh(createBoxGeometry({ width: 1, height: 1, depth: 1 }), 10, 0, 0, 'b');

    const u = csgUnion(a, b);
    const s = csgSubtract(a, b);
    const i = csgIntersect(a, b);

    expect(computeMeshSignedVolume(u)).toBeCloseTo(2, 5);
    expect(computeMeshSignedVolume(s)).toBeCloseTo(1, 5);
    expect(i.totalTriangleCount).toBe(0);
    expect(computeMeshSignedVolume(i)).toBe(0);
  });

  it('removes internal shared wall for touching coplanar faces (opposite normals)', () => {
    const a = translatedMesh(
      createBoxGeometry({ width: 1, height: 1, depth: 1 }),
      0.5,
      0.5,
      0.5,
      'a',
    );
    const b = translatedMesh(
      createBoxGeometry({ width: 1, height: 1, depth: 1 }),
      1.5,
      0.5,
      0.5,
      'b',
    );

    const u = csgUnion(a, b);
    const s = csgSubtract(a, b);
    const i = csgIntersect(a, b);

    expect(computeMeshSignedVolume(u)).toBeCloseTo(2, 5);
    expect(computeMeshSignedVolume(s)).toBeCloseTo(1, 5);
    expect(computeMeshSignedVolume(i)).toBeCloseTo(0, 5);
    // Shared internal wall (2 triangles) must be eliminated instead of kept inside union.
    expect(u.totalTriangleCount).toBeLessThan(a.totalTriangleCount + b.totalTriangleCount);
  });

  it('deduplicates identical overlapping solids cleanly', () => {
    const a = createBoxGeometry({ width: 1, height: 1, depth: 1 });
    const b = createBoxGeometry({ width: 1, height: 1, depth: 1 });

    const u = csgUnion(a, b);
    const s = csgSubtract(a, b);
    const i = csgIntersect(a, b);

    expect(computeMeshSignedVolume(u)).toBeCloseTo(1, 5);
    expect(u.totalTriangleCount).toBe(a.totalTriangleCount);
    expect(s.totalTriangleCount).toBe(0);
    expect(computeMeshSignedVolume(s)).toBe(0);
    expect(computeMeshSignedVolume(i)).toBeCloseTo(1, 5);
  });

  it('cuts a corner notch sharing three coplanar planes accurately', () => {
    const a = translatedMesh(createBoxGeometry({ width: 2, height: 2, depth: 2 }), 1, 1, 1, 'a');
    const b = translatedMesh(
      createBoxGeometry({ width: 1, height: 1, depth: 1 }),
      0.5,
      0.5,
      0.5,
      'b',
    );

    expect(computeMeshSignedVolume(csgSubtract(a, b))).toBeCloseTo(7, 5);
    expect(computeMeshSignedVolume(csgUnion(a, b))).toBeCloseTo(8, 5);
    expect(computeMeshSignedVolume(csgIntersect(a, b))).toBeCloseTo(1, 5);
  });

  it('carves a nested hollow cavity with inward-facing inner walls', () => {
    const outer = createBoxGeometry({ width: 2, height: 2, depth: 2 });
    const inner = createBoxGeometry({ width: 1, height: 1, depth: 1 });

    const hollow = csgSubtract(outer, inner);
    expect(computeMeshSignedVolume(hollow)).toBeCloseTo(7, 5);
    expect(computeMeshSignedVolume(csgUnion(outer, inner))).toBeCloseTo(8, 5);
    expect(computeMeshSignedVolume(csgIntersect(outer, inner))).toBeCloseTo(1, 5);
  });

  it('handles oblique rotated box cuts cleanly', () => {
    const a = createBoxGeometry({ width: 2, height: 2, depth: 2 });
    const rot = new Matrix4().compose(
      Vector3.ZERO,
      new Quaternion().fromEuler(0.35, Math.PI / 4, 0),
      Vector3.ONE,
    );
    const b = transformedMesh(
      createBoxGeometry({ width: 1.5, height: 3, depth: 1.5 }),
      rot,
      'oblique',
    );

    const u = csgUnion(a, b);
    const i = csgIntersect(a, b);
    const s = csgSubtract(a, b);

    const va = computeMeshSignedVolume(a);
    const vb = computeMeshSignedVolume(b);
    expect(computeMeshSignedVolume(u) + computeMeshSignedVolume(i)).toBeCloseTo(va + vb, 3);
    expect(computeMeshSignedVolume(s)).toBeCloseTo(va - computeMeshSignedVolume(i), 3);
    assertFiniteAttributes(s);
  });

  it('drills cylindrical through-holes and intersects curved spheres via immutable CsgSolid chaining', () => {
    const plate = createBoxGeometry({ width: 6, height: 1, depth: 3 });
    const hole = createCylinderGeometry({
      radiusTop: 0.5,
      radiusBottom: 0.5,
      height: 2,
      radialSegments: 24,
    });
    const h1 = translatedMesh(hole, -1.8, 0, 0, 'h1');
    const h2 = translatedMesh(hole, 0, 0, 0, 'h2');
    const h3 = translatedMesh(hole, 1.8, 0, 0, 'h3');

    const plateSolid = CsgSolid.fromMesh(plate);
    const drilled = plateSolid
      .subtract(CsgSolid.fromMesh(h1))
      .subtract(CsgSolid.fromMesh(h2))
      .subtract(CsgSolid.fromMesh(h3));

    // Immutability check: original plate solid is unchanged.
    expect(plateSolid.computeSignedVolume()).toBeCloseTo(18, 5);

    // 24-gon prism area inside plate height 1: 24 * 0.5 * r^2 * sin(2*pi/24)
    const polyHoleVol = 24 * 0.5 * 0.25 * Math.sin((2 * Math.PI) / 24) * 1;
    const mesh = drilled.toMesh({ id: 'drilled-plate', recomputeNormals: false });
    expect(computeMeshSignedVolume(mesh)).toBeCloseTo(18 - 3 * polyHoleVol, 2);
    assertFiniteAttributes(mesh);

    const box = createBoxGeometry({ width: 2, height: 2, depth: 2 });
    const sphere = createSphereGeometry({ radius: 1.25, widthSegments: 16, heightSegments: 12 });
    const rounded = csgIntersect(box, sphere);
    const vRounded = computeMeshSignedVolume(rounded);
    expect(vRounded).toBeGreaterThan(5.0);
    expect(vRounded).toBeLessThan(8.0);
    assertFiniteAttributes(rounded);
  });

  it('handles empty and non-triangle primitives safely without throwing', () => {
    const empty = new Mesh('empty', 'empty', []);
    const box = createBoxGeometry({ width: 1, height: 1, depth: 1 });
    const linePrim = new MeshPrimitive({
      id: 'line',
      topology: 'lines',
      vertices: createInterleavedVertexBuffer([0, 0, 0, 1, 0, 0]),
    });
    const lineMesh = new Mesh('line-mesh', 'line-mesh', [linePrim]);

    expect(computeMeshSignedVolume(csgUnion(empty, box))).toBeCloseTo(1, 5);
    expect(computeMeshSignedVolume(csgSubtract(box, empty))).toBeCloseTo(1, 5);
    expect(csgSubtract(empty, box).totalTriangleCount).toBe(0);
    expect(csgIntersect(empty, box).totalTriangleCount).toBe(0);
    expect(computeMeshSignedVolume(csgUnion(lineMesh, box))).toBeCloseTo(1, 5);
  });
});
