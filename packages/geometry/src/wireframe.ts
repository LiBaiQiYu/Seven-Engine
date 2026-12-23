import { Mesh, MeshPrimitive } from './mesh';
import { createWireframeIndices } from './vertex-utils';

/**
 * Convert every triangle primitive of `mesh` into a deduplicated edge-list (`topology: 'lines'`)
 * primitive while preserving vertex streams, skinning weights, and bounds (ADR-0116).
 * Non-triangle primitives are kept as-is.
 */
export function createWireframeMesh(mesh: Mesh, id: string = `${mesh.id}__wireframe`): Mesh {
  const primitives = mesh.primitives.map((prim, idx) => {
    if (prim.topology !== 'triangles') return prim;
    const wireIndices = createWireframeIndices(prim.indices, prim.vertexCount);
    return new MeshPrimitive({
      id: `${id}:prim${idx}`,
      vertices: prim.vertices,
      indices: wireIndices,
      topology: 'lines',
      skinning: prim.skinning,
    });
  });
  return new Mesh(id, `${mesh.name} (wireframe)`, primitives);
}

/** Count total line segments across a `Mesh` (`lines`: `count / 2`, `line-strip`: `count - 1`). */
export function countMeshLineSegments(mesh: Mesh): number {
  let total = 0;
  for (const prim of mesh.primitives) {
    const count = prim.indices ? prim.indices.length : prim.vertexCount;
    if (prim.topology === 'lines') total += Math.floor(count / 2);
    else if (prim.topology === 'line-strip' && count > 1) total += count - 1;
  }
  return total;
}
