import type { ColorLike, Vec3Like } from '@ure/math';
import { clamp } from '@ure/math';
import { RIBBON_VERTEX_FLOATS, type RibbonBatch } from '@ure/renderer-core/contract';

/**
 * Stepped-seed Fractal Midpoint-Displacement Lightning Ribbon emitter (`@ure/vfx`, ADR-0024).
 * Generates camera-facing tapered main lightning bolts + forked branches in 1 shared triangle buffer.
 */

function hashStep(x: number, seed: number): number {
  const s = Math.sin(x * 127.1 + seed * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function writeRibbonVert(
  buf: Float32Array,
  vIdx: number,
  px: number,
  py: number,
  pz: number,
  signedHalfW: number,
  tx: number,
  ty: number,
  tz: number,
  u: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const o = vIdx * RIBBON_VERTEX_FLOATS;
  buf[o] = px;
  buf[o + 1] = py;
  buf[o + 2] = pz;
  buf[o + 3] = signedHalfW;
  buf[o + 4] = tx;
  buf[o + 5] = ty;
  buf[o + 6] = tz;
  buf[o + 7] = u;
  buf[o + 8] = r;
  buf[o + 9] = g;
  buf[o + 10] = b;
  buf[o + 11] = a;
}

function emitPolylineRibbon(
  pts: readonly { readonly x: number; readonly y: number; readonly z: number }[],
  halfW0: number,
  halfW1: number,
  col: ColorLike,
  alpha: number,
  buf: Float32Array,
  startVert: number,
  maxVerts: number,
): number {
  let v = startVert;
  const n = pts.length;
  if (n < 2) return v;

  for (let i = 0; i < n - 1; i++) {
    if (v + 6 > maxVerts) break;
    const p0 = pts[i];
    const p1 = pts[i + 1];
    if (!p0 || !p1) continue;
    const u0 = i / (n - 1);
    const u1 = (i + 1) / (n - 1);
    const tx = p1.x - p0.x;
    const ty = p1.y - p0.y;
    const tz = p1.z - p0.z;
    const w0 = halfW0 + (halfW1 - halfW0) * u0;
    const w1 = halfW0 + (halfW1 - halfW0) * u1;

    writeRibbonVert(buf, v, p0.x, p0.y, p0.z, -w0, tx, ty, tz, u0, col.r, col.g, col.b, alpha);
    writeRibbonVert(buf, v + 1, p0.x, p0.y, p0.z, w0, tx, ty, tz, u0, col.r, col.g, col.b, alpha);
    writeRibbonVert(buf, v + 2, p1.x, p1.y, p1.z, -w1, tx, ty, tz, u1, col.r, col.g, col.b, alpha);
    writeRibbonVert(buf, v + 3, p1.x, p1.y, p1.z, -w1, tx, ty, tz, u1, col.r, col.g, col.b, alpha);
    writeRibbonVert(buf, v + 4, p0.x, p0.y, p0.z, w0, tx, ty, tz, u0, col.r, col.g, col.b, alpha);
    writeRibbonVert(buf, v + 5, p1.x, p1.y, p1.z, w1, tx, ty, tz, u1, col.r, col.g, col.b, alpha);
    v += 6;
  }
  return v;
}

export function emitFractalLightningRibbons(
  start: Vec3Like,
  end: Vec3Like,
  segments: number,
  strands: number,
  forks: number,
  jitterAmplitude: number,
  ribbonHalfWidth: number,
  time: number,
  seed: number,
  coreColor: ColorLike,
  glowColor: ColorLike,
  intensityScale: number,
  ribbonBuf: Float32Array,
  vertCount: number,
  maxVerts: number,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4 || intensityScale <= 0.01) return vertCount;

  const fx = dx / len;
  const fy = dy / len;
  const fz = dz / len;
  const upX = Math.abs(fy) > 0.9 ? 1 : 0;
  const upY = Math.abs(fy) > 0.9 ? 0 : 1;
  let ux = upY * fz;
  let uy = -upX * fz;
  let uz = upX * fy - upY * fx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  const vx = fy * uz - fz * uy;
  const vy = fz * ux - fx * uz;
  const vz = fx * uy - fy * ux;

  // Quantize fractal seed at ~21 Hz (48ms/frame) so lightning snaps authentically instead of wiggling
  const tick = Math.floor(time * 21);
  const segs = Math.max(6, Math.min(24, Math.floor(segments)));
  const count = Math.max(1, Math.min(3, Math.floor(strands)));
  let v = vertCount;

  for (let s = 0; s < count; s++) {
    const isMain = s === 0;
    const pts: { x: number; y: number; z: number }[] = [];
    const amp = jitterAmplitude * (isMain ? 1.0 : 1.38);

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const env = Math.sin(t * Math.PI);
      const mid1 = hashStep(i * 1.9 + tick * 7.3 + s * 29, seed);
      const mid2 = hashStep(i * 3.1 - tick * 5.7 + s * 41, seed + 13);
      const sharp1 = hashStep(i * 5.7 + tick * 11.1 + s * 17, seed + 3) * 0.42;
      const sharp2 = hashStep(i * 6.3 - tick * 9.7 + s * 23, seed + 19) * 0.42;
      const ox = (mid1 + sharp1) * amp * env;
      const oy = (mid2 + sharp2) * amp * env;
      pts.push({
        x: start.x + dx * t + ux * ox + vx * oy,
        y: start.y + dy * t + uy * ox + vy * oy,
        z: start.z + dz * t + uz * ox + vz * oy,
      });
    }

    const col = isMain ? coreColor : glowColor;
    const hw = ribbonHalfWidth * (isMain ? 1.0 : 0.48);
    v = emitPolylineRibbon(pts, hw, hw * 0.65, col, intensityScale, ribbonBuf, v, maxVerts);

    if (isMain && forks > 0) {
      for (let f = 0; f < forks; f++) {
        const pivotIdx = clamp(
          Math.floor(segs * (0.2 + 0.58 * ((f + 0.35 + (tick % 3) * 0.12) / Math.max(1, forks)))),
          2,
          segs - 2,
        );
        const pivot = pts[pivotIdx];
        if (!pivot) continue;
        const fAng = hashStep(f * 13.7 + tick * 4.1, seed + 55) * Math.PI;
        const branchLen = len * (0.22 + 0.16 * Math.abs(hashStep(f * 7.1 + tick, seed + 71)));
        const dirX = fx * 0.58 + (ux * Math.cos(fAng) + vx * Math.sin(fAng)) * 0.82;
        const dirY = fy * 0.58 + (uy * Math.cos(fAng) + vy * Math.sin(fAng)) * 0.82;
        const dirZ = fz * 0.58 + (uz * Math.cos(fAng) + vz * Math.sin(fAng)) * 0.82;

        const fPts: { x: number; y: number; z: number }[] = [pivot];
        for (let k = 1; k <= 5; k++) {
          const ft = k / 5;
          const fEnv = Math.sin(ft * Math.PI * 0.85);
          const j1 = hashStep(k * 4.3 + f * 19 + tick * 6.1, seed + 91) * amp * 0.55 * fEnv;
          const j2 = hashStep(k * 5.1 - f * 23 + tick * 8.3, seed + 107) * amp * 0.55 * fEnv;
          fPts.push({
            x: pivot.x + dirX * branchLen * ft + ux * j1 + vx * j2,
            y: pivot.y + dirY * branchLen * ft + uy * j1 + vy * j2,
            z: pivot.z + dirZ * branchLen * ft + uz * j1 + vz * j2,
          });
        }
        v = emitPolylineRibbon(
          fPts,
          hw * 0.52,
          hw * 0.08,
          glowColor,
          intensityScale * 0.92,
          ribbonBuf,
          v,
          maxVerts,
        );
      }
    }
  }

  return v;
}

export function createVfxRibbonBatch(
  vertices: Float32Array,
  vertexCount: number,
  elapsed: number,
): RibbonBatch | null {
  if (vertexCount < 3) return null;
  return {
    id: '__ure_vfx_ribbons__',
    vertices,
    vertexCount,
    blendMode: 'additive',
    coreSharpness: 6.2,
    coreIntensity: 4.4,
    time: elapsed,
    softFadeDistance: 0.45,
  };
}
