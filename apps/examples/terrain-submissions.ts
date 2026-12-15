import { type Frustum, Matrix4, type Vector3 } from '@ure/math';
import type { ForwardRenderer, Material, RenderSubmissionItem } from '@ure/renderer-core';
import type { Terrain, TerrainChunk } from '@ure/terrain';

/** One renderer-owned mesh per chunk. CPU geometry is immutable within a mesh instance. */
export function createTerrainSubmissions(
  terrain: Terrain,
  renderer: ForwardRenderer,
  material: Material,
) {
  const identity = new Matrix4();
  const slots = terrain.chunks.map(
    (): { source: TerrainChunk['mesh']; item: RenderSubmissionItem | null } => ({
      source: null,
      item: null,
    }),
  );

  function appendTerrainSubmissions(
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ): void {
    terrain.update(cameraPos, frustum);
    if (renderer.backend.isContextLost) return;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const chunk = terrain.chunks[i];
      if (!slot || !chunk) continue;
      const mesh = chunk.mesh;
      // Evict even culled variants. A height edit may reuse the same ID with different data.
      if (slot.source && slot.source !== mesh) {
        renderer.destroyMesh(slot.source.id);
        slot.source = null;
        slot.item = null;
      }
      if (!chunk.visible || !mesh) continue;
      // Recovery rebuilds handles without changing the CPU mesh.
      const handle = renderer.getMeshHandle(mesh.id) ?? renderer.uploadMesh(mesh);
      if (slot.item?.mesh !== handle) {
        slot.source = mesh;
        slot.item = {
          mesh: handle,
          material,
          worldMatrix: identity,
          worldBounds: chunk.bounds,
          castShadow: true,
        };
      }
      out.push(slot.item);
    }
  }

  function dispose(): void {
    for (const slot of slots) {
      if (slot.source) renderer.destroyMesh(slot.source.id);
      slot.source = null;
      slot.item = null;
    }
    terrain.dispose();
  }
  return { appendTerrainSubmissions, dispose };
}
