import { type Vec3Like, type Vector3, clamp } from '@ure/math';
import type { WindField } from './wind-field';

export interface ClothCollider {
  readonly kind: 'sphere' | 'capsule';
  readonly position: Vec3Like;
  readonly radius: number;
  /** Capsule vertical half-height along +Y (used when `kind === 'capsule'`). */
  readonly halfHeight?: number | undefined;
}

/**
 * Zero-GC Position-Based Dynamics (PBD) numeric solver kernels for `ClothSimulator` (ADR-0023).
 */
export function applyClothAerodynamics(
  pos: Float32Array,
  prevPos: Float32Array,
  acc: Float32Array,
  tris: Uint16Array | Uint32Array,
  subDt: number,
  wind: WindField,
  windDrag: number,
  scratchWind: Vector3,
): void {
  const invDt = 1 / Math.max(1e-4, subDt);

  for (let t = 0; t < tris.length; t += 3) {
    const i0 = (tris[t] ?? 0) * 3;
    const i1 = (tris[t + 1] ?? 0) * 3;
    const i2 = (tris[t + 2] ?? 0) * 3;
    const p0x = pos[i0] ?? 0;
    const p0y = pos[i0 + 1] ?? 0;
    const p0z = pos[i0 + 2] ?? 0;
    const p1x = pos[i1] ?? 0;
    const p1y = pos[i1 + 1] ?? 0;
    const p1z = pos[i1 + 2] ?? 0;
    const p2x = pos[i2] ?? 0;
    const p2y = pos[i2 + 1] ?? 0;
    const p2z = pos[i2 + 2] ?? 0;

    wind.sampleWind(
      (p0x + p1x + p2x) / 3,
      (p0y + p1y + p2y) / 3,
      (p0z + p1z + p2z) / 3,
      scratchWind,
    );

    const vx =
      (p0x - (prevPos[i0] ?? 0) + (p1x - (prevPos[i1] ?? 0)) + (p2x - (prevPos[i2] ?? 0))) *
      (invDt / 3);
    const vy =
      (p0y -
        (prevPos[i0 + 1] ?? 0) +
        (p1y - (prevPos[i1 + 1] ?? 0)) +
        (p2y - (prevPos[i2 + 1] ?? 0))) *
      (invDt / 3);
    const vz =
      (p0z -
        (prevPos[i0 + 2] ?? 0) +
        (p1z - (prevPos[i1 + 2] ?? 0)) +
        (p2z - (prevPos[i2 + 2] ?? 0))) *
      (invDt / 3);

    const rvx = scratchWind.x - vx;
    const rvy = scratchWind.y - vy;
    const rvz = scratchWind.z - vz;

    const e1x = p1x - p0x;
    const e1y = p1y - p0y;
    const e1z = p1z - p0z;
    const e2x = p2x - p0x;
    const e2y = p2y - p0y;
    const e2z = p2z - p0z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-6) continue;

    const invN = 1 / nLen;
    const nhx = nx * invN;
    const nhy = ny * invN;
    const nhz = nz * invN;
    const dotN = rvx * nhx + rvy * nhy + rvz * nhz;
    const dragCoeff = dotN * nLen * 2.2 * windDrag;
    const fx = nhx * dragCoeff + rvx * (nLen * 0.48 * windDrag);
    const fy = nhy * dragCoeff + rvy * (nLen * 0.48 * windDrag);
    const fz = nhz * dragCoeff + rvz * (nLen * 0.48 * windDrag);

    acc[i0] = (acc[i0] ?? 0) + fx;
    acc[i0 + 1] = (acc[i0 + 1] ?? 0) + fy;
    acc[i0 + 2] = (acc[i0 + 2] ?? 0) + fz;
    acc[i1] = (acc[i1] ?? 0) + fx;
    acc[i1 + 1] = (acc[i1 + 1] ?? 0) + fy;
    acc[i1 + 2] = (acc[i1 + 2] ?? 0) + fz;
    acc[i2] = (acc[i2] ?? 0) + fx;
    acc[i2 + 1] = (acc[i2 + 1] ?? 0) + fy;
    acc[i2 + 2] = (acc[i2 + 2] ?? 0) + fz;
  }
}

export function solveClothConstraints(
  pos: Float32Array,
  invMass: Float32Array,
  cA: Uint32Array,
  cB: Uint32Array,
  cRest: Float32Array,
  cIsBend: Uint8Array,
  constraintCount: number,
  iterations: number,
  stiffness: number,
  bendStiffness: number,
): void {
  for (let iter = 0; iter < iterations; iter++) {
    for (let k = 0; k < constraintCount; k++) {
      const ia = cA[k] ?? 0;
      const ib = cB[k] ?? 0;
      const wa = invMass[ia] ?? 0;
      const wb = invMass[ib] ?? 0;
      const wSum = wa + wb;
      if (wSum <= 0) continue;

      const oa = ia * 3;
      const ob = ib * 3;
      const dx = (pos[ob] ?? 0) - (pos[oa] ?? 0);
      const dy = (pos[ob + 1] ?? 0) - (pos[oa + 1] ?? 0);
      const dz = (pos[ob + 2] ?? 0) - (pos[oa + 2] ?? 0);
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 1e-6) continue;

      const stiff = cIsBend[k] === 1 ? bendStiffness : stiffness;
      const diff = ((dist - (cRest[k] ?? 0)) / dist) * (stiff / wSum);
      if (wa > 0) {
        pos[oa] = (pos[oa] ?? 0) + dx * diff * wa;
        pos[oa + 1] = (pos[oa + 1] ?? 0) + dy * diff * wa;
        pos[oa + 2] = (pos[oa + 2] ?? 0) + dz * diff * wa;
      }
      if (wb > 0) {
        pos[ob] = (pos[ob] ?? 0) - dx * diff * wb;
        pos[ob + 1] = (pos[ob + 1] ?? 0) - dy * diff * wb;
        pos[ob + 2] = (pos[ob + 2] ?? 0) - dz * diff * wb;
      }
    }
  }
}

export function resolveClothColliders(
  pos: Float32Array,
  invMass: Float32Array,
  vertexCount: number,
  colliders: readonly ClothCollider[],
): void {
  for (let c = 0; c < colliders.length; c++) {
    const col = colliders[c];
    if (!col) continue;
    const cx = col.position.x;
    const cy = col.position.y;
    const cz = col.position.z;
    const r = col.radius + 0.03;
    const rSq = r * r;
    const hh = col.kind === 'capsule' ? Math.max(0, col.halfHeight ?? 0.5) : 0;

    for (let i = 0; i < vertexCount; i++) {
      if ((invMass[i] ?? 0) <= 0) continue;
      const o3 = i * 3;
      const px = pos[o3] ?? 0;
      const py = pos[o3 + 1] ?? 0;
      const pz = pos[o3 + 2] ?? 0;
      const clampedY = hh > 0 ? clamp(py, cy - hh, cy + hh) : cy;
      const dx = px - cx;
      const dy = py - clampedY;
      const dz = pz - cz;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < rSq && dSq > 1e-8) {
        const invD = r / Math.sqrt(dSq);
        pos[o3] = cx + dx * invD;
        pos[o3 + 1] = clampedY + dy * invD;
        pos[o3 + 2] = cz + dz * invD;
      }
    }
  }
}

export function syncClothVertexBufferAndNormals(
  pos: Float32Array,
  vertexData: Float32Array,
  tris: Uint16Array | Uint32Array,
  vertexCount: number,
): void {
  for (let i = 0; i < vertexCount; i++) {
    const o3 = i * 3;
    const o8 = i * 8;
    vertexData[o8] = pos[o3] ?? 0;
    vertexData[o8 + 1] = pos[o3 + 1] ?? 0;
    vertexData[o8 + 2] = pos[o3 + 2] ?? 0;
    vertexData[o8 + 3] = 0;
    vertexData[o8 + 4] = 0;
    vertexData[o8 + 5] = 0;
  }

  for (let t = 0; t < tris.length; t += 3) {
    const a = (tris[t] ?? 0) * 8;
    const b = (tris[t + 1] ?? 0) * 8;
    const c = (tris[t + 2] ?? 0) * 8;
    const e1x = (vertexData[b] ?? 0) - (vertexData[a] ?? 0);
    const e1y = (vertexData[b + 1] ?? 0) - (vertexData[a + 1] ?? 0);
    const e1z = (vertexData[b + 2] ?? 0) - (vertexData[a + 2] ?? 0);
    const e2x = (vertexData[c] ?? 0) - (vertexData[a] ?? 0);
    const e2y = (vertexData[c + 1] ?? 0) - (vertexData[a + 1] ?? 0);
    const e2z = (vertexData[c + 2] ?? 0) - (vertexData[a + 2] ?? 0);
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    vertexData[a + 3] = (vertexData[a + 3] ?? 0) + nx;
    vertexData[a + 4] = (vertexData[a + 4] ?? 0) + ny;
    vertexData[a + 5] = (vertexData[a + 5] ?? 0) + nz;
    vertexData[b + 3] = (vertexData[b + 3] ?? 0) + nx;
    vertexData[b + 4] = (vertexData[b + 4] ?? 0) + ny;
    vertexData[b + 5] = (vertexData[b + 5] ?? 0) + nz;
    vertexData[c + 3] = (vertexData[c + 3] ?? 0) + nx;
    vertexData[c + 4] = (vertexData[c + 4] ?? 0) + ny;
    vertexData[c + 5] = (vertexData[c + 5] ?? 0) + nz;
  }

  for (let i = 0; i < vertexCount; i++) {
    const o8 = i * 8;
    const nx = vertexData[o8 + 3] ?? 0;
    const ny = vertexData[o8 + 4] ?? 0;
    const nz = vertexData[o8 + 5] ?? 0;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      vertexData[o8 + 3] = nx / len;
      vertexData[o8 + 4] = ny / len;
      vertexData[o8 + 5] = nz / len;
    } else {
      vertexData[o8 + 4] = 1;
    }
  }
}
