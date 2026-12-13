import { type ClipSpaceDepth, Matrix4, type Vec3Like, Vector3 } from '@ure/math';
import { type ShadowConfig, computeShadowCascadeSplits } from './lighting';

/** Minimal camera frustum contract needed by CSM solver (keeps module DAG acyclic). */
export interface CsmCameraFrustum {
  readonly viewProjectionMatrix: Matrix4;
  readonly near: number;
  readonly far: number;
}

/**
 * Frustum-fitted 2x2 Atlas Cascaded Shadow Maps (CSM) projection solver (ADR-0020).
 *
 * Fits each PSSM frustum slice into a rotationally-invariant bounding sphere and snaps
 * the orthographic texel grid to `tileResolution = shadowMapResolution / 2`, eliminating
 * shadow shimmering during camera rotation while packing up to 4 cascades into one depth atlas.
 */

export const MAX_SHADOW_CASCADES = 4;

export interface ShadowViewportRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly clear: boolean;
}

export interface CsmFrameData {
  cascadeCount: number;
  /** Contiguous `4 * 16` column-major `lightViewProjection` matrices for active cascades. */
  readonly matrices: Float32Array;
  /** Far linear camera view-space split depth (in meters) per cascade (`[c0, c1, c2, c3]`). */
  readonly splitDepths: Float32Array;
  /** Reusable `Matrix4` views wrapping each cascade's 16-float slice (zero per-frame allocs). */
  readonly cascadeMatrices: readonly [Matrix4, Matrix4, Matrix4, Matrix4];
  blendFraction: number;
  atlasResolution: number;
}

export function createCsmFrameData(): CsmFrameData {
  const m0 = new Matrix4();
  const m1 = new Matrix4();
  const m2 = new Matrix4();
  const m3 = new Matrix4();
  return {
    cascadeCount: 1,
    matrices: new Float32Array(MAX_SHADOW_CASCADES * 16),
    splitDepths: new Float32Array(MAX_SHADOW_CASCADES),
    cascadeMatrices: [m0, m1, m2, m3],
    blendFraction: 0.12,
    atlasResolution: 1024,
  };
}

/** Return the `2x2` atlas quadrant viewport for cascade `index` (`0..3`). */
export function getCascadeAtlasViewport(
  cascadeIndex: number,
  atlasResolution: number,
  cascadeCount: number,
): ShadowViewportRect {
  if (cascadeCount <= 1) {
    return { x: 0, y: 0, width: atlasResolution, height: atlasResolution, clear: true };
  }
  const half = Math.max(64, atlasResolution >> 1);
  const col = cascadeIndex & 1;
  const row = (cascadeIndex >> 1) & 1;
  return {
    x: col * half,
    y: row * half,
    width: half,
    height: half,
    clear: cascadeIndex === 0,
  };
}

// Reusable module-private scratch math buffers (zero GC on hot path)
const sInvVP = new Matrix4();
const sLightDir = new Vector3();
const sLightUp = new Vector3();
const sLightView = new Matrix4();
const sLightProj = new Matrix4();
const sCenter = new Vector3();
const sEye = new Vector3();
const sNearCorners: Vector3[] = Array.from({ length: 4 }, () => new Vector3());
const sFarCorners: Vector3[] = Array.from({ length: 4 }, () => new Vector3());
const sSliceCorners: Vector3[] = Array.from({ length: 8 }, () => new Vector3());

const NDC_XY: readonly [number, number][] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

function unprojectNdcCorner(
  invVP: Matrix4,
  nx: number,
  ny: number,
  nz: number,
  out: Vector3,
): void {
  const m = invVP.elements;
  const x = (m[0] ?? 0) * nx + (m[4] ?? 0) * ny + (m[8] ?? 0) * nz + (m[12] ?? 0);
  const y = (m[1] ?? 0) * nx + (m[5] ?? 0) * ny + (m[9] ?? 0) * nz + (m[13] ?? 0);
  const z = (m[2] ?? 0) * nx + (m[6] ?? 0) * ny + (m[10] ?? 0) * nz + (m[14] ?? 0);
  const w = (m[3] ?? 0) * nx + (m[7] ?? 0) * ny + (m[11] ?? 0) * nz + (m[15] ?? 1);
  const invW = Math.abs(w) > 1e-6 ? 1 / w : 1;
  out.set(x * invW, y * invW, z * invW);
}

/**
 * Compute texel-snapped, rotationally-invariant CSM cascade matrices fitted to the camera frustum.
 */
export function computeCascadeShadowMatrices(
  camera: CsmCameraFrustum,
  sunDirection: Vec3Like,
  shadows: ShadowConfig,
  out: CsmFrameData,
  clipDepth: ClipSpaceDepth = 'minus-one-to-one',
): CsmFrameData {
  const count = Math.max(1, Math.min(MAX_SHADOW_CASCADES, Math.floor(shadows.cascadeCount ?? 3)));
  const camNear = Math.max(0.05, camera.near);
  const camFar = Math.max(camNear + 1, camera.far);
  const maxShadowDist = Math.min(camFar, Math.max(camNear + 2, shadows.csmMaxDistance ?? 65));
  const lambda = shadows.cascadeLambda ?? 0.65;
  const splits = computeShadowCascadeSplits(camNear, maxShadowDist, count, lambda);

  out.cascadeCount = count;
  out.atlasResolution = Math.max(256, Math.round(shadows.resolution));
  out.blendFraction = Math.max(0, Math.min(0.35, shadows.csmBlendFraction ?? 0.14));
  out.splitDepths.fill(maxShadowDist);

  sInvVP.copy(camera.viewProjectionMatrix);
  if (!sInvVP.invert()) {
    sInvVP.identity();
  }

  for (let i = 0; i < 4; i++) {
    const xy = NDC_XY[i];
    const nc = sNearCorners[i];
    const fc = sFarCorners[i];
    if (!xy || !nc || !fc) continue;
    unprojectNdcCorner(sInvVP, xy[0], xy[1], clipDepth === 'zero-to-one' ? 0 : -1, nc);
    unprojectNdcCorner(sInvVP, xy[0], xy[1], 1, fc);
  }

  sLightDir.copy(sunDirection).normalize();
  if (Math.abs(sLightDir.y) > 0.98) {
    sLightUp.set(0, 0, 1);
  } else {
    sLightUp.set(0, 1, 0);
  }

  const tileRes = count > 1 ? Math.max(64, out.atlasResolution >> 1) : out.atlasResolution;
  const depthSpan = Math.max(1e-3, camFar - camNear);

  for (let c = 0; c < count; c++) {
    const slice = splits[c];
    const dstMat = out.cascadeMatrices[c];
    if (!slice || !dstMat) continue;

    out.splitDepths[c] = slice.far;
    const tNear = (slice.near - camNear) / depthSpan;
    const tFar = (slice.far - camNear) / depthSpan;

    sCenter.set(0, 0, 0);
    for (let i = 0; i < 4; i++) {
      const nc = sNearCorners[i];
      const fc = sFarCorners[i];
      const sn = sSliceCorners[i];
      const sf = sSliceCorners[i + 4];
      if (!nc || !fc || !sn || !sf) continue;
      sn.set(
        nc.x + (fc.x - nc.x) * tNear,
        nc.y + (fc.y - nc.y) * tNear,
        nc.z + (fc.z - nc.z) * tNear,
      );
      sf.set(nc.x + (fc.x - nc.x) * tFar, nc.y + (fc.y - nc.y) * tFar, nc.z + (fc.z - nc.z) * tFar);
      sCenter.x += sn.x + sf.x;
      sCenter.y += sn.y + sf.y;
      sCenter.z += sn.z + sf.z;
    }
    sCenter.scale(1 / 8);

    // Bounding sphere radius keeps ortho bounds invariant under camera rotation (no shadow crawl)
    let radius = 1.0;
    for (let i = 0; i < 8; i++) {
      const pt = sSliceCorners[i];
      if (!pt) continue;
      const d = Math.hypot(pt.x - sCenter.x, pt.y - sCenter.y, pt.z - sCenter.z);
      if (d > radius) radius = d;
    }
    radius = Math.ceil(radius * 16) / 16;

    const backDist = Math.max(radius * 2.2, (shadows.far - shadows.near) * 0.55);
    sEye.set(
      sCenter.x + sLightDir.x * backDist,
      sCenter.y + sLightDir.y * backDist,
      sCenter.z + sLightDir.z * backDist,
    );
    sLightView.lookAt(sEye, sCenter, sLightUp);
    sLightProj.orthographic(
      -radius,
      radius,
      -radius,
      radius,
      0.5,
      backDist + radius * 1.6,
      'minus-one-to-one',
    );
    dstMat.multiplyMatrices(sLightProj, sLightView);

    // Snap orthographic origin to shadow atlas tile texels
    const halfTex = tileRes * 0.5;
    const e = dstMat.elements;
    const sx = (e[12] ?? 0) * halfTex;
    const sy = (e[13] ?? 0) * halfTex;
    e[12] = (e[12] ?? 0) + (Math.round(sx) - sx) / halfTex;
    e[13] = (e[13] ?? 0) + (Math.round(sy) - sy) / halfTex;

    out.matrices.set(e, c * 16);
  }

  return out;
}
