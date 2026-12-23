import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { MockRenderBackend } from '@ure/renderer-core';
import {
  ASSET_WORKER_TASKS,
  AsyncAssetParser,
  ForwardRenderer,
  Material,
  SceneOverlayRenderPass,
  countMeshLineSegments,
  createClippingPlane,
  createWireframeMesh,
} from '../src/advanced';

describe('@ure/graphics/advanced entry point contract (ADR-0120)', () => {
  it('re-exports full-pipeline rendering, material, geometry, and asset APIs', async () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const mat = new Material({
      id: 'adv-mat',
      shadingModel: 'unlit',
      wireframe: true,
      useVertexAlpha: true,
      clippingPlanes: [createClippingPlane(0, 1, 0, 0)],
    });
    expect(mat.wireframe).toBe(true);
    expect(mat.useVertexAlpha).toBe(true);
    expect(mat.clippingPlanes?.length).toBe(1);

    const box = createBoxGeometry({ id: 'adv-box' });
    const wire = createWireframeMesh(box);
    expect(countMeshLineSegments(wire)).toBeGreaterThan(0);

    const overlay = new SceneOverlayRenderPass({ collectItems: () => {} });
    renderer.insertPassBefore('postprocess', overlay);
    expect(renderer.getPass(overlay.name)).toBe(overlay);

    const vp = computeViewportMetrics(
      { logicalWidth: 4, logicalHeight: 4, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    backend.beginFrame(vp, {
      clearColor: true,
      clearDepth: true,
      color: { r: 0, g: 0.25, b: 0.5, a: 1 },
      depth: 1,
    });
    backend.endFrame();
    const shot = await renderer.captureFrame();
    expect(shot?.width).toBe(4);
    expect(shot?.format).toBe('rgba8');

    const parser = new AsyncAssetParser();
    expect(ASSET_WORKER_TASKS.PARSE_GLB).toBe('ure.assets.parseGlb');
    parser.dispose();
    renderer.dispose();
  });
});
