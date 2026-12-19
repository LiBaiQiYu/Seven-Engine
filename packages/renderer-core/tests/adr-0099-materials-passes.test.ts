import { describe, expect, it } from 'vitest';
import {
  ForwardRenderer,
  MESH_INSTANCE_FLOATS,
  Material,
  MockRenderBackend,
  createShadowMaterial,
  packMeshInstance,
} from '../src/index';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';

describe('ADR-0099 materials & transparent instancing', () => {
  it('clones Material deeply and constructs shadow-only catcher defaults', () => {
    const base = new Material({
      id: 'base',
      baseColor: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
      uvScale: [2, 3],
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const copy = base.clone({ id: 'copy', roughness: 0.85 });
    copy.baseColor.r = 1;
    copy.uvScale[0] = 9;
    expect(base.baseColor.r).toBeCloseTo(0.2);
    expect(base.uvScale[0]).toBe(2);
    expect(copy.polygonOffsetFactor).toBe(-1);
    expect(copy.roughness).toBeCloseTo(0.85);

    const shadow = createShadowMaterial('floor', 0.55);
    expect(shadow.shadingModel).toBe('shadow-only');
    expect(shadow.isShadowOnly).toBe(true);
    expect(shadow.isTransparent).toBe(true);
    expect(shadow.depthWrite).toBe(false);
    expect(shadow.castShadow).toBe(false);
    expect(shadow.receiveShadow).toBe(true);
    expect(shadow.baseColor.a).toBeCloseTo(0.55);
  });

  it('routes transparent instancedMeshBatches to TransparentRenderPass and skips shadow pass', () => {
    const backend = new MockRenderBackend();
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = true;
    renderer.environment.sun.castShadow = true;
    renderer.environment.postProcess.enabled = false;

    const mesh = renderer.uploadMesh(createBoxGeometry({ width: 1, height: 1, depth: 1 }));
    const view = new Matrix4().makeTranslation(0, 0, -10);
    const proj = new Matrix4().perspective(Math.PI / 3, 16 / 9, 0.1, 100);
    const vp = new Matrix4().multiplyMatrices(proj, view);
    const camera = {
      viewMatrix: view,
      projectionMatrix: proj,
      viewProjectionMatrix: vp,
      frustum: new Frustum().setFromViewProjection(vp),
      worldPosition: new Vector3(0, 0, 10),
      near: 0.1,
      far: 100,
    };

    const makeBatch = (id: string, z: number, alphaMode: 'opaque' | 'blend') => {
      const data = new Float32Array(MESH_INSTANCE_FLOATS);
      packMeshInstance(data, 0, new Matrix4().makeTranslation(0, 0, z));
      return {
        id,
        mesh,
        material: new Material({
          id: `${id}_mat`,
          alphaMode,
          baseColor: { r: 1, g: 1, b: 1, a: alphaMode === 'blend' ? 0.3 : 1 },
        }),
        instanceData: data,
        instanceCount: 1,
      };
    };

    const stats = renderer.renderFrame(
      camera,
      computeViewportMetrics(
        { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
        QUALITY_PRESETS.quality,
      ),
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [
        makeBatch('opaque_b', 0, 'opaque'),
        makeBatch('trans_near', 4, 'blend'),
        makeBatch('trans_far', -5, 'blend'),
      ],
    );

    expect(stats.opaqueCalls).toBe(1);
    expect(stats.transparentCalls).toBe(2);
    expect(stats.instancedMeshCalls).toBe(3);
    expect(stats.shadowDrawCalls).toBe(1);
    renderer.dispose();
  });
});
