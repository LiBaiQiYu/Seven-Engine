import type { Mesh } from '@ure/geometry';
import type { InterpolatedInertiaState } from './inertia-controller';
import { SINGULARITY_CHEST_LOCAL, type SingularityVec3Out } from './singularity-types';

/**
 * Pure deterministic CPU mirror of the V3 GPU exact-incompressible 3-factor fluid deformation:
 * 1. Uniform axial-transverse stretch tensor (`lambda * invSqrt(lambda)^2 === 1.000`)
 * 2. Differential vertical-spine twist around Y (`det J === 1`)
 * 3. Layered horizontal zone inertia shear & centrifugal turn bank (`det J === 1`)
 *
 * Also supplies `estimateDeformedVolumeRatio` with virtual top/bottom cap closure
 * so open fluted tube meshes report true enclosed 3D volume via the Divergence Theorem.
 */

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(edge1 - edge0, 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deform a local-space body point using the exact 3-factor incompressible field
 * mirrored verbatim in GLSL ES 3.00 and WGSL vertex shaders.
 */
export function deformLocalPoint(
  lx: number,
  ly: number,
  lz: number,
  _thickness: number,
  morphAmp: number,
  inertia: InterpolatedInertiaState,
  tipLagFactor: number,
  out: SingularityVec3Out,
): SingularityVec3Out {
  const cx = SINGULARITY_CHEST_LOCAL[0];
  const cy = SINGULARITY_CHEST_LOCAL[1];
  const cz = SINGULARITY_CHEST_LOCAL[2];

  const dx = lx - cx;
  const dy = ly - cy;
  const dz = lz - cz;
  const yDist = Math.abs(dy);
  const rXZ = Math.hypot(dx, dz);

  // Factor 1: exact det(J)=1 uniform axial-transverse stretch tensor
  const sdx = inertia.stretchDirX;
  const sdz = inertia.stretchDirZ;
  const sdLen = Math.hypot(sdx, sdz);
  const axX = sdLen > 1e-4 ? sdx / sdLen : 0;
  const axZ = sdLen > 1e-4 ? sdz / sdLen : 1;
  const perpX = -axZ;
  const perpZ = axX;

  const relAxial = dx * axX + dz * axZ;
  const relPerp = dx * perpX + dz * perpZ;
  const lambda = clamp(1 + inertia.stretchAmount * 0.72, 0.74, 1.44);
  const invSqrtLambda = 1 / Math.sqrt(lambda);

  const px0 = axX * (relAxial * lambda) + perpX * (relPerp * invSqrtLambda);
  const py0 = dy * invSqrtLambda;
  const pz0 = axZ * (relAxial * lambda) + perpZ * (relPerp * invSqrtLambda);

  // Factor 2: exact det(J)=1 vertical-spine differential twist (+ outstretched arm lag)
  const yProfile = smoothstep(0.16, 1.42, yDist);
  const rArm = smoothstep(0.42, 1.25, rXZ) * 0.35;
  const twistAngle = inertia.angLagRad * (0.14 + 0.96 * yProfile + rArm * 0.55);
  const ct = Math.cos(twistAngle);
  const st = Math.sin(twistAngle);
  const tx = px0 * ct - pz0 * st;
  const tz = px0 * st + pz0 * ct;

  // Factor 3: layered horizontal zone inertia shear & centrifugal turn bank
  const rawCore = (1 - smoothstep(0.16, 0.62, yDist)) * (1 - smoothstep(0.36, 0.72, rXZ));
  const rawTip = clamp(
    smoothstep(0.88, 1.68, yDist) * (0.55 + 0.45 * morphAmp) + smoothstep(0.65, 1.35, rXZ) * 0.72,
    0,
    1,
  );
  const rawOuter =
    clamp(smoothstep(0.35, 1.12, yDist) + smoothstep(0.44, 1.0, rXZ) * 0.55, 0, 1) *
    (1 - rawTip * 0.65);
  const rawInner = clamp(1 - rawCore - rawOuter - rawTip, 0, 1);
  const wSum = Math.max(rawCore + rawInner + rawOuter + rawTip, 1e-4);
  const wCore = rawCore / wSum;
  const wInner = rawInner / wSum;
  const wOuter = rawOuter / wSum;
  const wTip = rawTip / wSum;

  const bankFlare = inertia.turnBank * (wInner * 0.25 + wOuter * 0.72 + wTip * 1.05);
  const bankX = tx + bankFlare * 0.28 * (1 - wCore * 0.85);

  const lagX =
    wCore * inertia.coreX +
    wInner * inertia.innerX +
    wOuter * inertia.outerX +
    wTip * inertia.tipsX * tipLagFactor;
  const lagZ =
    wCore * inertia.coreZ +
    wInner * inertia.innerZ +
    wOuter * inertia.outerZ +
    wTip * inertia.tipsZ * tipLagFactor;
  const lagY = wInner * inertia.innerY * 0.35 + wOuter * inertia.outerY * 0.5;

  out.x = cx + bankX + lagX;
  out.y = cy + py0 + lagY;
  out.z = cz + tz + lagZ;
  return out;
}

/** Convenience class wrapper exposing typed instance deformation helper. */
export class BodyDeformation {
  public deformPoint(
    lx: number,
    ly: number,
    lz: number,
    thickness: number,
    morphAmp: number,
    inertia: InterpolatedInertiaState,
    tipLagFactor: number,
    out: SingularityVec3Out,
  ): SingularityVec3Out {
    return deformLocalPoint(lx, ly, lz, thickness, morphAmp, inertia, tipLagFactor, out);
  }
}

interface CapEdge {
  readonly a: number;
  readonly b: number;
}

function signedTet(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): number {
  return (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
}

/**
 * Compute enclosed deformed/rest signed tetrahedral volume ratio (`V_deformed / V_rest`)
 * for a closed or open-tube mesh primitive carrying `POSITION` and `COLOR_0`.
 * Virtually closes top & bottom rim boundary edges so open fluted skirts report true 3D volume.
 */
export function estimateDeformedVolumeRatio(
  mesh: Mesh,
  inertia: InterpolatedInertiaState,
  tipLagFactor = 1,
): number {
  const prim = mesh.primitives[0];
  if (!prim || !prim.indices) return 1;

  const data = prim.vertices.data;
  const stride = Math.max(3, Math.floor(prim.vertices.strideBytes / 4));
  const vCount = prim.vertices.vertexCount;
  const indices = prim.indices;
  const colorAttr = prim.vertices.attributes.find((a) => a.semantic === 'COLOR_0');
  const colorOff = colorAttr ? Math.floor(colorAttr.offsetBytes / 4) : -1;

  if (vCount === 0) return 1;

  let minY = Infinity;
  let maxY = -Infinity;
  const restPos = new Float32Array(vCount * 3);
  const defPos = new Float32Array(vCount * 3);
  const tmp: SingularityVec3Out = { x: 0, y: 0, z: 0 };

  for (let v = 0; v < vCount; v++) {
    const ov = v * stride;
    const vx = data[ov] ?? 0;
    const vy = data[ov + 1] ?? 0;
    const vz = data[ov + 2] ?? 0;
    if (vy < minY) minY = vy;
    if (vy > maxY) maxY = vy;
    const o3 = v * 3;
    restPos[o3] = vx;
    restPos[o3 + 1] = vy;
    restPos[o3 + 2] = vz;

    const th = colorOff >= 0 ? (data[ov + colorOff] ?? 0.7) : 0.7;
    const ma = colorOff >= 0 ? (data[ov + colorOff + 2] ?? 0.5) : 0.5;
    deformLocalPoint(vx, vy, vz, th, ma, inertia, tipLagFactor, tmp);
    defPos[o3] = tmp.x;
    defPos[o3 + 1] = tmp.y;
    defPos[o3 + 2] = tmp.z;
  }

  // Track directed half-edges to find horizontal bottom/top open rim boundary loops
  const dirEdges = new Set<number>();
  const strideKey = vCount + 1;
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] ?? 0;
    const ib = indices[i + 1] ?? 0;
    const ic = indices[i + 2] ?? 0;
    dirEdges.add(ia * strideKey + ib);
    dirEdges.add(ib * strideKey + ic);
    dirEdges.add(ic * strideKey + ia);
  }

  const midY = (minY + maxY) * 0.5;
  const botEdges: CapEdge[] = [];
  const topEdges: CapEdge[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] ?? 0;
    const ib = indices[i + 1] ?? 0;
    const ic = indices[i + 2] ?? 0;
    const checkEdge = (a: number, b: number): void => {
      if (dirEdges.has(b * strideKey + a)) return;
      const ya = restPos[a * 3 + 1] ?? 0;
      const yb = restPos[b * 3 + 1] ?? 0;
      // Ignore vertical UV seam edges; close only horizontal bottom/top rim loops
      if (Math.abs(ya - yb) > 0.14) return;
      if (ya < midY && ya <= minY + 0.25) botEdges.push({ a, b });
      else if (ya >= midY && ya >= maxY - 0.25) topEdges.push({ a, b });
    };
    checkEdge(ia, ib);
    checkEdge(ib, ic);
    checkEdge(ic, ia);
  }

  let restVol = 0;
  let defVol = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const oa = (indices[i] ?? 0) * 3;
    const ob = (indices[i + 1] ?? 0) * 3;
    const oc = (indices[i + 2] ?? 0) * 3;
    restVol += signedTet(
      restPos[oa] ?? 0,
      restPos[oa + 1] ?? 0,
      restPos[oa + 2] ?? 0,
      restPos[ob] ?? 0,
      restPos[ob + 1] ?? 0,
      restPos[ob + 2] ?? 0,
      restPos[oc] ?? 0,
      restPos[oc + 1] ?? 0,
      restPos[oc + 2] ?? 0,
    );
    defVol += signedTet(
      defPos[oa] ?? 0,
      defPos[oa + 1] ?? 0,
      defPos[oa + 2] ?? 0,
      defPos[ob] ?? 0,
      defPos[ob + 1] ?? 0,
      defPos[ob + 2] ?? 0,
      defPos[oc] ?? 0,
      defPos[oc + 1] ?? 0,
      defPos[oc + 2] ?? 0,
    );
  }

  const addCap = (edges: readonly CapEdge[], coords: Float32Array): number => {
    if (edges.length === 0) return 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (!e) continue;
      const o = e.a * 3;
      cx += coords[o] ?? 0;
      cy += coords[o + 1] ?? 0;
      cz += coords[o + 2] ?? 0;
    }
    const inv = 1 / edges.length;
    cx *= inv;
    cy *= inv;
    cz *= inv;
    let capVol = 0;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (!e) continue;
      const oa = e.a * 3;
      const ob = e.b * 3;
      // Reverse edge direction (b -> a -> center) to orient cap outward
      capVol += signedTet(
        coords[ob] ?? 0,
        coords[ob + 1] ?? 0,
        coords[ob + 2] ?? 0,
        coords[oa] ?? 0,
        coords[oa + 1] ?? 0,
        coords[oa + 2] ?? 0,
        cx,
        cy,
        cz,
      );
    }
    return capVol;
  };

  restVol += addCap(botEdges, restPos) + addCap(topEdges, restPos);
  defVol += addCap(botEdges, defPos) + addCap(topEdges, defPos);

  if (Math.abs(restVol) < 1e-5) return 1;
  return defVol / restVol;
}
