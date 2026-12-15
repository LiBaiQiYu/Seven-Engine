import { expect, it, vi } from 'vitest';
import { Frustum, Vector3 } from '@ure/math';
import { Heightmap, Terrain } from '@ure/terrain';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import { createTerrainSubmissions } from '../../apps/examples/terrain-submissions';

it('reuses clean submissions, evicts stale culled chunks, restores and releases owned meshes', () => {
  const heightmap = new Heightmap({
    widthSamples: 9,
    depthSamples: 5,
    worldWidth: 8,
    worldDepth: 4,
    heights: new Float32Array(45),
  });
  let load = true;
  const terrain = new Terrain({
    heightmap,
    chunkCells: 4,
    streamer: { shouldLoadChunk: () => load },
  });
  const backend = new MockRenderBackend();
  const renderer = new ForwardRenderer(backend);
  const uploads = vi.spyOn(backend, 'createMesh');
  const batch = createTerrainSubmissions(terrain, renderer, new Material({ id: 'ground' }));
  const camera = new Vector3(0, 5, 0);
  const frustum = new Frustum();
  const visible = vi.spyOn(frustum, 'intersectsAABB').mockReturnValue(true);
  const out: RenderSubmissionItem[] = [];
  function frame() {
    out.length = 0;
    batch.appendTerrainSubmissions(camera, frustum, out);
  }
  frame();
  const [first, second] = out;
  if (!first || !second) throw new Error('Expected two chunks');
  frame();
  expect(out[0]).toBe(first);
  expect(uploads).toHaveBeenCalledTimes(2);
  heightmap.setSample(2, 2, 5);
  visible.mockReturnValue(false);
  frame();
  expect(out).toHaveLength(0);
  expect(renderer.getMeshHandle(first.mesh.id)).toBeUndefined();
  expect(renderer.getMeshHandle(second.mesh.id)).toBe(second.mesh);
  visible.mockReturnValue(true);
  frame();
  expect(out[0]?.mesh.id).toBe(first.mesh.id);
  expect(out[0]?.mesh).not.toBe(first.mesh);
  expect(out[1]).toBe(second);
  expect(uploads).toHaveBeenCalledTimes(3);
  backend.simulateContextLost();
  heightmap.setSample(2, 2, 7);
  frame();
  expect(out).toHaveLength(0);
  backend.simulateContextRestored();
  frame();
  expect(out[1]?.mesh).toBe(renderer.getMeshHandle(second.mesh.id));
  expect(out[1]?.mesh).not.toBe(second.mesh);
  expect(out[0]?.worldBounds?.max.y).toBe(7);
  expect(backend.liveMeshes.size).toBe(2);
  load = false;
  frame();
  expect(backend.liveMeshes.size).toBe(0);
  load = true;
  frame();
  expect(backend.liveMeshes.size).toBe(2);
  batch.dispose();
  batch.dispose();
  expect(renderer.stats.gpuMeshes).toBe(0);
  expect(backend.liveMeshes.size).toBe(0);
  renderer.dispose();
  backend.dispose();
});
