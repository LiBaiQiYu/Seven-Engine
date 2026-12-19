import type { Ray } from '@ure/math';
import type { MeshPrimitive } from './mesh';
import type { MeshRayHit } from './mesh-ops';

/**
 * Compact flat-array BVH (median-split longest axis) accelerating local-space ray-triangle
 * intersection against static `MeshPrimitive` triangles with zero allocations per query (ADR-0099).
 */
export interface MeshBVH {
  readonly primitive: MeshPrimitive;
  readonly nodeBounds: Float32Array; // 6 floats per node: [minX, minY, minZ, maxX, maxY, maxZ]
  readonly nodeLeft: Int32Array; // child index for internal nodes, or -1 for leaf
  readonly nodeRight: Int32Array; // child index for internal nodes, or triCount for leaf
  readonly nodeStart: Int32Array; // starting offset in triOrder for leaf nodes
  readonly triOrder: Uint32Array;
  readonly nodeCount: number;
  readonly posData: Float32Array;
  readonly strideF: number;
  readonly posOffF: number;
  readonly stack: Int32Array;
}

function getTriIndex(indices: MeshPrimitive['indices'], offset: number): number {
  return indices ? (indices[offset] ?? 0) : offset;
}

function intersectSlab(
  bounds: Float32Array,
  nodeBase: number,
  ox: number,
  oy: number,
  oz: number,
  invDx: number,
  invDy: number,
  invDz: number,
  maxT: number,
): boolean {
  const minX = bounds[nodeBase] ?? 0;
  const minY = bounds[nodeBase + 1] ?? 0;
  const minZ = bounds[nodeBase + 2] ?? 0;
  const maxX = bounds[nodeBase + 3] ?? 0;
  const maxY = bounds[nodeBase + 4] ?? 0;
  const maxZ = bounds[nodeBase + 5] ?? 0;

  let t1 = (minX - ox) * invDx;
  let t2 = (maxX - ox) * invDx;
  let tMin = Math.min(t1, t2);
  let tMax = Math.max(t1, t2);

  t1 = (minY - oy) * invDy;
  t2 = (maxY - oy) * invDy;
  tMin = Math.max(tMin, Math.min(t1, t2));
  tMax = Math.min(tMax, Math.max(t1, t2));

  t1 = (minZ - oz) * invDz;
  t2 = (maxZ - oz) * invDz;
  tMin = Math.max(tMin, Math.min(t1, t2));
  tMax = Math.min(tMax, Math.max(t1, t2));

  return tMax >= Math.max(0, tMin) && tMin <= maxT;
}

/** Build a flat AABB BVH over a triangle `MeshPrimitive` (returns `null` if non-triangle or empty). */
export function buildMeshBVH(primitive: MeshPrimitive, leafSize: number = 8): MeshBVH | null {
  if (primitive.topology !== 'triangles' || primitive.triangleCount <= 0) return null;
  const posAttr = primitive.vertices.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return null;

  const triCount = primitive.triangleCount;
  const posData = primitive.vertices.data;
  const strideF = primitive.vertices.strideBytes / 4;
  const posOffF = posAttr.offsetBytes / 4;
  const indices = primitive.indices;
  const maxLeaf = Math.max(1, Math.floor(leafSize));

  const triMinX = new Float32Array(triCount);
  const triMinY = new Float32Array(triCount);
  const triMinZ = new Float32Array(triCount);
  const triMaxX = new Float32Array(triCount);
  const triMaxY = new Float32Array(triCount);
  const triMaxZ = new Float32Array(triCount);
  const triOrder = new Uint32Array(triCount);

  for (let t = 0; t < triCount; t++) {
    triOrder[t] = t;
    const a0 = getTriIndex(indices, t * 3) * strideF + posOffF;
    const a1 = getTriIndex(indices, t * 3 + 1) * strideF + posOffF;
    const a2 = getTriIndex(indices, t * 3 + 2) * strideF + posOffF;
    const x0 = posData[a0] ?? 0;
    const y0 = posData[a0 + 1] ?? 0;
    const z0 = posData[a0 + 2] ?? 0;
    const x1 = posData[a1] ?? 0;
    const y1 = posData[a1 + 1] ?? 0;
    const z1 = posData[a1 + 2] ?? 0;
    const x2 = posData[a2] ?? 0;
    const y2 = posData[a2 + 1] ?? 0;
    const z2 = posData[a2 + 2] ?? 0;
    triMinX[t] = Math.min(x0, x1, x2);
    triMinY[t] = Math.min(y0, y1, y2);
    triMinZ[t] = Math.min(z0, z1, z2);
    triMaxX[t] = Math.max(x0, x1, x2);
    triMaxY[t] = Math.max(y0, y1, y2);
    triMaxZ[t] = Math.max(z0, z1, z2);
  }

  const maxNodes = Math.max(1, triCount * 2);
  const nodeBounds = new Float32Array(maxNodes * 6);
  const nodeLeft = new Int32Array(maxNodes);
  const nodeRight = new Int32Array(maxNodes);
  const nodeStart = new Int32Array(maxNodes);
  let nodeCount = 0;

  const allocNode = (start: number, count: number): number => {
    const idx = nodeCount++;
    const base = idx * 6;
    let mnX = Infinity;
    let mnY = Infinity;
    let mnZ = Infinity;
    let mxX = -Infinity;
    let mxY = -Infinity;
    let mxZ = -Infinity;
    let cMnX = Infinity;
    let cMnY = Infinity;
    let cMnZ = Infinity;
    let cMxX = -Infinity;
    let cMxY = -Infinity;
    let cMxZ = -Infinity;

    for (let i = start; i < start + count; i++) {
      const t = triOrder[i] ?? 0;
      const tnx = triMinX[t] ?? 0;
      const tny = triMinY[t] ?? 0;
      const tnz = triMinZ[t] ?? 0;
      const txx = triMaxX[t] ?? 0;
      const txy = triMaxY[t] ?? 0;
      const txz = triMaxZ[t] ?? 0;
      if (tnx < mnX) mnX = tnx;
      if (tny < mnY) mnY = tny;
      if (tnz < mnZ) mnZ = tnz;
      if (txx > mxX) mxX = txx;
      if (txy > mxY) mxY = txy;
      if (txz > mxZ) mxZ = txz;
      const cx = (tnx + txx) * 0.5;
      const cy = (tny + txy) * 0.5;
      const cz = (tnz + txz) * 0.5;
      if (cx < cMnX) cMnX = cx;
      if (cy < cMnY) cMnY = cy;
      if (cz < cMnZ) cMnZ = cz;
      if (cx > cMxX) cMxX = cx;
      if (cy > cMxY) cMxY = cy;
      if (cz > cMxZ) cMxZ = cz;
    }

    nodeBounds[base] = mnX;
    nodeBounds[base + 1] = mnY;
    nodeBounds[base + 2] = mnZ;
    nodeBounds[base + 3] = mxX;
    nodeBounds[base + 4] = mxY;
    nodeBounds[base + 5] = mxZ;

    if (count <= maxLeaf) {
      nodeLeft[idx] = -1;
      nodeRight[idx] = count;
      nodeStart[idx] = start;
      return idx;
    }

    const ex = cMxX - cMnX;
    const ey = cMxY - cMnY;
    const ez = cMxZ - cMnZ;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    const mid =
      axis === 0 ? (cMnX + cMxX) * 0.5 : axis === 1 ? (cMnY + cMxY) * 0.5 : (cMnZ + cMxZ) * 0.5;
    const minArr = axis === 0 ? triMinX : axis === 1 ? triMinY : triMinZ;
    const maxArr = axis === 0 ? triMaxX : axis === 1 ? triMaxY : triMaxZ;

    let lo = start;
    let hi = start + count - 1;
    while (lo <= hi) {
      const t = triOrder[lo] ?? 0;
      const c = ((minArr[t] ?? 0) + (maxArr[t] ?? 0)) * 0.5;
      if (c < mid) {
        lo++;
      } else {
        triOrder[lo] = triOrder[hi] ?? 0;
        triOrder[hi] = t;
        hi--;
      }
    }

    let leftCount = lo - start;
    if (leftCount === 0 || leftCount === count) {
      leftCount = count >> 1;
    }
    const leftIdx = allocNode(start, leftCount);
    const rightIdx = allocNode(start + leftCount, count - leftCount);
    nodeLeft[idx] = leftIdx;
    nodeRight[idx] = rightIdx;
    nodeStart[idx] = -1;
    return idx;
  };

  allocNode(0, triCount);
  return {
    primitive,
    nodeBounds: nodeBounds.subarray(0, nodeCount * 6),
    nodeLeft: nodeLeft.subarray(0, nodeCount),
    nodeRight: nodeRight.subarray(0, nodeCount),
    nodeStart: nodeStart.subarray(0, nodeCount),
    triOrder,
    nodeCount,
    posData,
    strideF,
    posOffF,
    stack: new Int32Array(Math.max(32, Math.min(256, nodeCount + 1))),
  };
}

/** Intersect a local-space `Ray` against a prebuilt `MeshBVH` using iterative stack traversal. */
export function intersectMeshBVH(
  bvh: MeshBVH,
  localRay: Ray,
  doubleSided: boolean = true,
  primitiveIndex: number = 0,
): MeshRayHit | null {
  if (bvh.nodeCount <= 0) return null;
  const ox = localRay.origin.x;
  const oy = localRay.origin.y;
  const oz = localRay.origin.z;
  const dx = localRay.direction.x;
  const dy = localRay.direction.y;
  const dz = localRay.direction.z;
  const invDx = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12;
  const invDy = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12;
  const invDz = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;

  const { nodeBounds, nodeLeft, nodeRight, nodeStart, triOrder, posData, strideF, posOffF } = bvh;
  const indices = bvh.primitive.indices;
  let stack = bvh.stack;
  let sp = 0;
  stack[sp++] = 0;
  let bestT = Infinity;
  let bestTri = -1;

  while (sp > 0) {
    const node = stack[--sp] ?? 0;
    if (!intersectSlab(nodeBounds, node * 6, ox, oy, oz, invDx, invDy, invDz, bestT)) continue;
    const left = nodeLeft[node] ?? -1;
    if (left < 0) {
      const start = nodeStart[node] ?? 0;
      const count = nodeRight[node] ?? 0;
      for (let i = start; i < start + count; i++) {
        const tri = triOrder[i] ?? 0;
        const a0 = getTriIndex(indices, tri * 3) * strideF + posOffF;
        const a1 = getTriIndex(indices, tri * 3 + 1) * strideF + posOffF;
        const a2 = getTriIndex(indices, tri * 3 + 2) * strideF + posOffF;
        const v0x = posData[a0] ?? 0;
        const v0y = posData[a0 + 1] ?? 0;
        const v0z = posData[a0 + 2] ?? 0;
        const e1x = (posData[a1] ?? 0) - v0x;
        const e1y = (posData[a1 + 1] ?? 0) - v0y;
        const e1z = (posData[a1 + 2] ?? 0) - v0z;
        const e2x = (posData[a2] ?? 0) - v0x;
        const e2y = (posData[a2 + 1] ?? 0) - v0y;
        const e2z = (posData[a2 + 2] ?? 0) - v0z;
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (doubleSided ? Math.abs(det) < 1e-8 : det < 1e-8) continue;
        const invDet = 1 / det;
        const tx = ox - v0x;
        const ty = oy - v0y;
        const tz = oz - v0z;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;
        const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (dist > 1e-6 && dist < bestT) {
          bestT = dist;
          bestTri = tri;
        }
      }
    } else {
      if (sp + 2 > stack.length) {
        const grown = new Int32Array(stack.length * 2);
        grown.set(stack);
        stack = grown;
      }
      stack[sp++] = nodeRight[node] ?? 0;
      stack[sp++] = left;
    }
  }
  return bestTri >= 0 ? { distance: bestT, primitiveIndex, triangleIndex: bestTri } : null;
}

/** Refit all AABB bounds bottom-up after in-place vertex position mutations (no topology rebuild). */
export function refitMeshBVH(bvh: MeshBVH): void {
  const { nodeBounds, nodeLeft, nodeRight, nodeStart, triOrder, posData, strideF, posOffF } = bvh;
  const indices = bvh.primitive.indices;
  for (let node = bvh.nodeCount - 1; node >= 0; node--) {
    const base = node * 6;
    const left = nodeLeft[node] ?? -1;
    if (left < 0) {
      const start = nodeStart[node] ?? 0;
      const count = nodeRight[node] ?? 0;
      let mnX = Infinity;
      let mnY = Infinity;
      let mnZ = Infinity;
      let mxX = -Infinity;
      let mxY = -Infinity;
      let mxZ = -Infinity;
      for (let i = start; i < start + count; i++) {
        const tri = triOrder[i] ?? 0;
        for (let k = 0; k < 3; k++) {
          const off = getTriIndex(indices, tri * 3 + k) * strideF + posOffF;
          const x = posData[off] ?? 0;
          const y = posData[off + 1] ?? 0;
          const z = posData[off + 2] ?? 0;
          if (x < mnX) mnX = x;
          if (y < mnY) mnY = y;
          if (z < mnZ) mnZ = z;
          if (x > mxX) mxX = x;
          if (y > mxY) mxY = y;
          if (z > mxZ) mxZ = z;
        }
      }
      nodeBounds[base] = mnX;
      nodeBounds[base + 1] = mnY;
      nodeBounds[base + 2] = mnZ;
      nodeBounds[base + 3] = mxX;
      nodeBounds[base + 4] = mxY;
      nodeBounds[base + 5] = mxZ;
    } else {
      const lBase = left * 6;
      const rBase = (nodeRight[node] ?? 0) * 6;
      nodeBounds[base] = Math.min(nodeBounds[lBase] ?? 0, nodeBounds[rBase] ?? 0);
      nodeBounds[base + 1] = Math.min(nodeBounds[lBase + 1] ?? 0, nodeBounds[rBase + 1] ?? 0);
      nodeBounds[base + 2] = Math.min(nodeBounds[lBase + 2] ?? 0, nodeBounds[rBase + 2] ?? 0);
      nodeBounds[base + 3] = Math.max(nodeBounds[lBase + 3] ?? 0, nodeBounds[rBase + 3] ?? 0);
      nodeBounds[base + 4] = Math.max(nodeBounds[lBase + 4] ?? 0, nodeBounds[rBase + 4] ?? 0);
      nodeBounds[base + 5] = Math.max(nodeBounds[lBase + 5] ?? 0, nodeBounds[rBase + 5] ?? 0);
    }
  }
}
