import {
  Mesh,
  MeshPrimitive,
  type SkinningVertexData,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import type { GltfAsset } from './types';

/**
 * glTF / Mesh Inspection & Geometry Optimization Pipeline (URE-TD-001 §15.4 & §23 M6, ADR-0010).
 * Performs vertex welding/deduplication, degenerate triangle removal, and diagnostic auditing.
 */

export interface GltfAuditIssue {
  readonly severity: 'info' | 'warning';
  readonly code: string;
  readonly message: string;
}

export interface GltfAuditReport {
  readonly assetId: string;
  readonly meshCount: number;
  readonly primitiveCount: number;
  readonly totalVertices: number;
  readonly totalTriangles: number;
  readonly skinCount: number;
  readonly maxJointsInSkin: number;
  readonly animationCount: number;
  readonly estimatedGeometryBytes: number;
  readonly issues: readonly GltfAuditIssue[];
}

export interface MeshOptimizationResult {
  readonly mesh: Mesh;
  readonly originalVertices: number;
  readonly optimizedVertices: number;
  readonly removedDegenerateTriangles: number;
  readonly compressionRatio: number;
}

/** Audit a parsed `GltfAsset` for mobile GPU readiness, degenerate triangles, and bone limits. */
export function inspectGltfAsset(asset: GltfAsset, gpuJointLimit: number = 48): GltfAuditReport {
  const issues: GltfAuditIssue[] = [];
  let primitiveCount = 0;
  let totalVertices = 0;
  let totalTriangles = 0;
  let estimatedGeometryBytes = 0;
  let degenerateCount = 0;

  for (const mesh of asset.meshes) {
    if (mesh.primitives.length === 0) {
      issues.push({
        severity: 'warning',
        code: 'EMPTY_MESH',
        message: `Mesh "${mesh.name}" contains 0 primitives.`,
      });
    }
    for (const prim of mesh.primitives) {
      primitiveCount++;
      totalVertices += prim.vertexCount;
      totalTriangles += prim.triangleCount;
      estimatedGeometryBytes += prim.vertices.data.byteLength;
      if (prim.indices) estimatedGeometryBytes += prim.indices.byteLength;
      if (prim.skinning) {
        estimatedGeometryBytes +=
          prim.skinning.joints.byteLength + prim.skinning.weights.byteLength;
      }

      if (prim.topology === 'triangles' && prim.indices) {
        for (let i = 0; i + 2 < prim.indices.length; i += 3) {
          const a = prim.indices[i];
          const b = prim.indices[i + 1];
          const c = prim.indices[i + 2];
          if (a === b || b === c || c === a) degenerateCount++;
        }
      }
    }
  }

  if (degenerateCount > 0) {
    issues.push({
      severity: 'warning',
      code: 'DEGENERATE_TRIANGLES',
      message: `Detected ${degenerateCount} degenerate triangle(s); run optimizeMeshGeometry() to prune.`,
    });
  }

  let maxJointsInSkin = 0;
  for (const skin of asset.skins) {
    const count = skin.jointNodeIndices.length;
    if (count > maxJointsInSkin) maxJointsInSkin = count;
    if (count > gpuJointLimit) {
      issues.push({
        severity: 'warning',
        code: 'EXCEEDS_GPU_JOINT_LIMIT',
        message: `Skin "${skin.name}" has ${count} joints (GPU limit ${gpuJointLimit}); CPU skinning fallback required.`,
      });
    }
  }

  if (totalTriangles > 100_000) {
    issues.push({
      severity: 'warning',
      code: 'HIGH_TRIANGLE_COUNT',
      message: `Asset has ${totalTriangles} triangles; consider LOD or mesh decimation for mobile.`,
    });
  }

  return {
    assetId: asset.id,
    meshCount: asset.meshes.length,
    primitiveCount,
    totalVertices,
    totalTriangles,
    skinCount: asset.skins.length,
    maxJointsInSkin,
    animationCount: asset.animations.length,
    estimatedGeometryBytes,
    issues,
  };
}

/**
 * Deduplicate identical vertices (quantized welding across pos/normal/uv/skinning) and
 * strip degenerate zero-area triangles from a `Mesh`.
 */
export function optimizeMeshGeometry(
  mesh: Mesh,
  quantScale: number = 10_000,
): MeshOptimizationResult {
  let originalVertices = 0;
  let optimizedVertices = 0;
  let removedDegenerateTriangles = 0;

  const optimizedPrimitives: MeshPrimitive[] = [];

  for (const prim of mesh.primitives) {
    originalVertices += prim.vertexCount;
    const stride = prim.vertices.strideBytes / 4;
    const data = prim.vertices.data;
    const hasNorm = prim.vertices.attributes.some((a) => a.semantic === 'NORMAL');
    const hasUv = prim.vertices.attributes.some((a) => a.semantic === 'TEXCOORD_0');
    const skin = prim.skinning;

    const keyToNewIndex = new Map<string, number>();
    const oldToNew = new Uint32Array(prim.vertexCount);
    const newPos: number[] = [];
    const newNorm: number[] = [];
    const newUv: number[] = [];
    const newJoints: number[] = [];
    const newWeights: number[] = [];

    for (let v = 0; v < prim.vertexCount; v++) {
      const base = v * stride;
      let key = '';
      for (let c = 0; c < stride; c++) {
        key += `${Math.round((data[base + c] ?? 0) * quantScale)},`;
      }
      if (skin) {
        const sb = v * 4;
        key += `|${skin.joints[sb]},${skin.joints[sb + 1]},${skin.joints[sb + 2]},${skin.joints[sb + 3]}|`;
        key += `${Math.round((skin.weights[sb] ?? 0) * 1000)},${Math.round((skin.weights[sb + 1] ?? 0) * 1000)},${Math.round((skin.weights[sb + 2] ?? 0) * 1000)},${Math.round((skin.weights[sb + 3] ?? 0) * 1000)}`;
      }

      let mapped = keyToNewIndex.get(key);
      if (mapped === undefined) {
        mapped = keyToNewIndex.size;
        keyToNewIndex.set(key, mapped);
        newPos.push(data[base] ?? 0, data[base + 1] ?? 0, data[base + 2] ?? 0);
        if (hasNorm) {
          newNorm.push(data[base + 3] ?? 0, data[base + 4] ?? 1, data[base + 5] ?? 0);
        }
        if (hasUv) {
          const uvOff = hasNorm ? 6 : 3;
          newUv.push(data[base + uvOff] ?? 0, data[base + uvOff + 1] ?? 0);
        }
        if (skin) {
          const sb = v * 4;
          newJoints.push(
            skin.joints[sb] ?? 0,
            skin.joints[sb + 1] ?? 0,
            skin.joints[sb + 2] ?? 0,
            skin.joints[sb + 3] ?? 0,
          );
          newWeights.push(
            skin.weights[sb] ?? 0,
            skin.weights[sb + 1] ?? 0,
            skin.weights[sb + 2] ?? 0,
            skin.weights[sb + 3] ?? 0,
          );
        }
      }
      oldToNew[v] = mapped;
    }

    const newVertexCount = keyToNewIndex.size;
    optimizedVertices += newVertexCount;

    const srcIndices =
      prim.indices ?? Uint32Array.from({ length: prim.vertexCount }, (_, idx) => idx);
    const cleanIndices: number[] = [];

    if (prim.topology === 'triangles') {
      for (let i = 0; i + 2 < srcIndices.length; i += 3) {
        const a = oldToNew[srcIndices[i] ?? 0] ?? 0;
        const b = oldToNew[srcIndices[i + 1] ?? 0] ?? 0;
        const c = oldToNew[srcIndices[i + 2] ?? 0] ?? 0;
        if (a === b || b === c || c === a) {
          removedDegenerateTriangles++;
          continue;
        }
        cleanIndices.push(a, b, c);
      }
    } else {
      for (let i = 0; i < srcIndices.length; i++) {
        cleanIndices.push(oldToNew[srcIndices[i] ?? 0] ?? 0);
      }
    }

    const skinningOut: SkinningVertexData | undefined = skin
      ? { joints: new Uint16Array(newJoints), weights: new Float32Array(newWeights) }
      : undefined;

    optimizedPrimitives.push(
      new MeshPrimitive({
        id: prim.id,
        vertices: createInterleavedVertexBuffer(
          newPos,
          hasNorm ? newNorm : undefined,
          hasUv ? newUv : undefined,
        ),
        indices: createIndexArray(cleanIndices, newVertexCount),
        topology: prim.topology,
        skinning: skinningOut,
      }),
    );
  }

  return {
    mesh: new Mesh(mesh.id, mesh.name, optimizedPrimitives),
    originalVertices,
    optimizedVertices,
    removedDegenerateTriangles,
    compressionRatio: originalVertices > 0 ? optimizedVertices / originalVertices : 1,
  };
}
