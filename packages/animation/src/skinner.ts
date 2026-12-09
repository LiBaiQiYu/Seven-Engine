import type { AABB } from '@ure/math';
import type { ISkinner, SkinningVertexInput } from './contracts';

/**
 * Zero-allocation CPU Linear Blend Skinning (LBS) implementation of `ISkinner` (ADR-0007).
 * Supports unlimited bone counts, transforms both positions and normals, and optionally updates AABB.
 */
export class CpuSkinner implements ISkinner {
  public readonly name = 'cpu-lbs';

  public skin(
    input: SkinningVertexInput,
    skinMatrices: Float32Array,
    outVertices: Float32Array,
    outBounds?: AABB,
  ): void {
    const { restVertices, strideFloats, vertexCount, joints, weights } = input;
    const hasNormals = input.hasNormals ?? strideFloats >= 6;
    const normalOff = input.normalOffsetFloats ?? 3;
    const jointCount = Math.floor(skinMatrices.length / 16);

    if (outBounds) {
      outBounds.makeEmpty();
    }

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let v = 0; v < vertexCount; v++) {
      const vOff = v * strideFloats;
      const jOff = v * 4;

      const px = restVertices[vOff] ?? 0;
      const py = restVertices[vOff + 1] ?? 0;
      const pz = restVertices[vOff + 2] ?? 0;

      const nx = hasNormals ? (restVertices[vOff + normalOff] ?? 0) : 0;
      const ny = hasNormals ? (restVertices[vOff + normalOff + 1] ?? 1) : 0;
      const nz = hasNormals ? (restVertices[vOff + normalOff + 2] ?? 0) : 0;

      let outPx = 0;
      let outPy = 0;
      let outPz = 0;
      let outNx = 0;
      let outNy = 0;
      let outNz = 0;
      let totalWeight = 0;

      for (let k = 0; k < 4; k++) {
        const w = weights[jOff + k] ?? 0;
        if (w <= 1e-6) continue;
        const jIdx = joints[jOff + k] ?? 0;
        if (jIdx >= jointCount) continue;
        const m = jIdx * 16;

        const m0 = skinMatrices[m] ?? 1;
        const m1 = skinMatrices[m + 1] ?? 0;
        const m2 = skinMatrices[m + 2] ?? 0;
        const m4 = skinMatrices[m + 4] ?? 0;
        const m5 = skinMatrices[m + 5] ?? 1;
        const m6 = skinMatrices[m + 6] ?? 0;
        const m8 = skinMatrices[m + 8] ?? 0;
        const m9 = skinMatrices[m + 9] ?? 0;
        const m10 = skinMatrices[m + 10] ?? 1;
        const m12 = skinMatrices[m + 12] ?? 0;
        const m13 = skinMatrices[m + 13] ?? 0;
        const m14 = skinMatrices[m + 14] ?? 0;

        outPx += (m0 * px + m4 * py + m8 * pz + m12) * w;
        outPy += (m1 * px + m5 * py + m9 * pz + m13) * w;
        outPz += (m2 * px + m6 * py + m10 * pz + m14) * w;

        if (hasNormals) {
          outNx += (m0 * nx + m4 * ny + m8 * nz) * w;
          outNy += (m1 * nx + m5 * ny + m9 * nz) * w;
          outNz += (m2 * nx + m6 * ny + m10 * nz) * w;
        }
        totalWeight += w;
      }

      if (totalWeight <= 1e-6) {
        outPx = px;
        outPy = py;
        outPz = pz;
        outNx = nx;
        outNy = ny;
        outNz = nz;
      }

      outVertices[vOff] = outPx;
      outVertices[vOff + 1] = outPy;
      outVertices[vOff + 2] = outPz;

      if (hasNormals) {
        const nLen = Math.hypot(outNx, outNy, outNz);
        const inv = nLen > 1e-6 ? 1 / nLen : 1;
        outVertices[vOff + normalOff] = nLen > 1e-6 ? outNx * inv : 0;
        outVertices[vOff + normalOff + 1] = nLen > 1e-6 ? outNy * inv : 1;
        outVertices[vOff + normalOff + 2] = nLen > 1e-6 ? outNz * inv : 0;
      }

      // Copy trailing attributes (e.g. UVs) unchanged when outVertices !== restVertices
      const tailStart = hasNormals ? normalOff + 3 : 3;
      if (outVertices !== restVertices) {
        for (let c = tailStart; c < strideFloats; c++) {
          outVertices[vOff + c] = restVertices[vOff + c] ?? 0;
        }
      }

      if (outBounds) {
        if (outPx < minX) minX = outPx;
        if (outPy < minY) minY = outPy;
        if (outPz < minZ) minZ = outPz;
        if (outPx > maxX) maxX = outPx;
        if (outPy > maxY) maxY = outPy;
        if (outPz > maxZ) maxZ = outPz;
      }
    }

    if (outBounds && vertexCount > 0) {
      outBounds.min.set(minX, minY, minZ);
      outBounds.max.set(maxX, maxY, maxZ);
    }
  }
}
