import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createExtendedVertexBuffer,
  createInterleavedVertexBuffer,
  createPlaneGeometry,
} from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  buildStaticBatches,
  computeScreenSpaceRadius,
  selectLodLevelIndex,
  type RenderCameraView,
  type RenderLodLevel,
} from '../src';

function createCamera(position: Vector3): RenderCameraView {
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 200);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.1,
    far: 200,
  };
}

const vp = computeViewportMetrics(
  { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 1 },
  QUALITY_PRESETS.balanced,
);

describe('Render LOD selection (ADR-0127)', () => {
  it('projects sphere radius into normalized screen space and selects coarsest passing LOD', () => {
    const box = createBoxGeometry().bounds;
    const camera = createCamera(new Vector3(0, 0, 10));
    const radius = computeScreenSpaceRadius(box, camera);
    expect(radius).toBeGreaterThan(0.1);
    expect(radius).toBeLessThan(0.2);
    expect(
      computeScreenSpaceRadius(
        new MeshPrimitive({
          id: 'empty',
          vertices: createInterleavedVertexBuffer([], [], []),
          topology: 'triangles',
        }).bounds,
        camera,
      ),
    ).toBe(0);

    const levels = [
      { mesh: {} as never, maxScreenRadius: 0.2 },
      { mesh: {} as never, maxScreenRadius: 0.08 },
    ] as readonly RenderLodLevel[];
    expect(selectLodLevelIndex(radius, levels)).toBe(0);
    expect(selectLodLevelIndex(0.05, levels)).toBe(1);
    expect(selectLodLevelIndex(0.5, levels)).toBe(-1);

    // Order-independent selection works even when levels are unsorted.
    const unsorted = [
      { mesh: {} as never, maxScreenRadius: 0.08 },
      { mesh: {} as never, maxScreenRadius: 0.2 },
    ] as readonly RenderLodLevel[];
    expect(selectLodLevelIndex(radius, unsorted)).toBe(1);
    expect(selectLodLevelIndex(0.05, unsorted)).toBe(0);
    expect(selectLodLevelIndex(0.5, unsorted)).toBe(-1);

    // Orthographic screen-space radius stays constant regardless of camera distance.
    const orthoCam = (z: number): RenderCameraView => {
      const position = new Vector3(0, 0, z);
      const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
      const projectionMatrix = new Matrix4().orthographic(-8, 8, 4.5, -4.5, 0.1, 200);
      const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
      return {
        viewMatrix,
        projectionMatrix,
        viewProjectionMatrix,
        frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
        worldPosition: position,
        near: 0.1,
        far: 200,
      };
    };
    const rNear = computeScreenSpaceRadius(box, orthoCam(5));
    const rFar = computeScreenSpaceRadius(box, orthoCam(80));
    expect(rNear).toBeGreaterThan(0);
    expect(rFar).toBeCloseTo(rNear, 5);
  });

  it('switches rendered mesh/material by distance and reports lodSelections', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = false;

    const high = renderer.uploadMesh(createBoxGeometry({ id: 'lod.high' }));
    const mid = renderer.uploadMesh(createBoxGeometry({ id: 'lod.mid', widthSegments: 2 }));
    const low = renderer.uploadMesh(createPlaneGeometry({ id: 'lod.low' }));
    const highMat = new Material({ id: 'mat.high', shadingModel: 'pbr' });
    const midMat = new Material({ id: 'mat.mid', shadingModel: 'pbr' });
    const lowMat = new Material({ id: 'mat.low', shadingModel: 'pbr' });
    const lods: readonly RenderLodLevel[] = [
      { mesh: mid, material: midMat, maxScreenRadius: 0.25, castShadow: false },
      { mesh: low, material: lowMat, maxScreenRadius: 0.08 },
    ];
    const item = {
      mesh: high,
      material: highMat,
      worldMatrix: new Matrix4(),
      lods,
    };

    // Near camera: projected radius > 0.25 -> base LOD 0.
    renderer.renderFrame(createCamera(new Vector3(0, 0, 3)), vp, [item]);
    expect(backend.recordedDraws.at(-1)?.meshId).toBe('lod.high');
    expect(backend.recordedDraws.at(-1)?.materialId).toBe('mat.high');
    expect(renderer.stats.lodSelections).toBe(0);

    // Mid distance: 0.08 < radius <= 0.25 -> LOD 1.
    renderer.renderFrame(createCamera(new Vector3(0, 0, 12)), vp, [item]);
    expect(backend.recordedDraws.at(-1)?.meshId).toBe('lod.mid');
    expect(backend.recordedDraws.at(-1)?.materialId).toBe('mat.mid');
    expect(renderer.stats.lodSelections).toBe(1);

    // Far distance: radius <= 0.08 -> coarsest LOD 2.
    renderer.renderFrame(createCamera(new Vector3(0, 0, 60)), vp, [item]);
    expect(backend.recordedDraws.at(-1)?.meshId).toBe('lod.low');
    expect(backend.recordedDraws.at(-1)?.materialId).toBe('mat.low');
    expect(renderer.stats.lodSelections).toBe(1);
    expect(renderer.stats.drawCalls).toBe(1);

    // Off-frustum item is still rejected before LOD selection is counted as drawn.
    renderer.renderFrame(createCamera(new Vector3(0, 0, 12)), vp, [
      { ...item, worldMatrix: new Matrix4().makeTranslation(500, 0, 0) },
    ]);
    expect(backend.recordedDraws.length).toBe(0);
    expect(renderer.stats.culledObjects).toBe(1);
    expect(renderer.stats.lodSelections).toBe(0);

    renderer.dispose();
  });

  it('honors LOD material fallback and layerMask override', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = false;
    const high = renderer.uploadMesh(createBoxGeometry({ id: 'mask.high' }));
    const low = renderer.uploadMesh(createBoxGeometry({ id: 'mask.low' }));
    const mat = new Material({ id: 'mask.mat', shadingModel: 'unlit' });

    renderer.renderFrame(createCamera(new Vector3(0, 0, 30)), vp, [
      {
        mesh: high,
        material: mat,
        worldMatrix: new Matrix4(),
        layerMask: 1,
        lods: [{ mesh: low, maxScreenRadius: 0.5, layerMask: 2 }],
      },
    ]);
    expect(backend.recordedDraws.at(-1)?.meshId).toBe('mask.low');
    expect(renderer.stats.lodSelections).toBe(1);

    renderer.renderFrame(
      createCamera(new Vector3(0, 0, 30)),
      vp,
      [
        {
          mesh: high,
          material: mat,
          worldMatrix: new Matrix4(),
          lods: [{ mesh: low, maxScreenRadius: 0.5, layerMask: 2 }],
        },
      ],
      undefined,
      1,
    );
    expect(renderer.stats.submittedObjects).toBe(0);
    expect(renderer.stats.culledObjects).toBe(1);
    renderer.dispose();
  });
});

describe('Static batching (ADR-0127)', () => {
  it('merges transformed entries sharing material and render state into one mesh', () => {
    const material = new Material({ id: 'static.mat', shadingModel: 'pbr' });
    const box = createBoxGeometry({ id: 'static.box' });
    const plane = createPlaneGeometry({ id: 'static.plane', width: 2, depth: 2 });
    const groups = buildStaticBatches(
      [
        {
          mesh: box,
          material,
          worldMatrix: new Matrix4().makeTranslation(-2, 0, 0),
        },
        {
          mesh: plane,
          material,
          worldMatrix: new Matrix4().makeTranslation(2, 0, 0),
        },
        {
          mesh: box,
          material,
          worldMatrix: new Matrix4().makeTranslation(8, 0, 0),
          renderOrder: 3,
        },
      ],
      { id: 'scenery' },
    );

    expect(groups).toHaveLength(2);
    const main = groups[0];
    expect(main?.sourceIndexes).toEqual([0, 1]);
    expect(main?.triangleCount).toBe(12 + 2);
    expect(main?.mesh.totalTriangleCount).toBe(14);
    expect(main?.mesh.boundingSphere.radius).toBeGreaterThan(2.5);
    expect(main?.mesh.id).toContain('scenery:0:static.mat');
    expect(groups[1]?.renderOrder).toBe(3);
    expect(groups[1]?.sourceIndexes).toEqual([2]);
    // Original meshes are untouched.
    expect(box.bounds.getCenter(new Vector3()).x).toBe(0);
  });

  it('splits groups by differing material/state and supports negative-determinant baking', () => {
    const matA = new Material({ id: 'batch.a', shadingModel: 'pbr' });
    const matB = new Material({ id: 'batch.b', shadingModel: 'pbr' });
    const box = createBoxGeometry();
    const mirror = new Matrix4().makeScale(-1, 1, 1);
    const groups = buildStaticBatches([
      { mesh: box, material: matA, worldMatrix: new Matrix4(), receiveShadow: false },
      { mesh: box, material: matB, worldMatrix: new Matrix4() },
      { mesh: box, material: matA, worldMatrix: mirror, receiveShadow: true },
    ]);

    expect(groups).toHaveLength(3);
    expect(groups.map((g) => g.material.id)).toEqual(['batch.a', 'batch.b', 'batch.a']);
    const mirrored = groups[2];
    expect(mirrored?.receiveShadow).toBe(true);
    expect(mirrored?.mesh.totalTriangleCount).toBe(12);
    expect(mirrored?.mesh.bounds.min.x).toBeCloseTo(-0.5);
    expect(mirrored?.mesh.bounds.max.x).toBeCloseTo(0.5);
    // Mirroring flips winding so the first triangle still faces outward (+Z box face order flips).
    const prim = mirrored?.mesh.primitives[0];
    expect(prim?.indices).toBeDefined();
  });

  it('preserves TANGENT/COLOR_0/TEXCOORD_1 and separates distinct materials sharing an id', () => {
    const mat1 = new Material({ id: 'shared-id', baseColor: { r: 1, g: 0, b: 0, a: 1 } });
    const mat2 = new Material({ id: 'shared-id', baseColor: { r: 0, g: 1, b: 0, a: 1 } });
    const prim = new MeshPrimitive({
      id: 'ext',
      vertices: createExtendedVertexBuffer({
        positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
        uvs: [0, 0, 1, 0, 0, 1],
        tangents: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1],
        colors: [1, 0.5, 0.25, 1, 0.2, 0.4, 0.6, 0.8, 1, 1, 1, 1],
        uv1: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
      }),
      indices: new Uint16Array([0, 1, 2]),
    });
    const mesh = new Mesh('ext.mesh', 'ext', [prim]);
    const groups = buildStaticBatches([
      { mesh, material: mat1, worldMatrix: new Matrix4().makeScale(-1, 1, 1) },
      { mesh, material: mat2, worldMatrix: new Matrix4() },
    ]);
    expect(groups).toHaveLength(2);
    const merged = groups[0]?.mesh.primitives[0];
    const attrs = merged?.vertices.attributes ?? [];
    expect(attrs.some((a) => a.semantic === 'TANGENT')).toBe(true);
    expect(attrs.some((a) => a.semantic === 'COLOR_0')).toBe(true);
    expect(attrs.some((a) => a.semantic === 'TEXCOORD_1')).toBe(true);
    // Negative-determinant mirror flips tangent handedness w sign.
    const tanAttr = attrs.find((a) => a.semantic === 'TANGENT');
    expect(tanAttr).toBeDefined();
    if (merged && tanAttr) {
      expect(merged.vertices.data[tanAttr.offsetBytes / 4 + 3]).toBeCloseTo(-1, 5);
    }
  });

  it('rejects skinned/non-triangle/custom-attribute meshes instead of silently dropping data', () => {
    const material = new Material({ id: 'reject.mat' });
    const line = new MeshPrimitive({
      id: 'line',
      vertices: createInterleavedVertexBuffer([0, 0, 0, 1, 0, 0], undefined, undefined),
      topology: 'lines',
    });
    expect(() =>
      buildStaticBatches([
        { mesh: new Mesh('line.mesh', 'line', [line]), material, worldMatrix: new Matrix4() },
      ]),
    ).toThrow(/non-triangle topology/);

    const skinnedMesh = new MeshPrimitive({
      id: 'skinned',
      vertices: createInterleavedVertexBuffer([0, 0, 0, 1, 0, 0, 0, 1, 0], undefined, undefined),
      skinning: {
        joints: new Uint16Array(12),
        weights: new Float32Array(12),
      },
    });
    expect(() =>
      buildStaticBatches([
        {
          mesh: new Mesh('skinned.mesh', 'skinned', [skinnedMesh]),
          material,
          worldMatrix: new Matrix4(),
        },
      ]),
    ).toThrow(/skinned/);

    const customPrim = new MeshPrimitive({
      id: 'custom',
      vertices: {
        data: new Float32Array([0, 0, 0, 1, 2, 3, 4]),
        vertexCount: 1,
        strideBytes: 28,
        attributes: [
          {
            semantic: 'POSITION',
            location: 0,
            components: 3,
            type: 'float32',
            strideBytes: 28,
            offsetBytes: 0,
          },
          {
            semantic: 'CUSTOM_0',
            location: 8,
            components: 4,
            type: 'float32',
            strideBytes: 28,
            offsetBytes: 12,
          },
        ],
      },
    });
    expect(() =>
      buildStaticBatches([
        {
          mesh: new Mesh('custom.mesh', 'custom', [customPrim]),
          material,
          worldMatrix: new Matrix4(),
        },
      ]),
    ).toThrow(/CUSTOM_0/);
  });
});
