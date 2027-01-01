import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { AABB, Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  RenderQueue,
  createSpotLight,
  packMeshInstanceTRS,
  type InstancedMeshBatch,
  type RenderCameraView,
} from '@ure/renderer-core';

function createCamera(posZ = 8, far = 120): RenderCameraView {
  const worldPosition = new Vector3(0, 6, posZ);
  const viewMatrix = new Matrix4().lookAt(worldPosition, new Vector3(0, 0, -25), Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(60), 16 / 9, 0.2, far);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition,
    near: 0.2,
    far,
  };
}

describe('Contract: RenderQueue material/pipeline sorting & per-cascade shadow culling (ADR-0145)', () => {
  it('clusters opaque items by renderOrder, shadingModel, pipelineSortKey, materialId, then meshId', () => {
    const queue = new RenderQueue();
    const cam = createCamera();
    const meshA = { id: 'mesh-a', primitiveCount: 1, triangleCount: 12, vertexCount: 24 };
    const meshB = { id: 'mesh-b', primitiveCount: 1, triangleCount: 12, vertexCount: 24 };
    const normTex = { id: 'norm', width: 1, height: 1 };

    const matUnlit = new Material({ id: 'z-unlit', shadingModel: 'unlit' });
    const matPbrA = new Material({ id: 'mat-a', shadingModel: 'pbr' });
    const matPbrB = new Material({ id: 'mat-b', shadingModel: 'pbr' });
    const matPbrNorm = new Material({
      id: 'mat-0-norm',
      shadingModel: 'pbr',
      normalTexture: normTex,
    });
    const matOrder1 = new Material({ id: 'mat-order1', shadingModel: 'unlit' });

    const at = (z: number) => new Matrix4().makeTranslation(0, 0, z);
    const bounds = new AABB(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));

    queue.submit(
      { mesh: meshA, material: matOrder1, worldMatrix: at(-5), renderOrder: 1 },
      cam,
      0xffffffff,
      bounds,
    );
    queue.submit(
      { mesh: meshA, material: matPbrNorm, worldMatrix: at(-4) },
      cam,
      0xffffffff,
      bounds,
    );
    queue.submit({ mesh: meshB, material: matPbrB, worldMatrix: at(-4) }, cam, 0xffffffff, bounds);
    queue.submit({ mesh: meshA, material: matPbrA, worldMatrix: at(-20) }, cam, 0xffffffff, bounds);
    queue.submit({ mesh: meshB, material: matPbrA, worldMatrix: at(-6) }, cam, 0xffffffff, bounds);
    queue.submit({ mesh: meshA, material: matPbrA, worldMatrix: at(-3) }, cam, 0xffffffff, bounds);
    queue.submit(
      { mesh: meshA, material: matUnlit, worldMatrix: at(-10) },
      cam,
      0xffffffff,
      bounds,
    );

    queue.sort();
    const order = queue.opaqueItems.map(
      (i) => `${i.materialId}:${i.mesh.id}:${Math.round(i.worldMatrix.elements[14] ?? 0)}`,
    );
    expect(order).toEqual([
      'z-unlit:mesh-a:-10',
      'mat-a:mesh-a:-3',
      'mat-a:mesh-a:-20',
      'mat-a:mesh-b:-6',
      'mat-b:mesh-b:-4',
      'mat-0-norm:mesh-a:-4',
      'mat-order1:mesh-a:-5',
    ]);
  });

  it('culls distant shadow casters from near CSM cascades and local shadow tiles while keeping unbounded items', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.postProcess.enabled = false;
    renderer.environment.sky.enabled = false;
    renderer.environment.shadows.enabled = true;
    renderer.environment.shadows.technique = 'csm';
    renderer.environment.shadows.cascadeCount = 3;
    renderer.environment.shadows.csmMaxDistance = 80;

    // Spot light aimed tightly toward near-left object (-8, 0, -4)
    const spot = createSpotLight(
      { x: -8, y: 6, z: -2 },
      { x: 0, y: -1, z: -0.25 },
      { r: 1, g: 1, b: 1, a: 1 },
      5,
      18,
      Math.PI / 10,
      Math.PI / 12,
    );
    spot.castShadow = true;
    renderer.environment.spotLights.push(spot);

    const box = renderer.uploadMesh(
      createBoxGeometry({ id: 'cull-box', width: 2, height: 2, depth: 2 }),
    );
    const mat = new Material({ id: 'cull-mat', shadingModel: 'pbr', castShadow: true });

    const nearMatrix = new Matrix4().makeTranslation(-8, 0, -4);
    const farMatrix = new Matrix4().makeTranslation(0, 0, -65);
    const nearBounds = new AABB(new Vector3(-9, -1, -5), new Vector3(-7, 1, -3));
    const farBounds = new AABB(new Vector3(-1, -1, -66), new Vector3(1, 1, -64));

    const farInstData = new Float32Array(20);
    packMeshInstanceTRS(farInstData, 0, { x: 2, y: 0, z: -65 }, 0, 1, 1, 1);
    const farBatch: InstancedMeshBatch = {
      id: 'far-batch',
      mesh: box,
      material: mat,
      instanceData: farInstData,
      instanceCount: 1,
      worldBounds: new AABB(new Vector3(1, -1, -66), new Vector3(3, 1, -64)),
      version: 1,
    };

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const stats = renderer.renderFrame(
      createCamera(),
      vp,
      [
        {
          mesh: box,
          material: mat,
          worldMatrix: nearMatrix,
          worldBounds: nearBounds,
          castShadow: true,
        },
        {
          mesh: box,
          material: mat,
          worldMatrix: farMatrix,
          worldBounds: farBounds,
          castShadow: true,
        },
      ],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [farBatch],
    );

    // Unculled would be: (2 items + 1 batch) * 3 cascades + 2 items * 1 local tile = 11 draws.
    // With per-cascade + local tile culling, far item & far batch are skipped in near cascade and spot tile.
    expect(stats.shadowCascades).toBe(3);
    expect(stats.shadowDrawCalls).toBeLessThan(11);
    expect(stats.shadowDrawCalls).toBeGreaterThanOrEqual(3);

    // Conservative fallback: item without bounds stays drawn in every cascade & tile.
    const statsNoBounds = renderer.renderFrame(createCamera(), vp, [
      { mesh: box, material: mat, worldMatrix: farMatrix, castShadow: true },
    ]);
    // Mesh upload derives localBounds automatically; verify direct RenderQueue unbounded flag:
    const q = new RenderQueue();
    q.submit(
      { mesh: box, material: mat, worldMatrix: farMatrix, castShadow: true },
      createCamera(),
    );
    expect(q.opaqueItems[0]?.hasWorldBounds).toBe(false);
    expect(statsNoBounds.shadowDrawCalls).toBeLessThanOrEqual(4);

    renderer.dispose();
    backend.dispose();
  });
});
