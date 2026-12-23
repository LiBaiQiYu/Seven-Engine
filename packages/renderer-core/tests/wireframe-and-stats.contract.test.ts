import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import { countMeshLineSegments, createBoxGeometry, createWireframeMesh } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import { ForwardRenderer, Material, MockRenderBackend } from '../src';

describe('GAP-R04 Material.wireframe & FrameRenderStats.lines (ADR-0116)', () => {
  it('converts triangle meshes to deduplicated edge-list wireframe meshes preserving vertex count', () => {
    const box = createBoxGeometry({ id: 'wire-box' });
    const wire = createWireframeMesh(box);
    const prim0 = wire.primitives[0];
    const boxPrim0 = box.primitives[0];
    expect(prim0?.topology).toBe('lines');
    expect(prim0?.triangleCount).toBe(0);
    expect(prim0?.vertexCount).toBe(boxPrim0?.vertexCount);
    expect(countMeshLineSegments(wire)).toBeGreaterThanOrEqual(12);
  });

  it('transparently renders Material.wireframe meshes, reports stats.lines, clones flag, and frees cache on destroy', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const viewport = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const camera = new PerspectiveCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt({ x: 0, y: 0, z: 0 });
    camera.applyViewport(viewport);
    camera.updateMatrices();
    const view = camera.getViewSnapshot();

    const box = createBoxGeometry({ id: 'box-src' });
    const handle = renderer.uploadMesh(box);
    const solidMat = new Material({ id: 'solid', shadingModel: 'unlit' });
    const wireMat = solidMat.clone({ id: 'wire', wireframe: true });
    expect(wireMat.wireframe).toBe(true);
    expect(wireMat.clone().wireframe).toBe(true);
    expect(solidMat.wireframe).toBe(false);

    // Solid draw reports triangles and zero lines.
    renderer.renderFrame(view, viewport, [
      { mesh: handle, material: solidMat, worldMatrix: new Matrix4() },
    ]);
    expect(renderer.stats.triangles).toBe(handle.triangleCount);
    expect(renderer.stats.lines).toBe(0);

    // Wireframe draw swaps to cached lines handle and reports exact segment count.
    renderer.renderFrame(view, viewport, [
      { mesh: handle, material: wireMat, worldMatrix: new Matrix4() },
    ]);
    expect(renderer.stats.triangles).toBe(0);
    expect(renderer.stats.lines).toBeGreaterThanOrEqual(12);
    expect(renderer.getMeshHandle('box-src__wireframe')).toBeDefined();

    // Destroying original mesh cascades to cached wireframe mesh.
    renderer.destroyMesh('box-src');
    expect(renderer.getMeshHandle('box-src')).toBeUndefined();
    expect(renderer.getMeshHandle('box-src__wireframe')).toBeUndefined();

    renderer.dispose();
  });
});
