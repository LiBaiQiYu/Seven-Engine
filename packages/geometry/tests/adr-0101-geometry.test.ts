import { describe, expect, it } from 'vitest';
import { Matrix4, Ray, Vector3 } from '@ure/math';
import {
  MeshPrimitive,
  OBB,
  VERTEX_ATTRIBUTE_LOCATIONS,
  buildMeshBVH,
  cleanDegenerateTriangles,
  clipPolygon2D,
  computeBoxUV,
  computeConvexHull,
  computeCreasedNormals,
  createBoxGeometry,
  createCylinderGeometry,
  createExtendedVertexBuffer,
  createLatheGeometry,
  createLoftGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  createTLASInstance,
  createWireframeIndices,
  extrudeShape2D,
  generateGridMatrices,
  generateLinearStackMatrices,
  generateTangents,
  intersectMeshBVH,
  intersectSceneTLAS,
  quantizeNormalizedAttribute,
  rectLoop2D,
  refitMeshBVH,
  subdivideMeshMidpoint,
  svgPathToLoops2D,
  transformMeshPrimitive,
  weldVertices,
} from '../src/index';

describe('ADR-0101 @ure/geometry complete upgrade', () => {
  it('supports TEXCOORD_1=12, extended buffers, tangents, quantization, UV, weld, and wireframe', () => {
    expect(VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_1).toBe(12);
    const box = createBoxGeometry({
      width: 2,
      height: 2,
      depth: 2,
      widthSegments: 2,
      heightSegments: 2,
      depthSegments: 2,
      uvScale: [2, 3],
    });
    const prim = box.primitives[0];
    if (!prim) throw new Error('expected prim');
    expect(prim.triangleCount).toBe(6 * 4 * 2);

    const tangents = generateTangents(prim.vertices, prim.indices);
    expect(tangents.length).toBe(prim.vertexCount * 4);
    const colors = new Float32Array(prim.vertexCount * 4).fill(0.5);
    const uv1 = computeBoxUV(prim.vertices, 0.5);
    const ext = createExtendedVertexBuffer({
      positions: new Float32Array(prim.vertexCount * 3),
      normals: new Float32Array(prim.vertexCount * 3),
      uvs: uv1,
      tangents,
      colors,
      uv1,
    });
    expect(ext.attributes.map((a) => a.semantic)).toEqual([
      'POSITION',
      'NORMAL',
      'TEXCOORD_0',
      'TANGENT',
      'COLOR_0',
      'TEXCOORD_1',
    ]);
    const q8 = quantizeNormalizedAttribute([0, 0.5, 1], 'uint8');
    expect(Array.from(q8)).toEqual([0, 128, 255]);
    const wire = createWireframeIndices(prim.indices, prim.vertexCount);
    expect(wire.length % 2).toBe(0);
    expect(wire.length).toBeGreaterThan(0);

    const welded = weldVertices(prim.vertices, prim.indices);
    expect(welded.vertices.vertexCount).toBeLessThanOrEqual(prim.vertexCount);
    const cleaned = cleanDegenerateTriangles(prim.vertices, prim.indices);
    expect(cleaned.length).toBe(prim.indices?.length);
  });

  it('supports parametric plane, sphere dome, cylinder slices/axis, multi-bevel extrude, lathe & loft', () => {
    const rightPlane = createPlaneGeometry({ facing: 'right', uvScale: [4, 2] });
    expect(rightPlane.primitives[0]?.vertices.data[3]).toBeCloseTo(1);

    const dome = createSphereGeometry({ phiLength: Math.PI * 0.5, thetaLength: Math.PI });
    expect(dome.bounds.min.y).toBeGreaterThanOrEqual(-1e-4);

    const cyl = createCylinderGeometry({
      heightSegments: 3,
      thetaLength: Math.PI,
      openTop: true,
      openBottom: false,
      axis: 'x',
    });
    expect(cyl.totalTriangleCount).toBeGreaterThan(6);

    const plate = extrudeShape2D(rectLoop2D(-1, -1, 1, 1), [], {
      depth: 1,
      bevelThickness: 0.15,
      bevelSize: 0.1,
      bevelSegments: 3,
    });
    expect(plate.triangleCount).toBeGreaterThan(30);

    const lathe = createLatheGeometry(
      [
        [0.2, 0],
        [0.5, 0.5],
        [0.3, 1],
      ],
      { segments: 12 },
    );
    expect(lathe.triangleCount).toBe(12 * 2 * 2);

    const loft = createLoftGeometry([
      [
        [-1, 0, -1],
        [1, 0, -1],
        [1, 0, 1],
        [-1, 0, 1],
      ],
      [
        [-0.5, 1, -0.5],
        [0.5, 1, -0.5],
        [0.5, 1, 0.5],
        [-0.5, 1, 0.5],
      ],
    ]);
    expect(loft.triangleCount).toBe(8);
  });

  it('clips 2D polygons, parses SVG paths, generates stacks/grids, creases normals, and subdivides', () => {
    const clipped = clipPolygon2D(rectLoop2D(-2, -2, 2, 2), rectLoop2D(-1, -1, 1, 1));
    expect(clipped.length).toBe(4);
    const loops = svgPathToLoops2D('M 0 0 L 10 0 V 10 H 0 Z');
    expect(loops).toHaveLength(1);
    expect(loops[0]?.length).toBe(4);
    expect(generateLinearStackMatrices(5, [0, 0, 0], [1, 0, 0])).toHaveLength(5);
    expect(generateGridMatrices(3, 2, 2, 2)).toHaveLength(6);

    const boxPrim = createBoxGeometry().primitives[0];
    if (!boxPrim) throw new Error('expected box prim');
    const creased = computeCreasedNormals(boxPrim, Math.PI / 6);
    expect(creased.vertexCount).toBe(boxPrim.triangleCount * 3);
    const sub = subdivideMeshMidpoint(boxPrim);
    expect(sub.triangleCount).toBe(boxPrim.triangleCount * 4);
  });

  it('preserves/flips tangent handedness on det<0 transform, computes OBB/hull, refits BVH & TLAS', () => {
    const ext = createExtendedVertexBuffer({
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 0, 1, 0, 0, 1],
      tangents: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1],
      colors: [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1],
      uv1: [0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
    });
    const basePrim = createBoxGeometry().primitives[0];
    if (!basePrim) throw new Error('expected base prim');
    const triPrim = new MeshPrimitive({
      id: 'tri_ext',
      vertices: ext,
      indices: new Uint16Array([0, 1, 2]),
    });
    const mirPrim = transformMeshPrimitive(triPrim, new Matrix4().makeScale(-1, 1, 1));
    const tanAttr = mirPrim.vertices.attributes.find((a) => a.semantic === 'TANGENT');
    expect(tanAttr).toBeDefined();
    expect(mirPrim.vertices.data[(tanAttr?.offsetBytes ?? 0) / 4 + 3]).toBe(-1);

    const obb = OBB.fromAABBAndMatrix(basePrim.bounds, new Matrix4().makeTranslation(5, 0, 0));
    const hitT = obb.intersectRay(new Ray(new Vector3(5, 0, 5), new Vector3(0, 0, -1)));
    expect(hitT).toBeCloseTo(4.5, 4);

    const hull = computeConvexHull(basePrim);
    expect(hull.indices.length / 3).toBeGreaterThanOrEqual(12);

    const bvh = buildMeshBVH(basePrim);
    if (!bvh) throw new Error('expected bvh');
    refitMeshBVH(bvh);
    const localHit = intersectMeshBVH(bvh, new Ray(new Vector3(0, 0, 3), new Vector3(0, 0, -1)));
    expect(localHit).not.toBeNull();

    const instA = createTLASInstance('a', bvh, new Matrix4().makeTranslation(-4, 0, 0));
    const instB = createTLASInstance('b', bvh, new Matrix4().makeTranslation(4, 0, 0));
    const tlasHit = intersectSceneTLAS(
      [instA, instB],
      new Ray(new Vector3(4, 0, 6), new Vector3(0, 0, -1)),
    );
    expect(tlasHit?.instanceId).toBe('b');
    expect(tlasHit?.distance).toBeCloseTo(5.5, 4);
  });
});
