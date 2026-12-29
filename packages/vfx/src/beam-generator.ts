import { type ColorLike, type Vec3Like } from '@ure/math';
import { BILLBOARD_INSTANCE_FLOATS, DEBUG_LINE_FLOATS } from '@ure/renderer-core/contract';

/**
 * Procedural jagged Electric Arc & Plasma Energy Beam emitter (ADR-0022).
 *
 * Synthesizes multi-strand displaced lightning line segments plus glowing plasma billboard nodes
 * along the arc into caller-owned scratch buffers (zero per-frame heap allocations).
 */

export interface BeamEmitParams {
  readonly start: Vec3Like;
  readonly end: Vec3Like;
  readonly segments: number;
  readonly strands: number;
  readonly jitterAmplitude: number;
  readonly time: number;
  readonly seed: number;
  readonly coreColor: ColorLike;
  readonly glowColor: ColorLike;
  readonly sparkSize: number;
  readonly intensityScale: number;
}

function beamNoise(x: number, seed: number): number {
  const s = Math.sin(x * 12.9898 + seed * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/**
 * Append crackling energy-beam line vertices into `lineBuf` (starting at `lineVertexCount`) and
 * luminous plasma core billboard instances into `billboardBuf` (starting at `billboardCount`).
 */
export function emitEnergyBeamGeometry(
  params: BeamEmitParams,
  lineBuf: Float32Array,
  lineVertexCount: number,
  maxLineVertices: number,
  billboardBuf: Float32Array,
  billboardCount: number,
  maxBillboards: number,
): { readonly lineVertexCount: number; readonly billboardCount: number } {
  const { start, end, coreColor, glowColor } = params;
  const segs = Math.max(4, Math.min(32, Math.floor(params.segments)));
  const strands = Math.max(1, Math.min(4, Math.floor(params.strands)));
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return { lineVertexCount, billboardCount };

  const invL = 1 / len;
  const fx = dx * invL;
  const fy = dy * invL;
  const fz = dz * invL;

  // Orthonormal tangent basis (u, v) perpendicular to beam direction
  const upX = Math.abs(fy) > 0.92 ? 1 : 0;
  const upY = Math.abs(fy) > 0.92 ? 0 : 1;
  const upZ = 0;
  let ux = upY * fz - upZ * fy;
  let uy = upZ * fx - upX * fz;
  let uz = upX * fy - upY * fx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  const vx = fy * uz - fz * uy;
  const vy = fz * ux - fx * uz;
  const vz = fx * uy - fy * ux;

  // Quantize crackle frame at ~22 Hz so arcs snap crisply like real electrical discharge
  const tick = Math.floor(params.time * 22);
  let lv = lineVertexCount;
  let bc = billboardCount;

  for (let s = 0; s < strands; s++) {
    const isPrimary = s === 0;
    const amp = params.jitterAmplitude * (isPrimary ? 1.0 : 1.45);
    const col = isPrimary ? coreColor : glowColor;
    const boost = (isPrimary ? 2.4 : 1.55) * params.intensityScale;
    let prevX = start.x;
    let prevY = start.y;
    let prevZ = start.z;

    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const env = Math.sin(t * Math.PI); // Pin exact endpoints at t=0 and t=1
      const n1 =
        beamNoise(i * 1.7 + tick * 3.1 + s * 19.3, params.seed) * 0.65 +
        Math.sin(t * 14 + params.time * 18 + s * 2.1) * 0.35;
      const n2 =
        beamNoise(i * 2.9 - tick * 2.3 + s * 31.7, params.seed + 7) * 0.65 +
        Math.cos(t * 11 - params.time * 15 + s * 3.7) * 0.35;

      const px = start.x + dx * t + (ux * n1 + vx * n2) * (amp * env);
      const py = start.y + dy * t + (uy * n1 + vy * n2) * (amp * env);
      const pz = start.z + dz * t + (uz * n1 + vz * n2) * (amp * env);

      if (lv + 2 <= maxLineVertices) {
        const o0 = lv * DEBUG_LINE_FLOATS;
        lineBuf[o0] = prevX;
        lineBuf[o0 + 1] = prevY;
        lineBuf[o0 + 2] = prevZ;
        lineBuf[o0 + 3] = col.r * boost;
        lineBuf[o0 + 4] = col.g * boost;
        lineBuf[o0 + 5] = col.b * boost;
        lineBuf[o0 + 6] = 1.0;

        const o1 = (lv + 1) * DEBUG_LINE_FLOATS;
        lineBuf[o1] = px;
        lineBuf[o1 + 1] = py;
        lineBuf[o1 + 2] = pz;
        lineBuf[o1 + 3] = col.r * boost;
        lineBuf[o1 + 4] = col.g * boost;
        lineBuf[o1 + 5] = col.b * boost;
        lineBuf[o1 + 6] = 1.0;
        lv += 2;
      }

      // Emit glowing plasma nodes along the primary arc to illuminate surrounding HDR Bloom
      if (isPrimary && bc < maxBillboards) {
        const bo = bc * BILLBOARD_INSTANCE_FLOATS;
        billboardBuf[bo] = (prevX + px) * 0.5;
        billboardBuf[bo + 1] = (prevY + py) * 0.5;
        billboardBuf[bo + 2] = (prevZ + pz) * 0.5;
        billboardBuf[bo + 3] = params.sparkSize * (0.75 + 0.55 * env);
        billboardBuf[bo + 4] = glowColor.r * 2.6 * params.intensityScale;
        billboardBuf[bo + 5] = glowColor.g * 2.6 * params.intensityScale;
        billboardBuf[bo + 6] = glowColor.b * 2.6 * params.intensityScale;
        billboardBuf[bo + 7] = 0.92 * params.intensityScale;
        billboardBuf[bo + 8] = t * 6.28 + params.time * 3;
        bc++;
      }

      prevX = px;
      prevY = py;
      prevZ = pz;
    }
  }

  return { lineVertexCount: lv, billboardCount: bc };
}
