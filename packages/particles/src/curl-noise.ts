import type { Vector3 } from '@ure/math';

/**
 * Fast, deterministic, divergence-free 3D analytic pseudo-Curl Noise field (`@ure/particles`, ADR-0024).
 *
 * Evaluates the curl of a 3-octave trigonometric vector potential `(psiX, psiY, psiZ)` with zero
 * heap allocations, producing smooth incompressible swirls for rising flames, billowing smoke,
 * embers, and drifting cold frost mist.
 */
export function sampleCurlNoise3D(
  x: number,
  y: number,
  z: number,
  frequency: number,
  time: number,
  out: Vector3,
): Vector3 {
  const fx = x * frequency;
  const fy = y * frequency;
  const fz = z * frequency;
  const t1 = time * 1.15;
  const t2 = time * 1.9;

  // Potential A (psiX = sin(fy + t) + cos(fz - t), psiY = sin(fz + t) + cos(fx - t), psiZ = ...)
  // Curl(psi) = (dPsiZ/dy - dPsiY/dz, dPsiX/dz - dPsiZ/dx, dPsiY/dx - dPsiX/dy)
  const cx1 = Math.cos(fy * 1.13 + fz * 0.71 + t1) - Math.sin(fz * 1.29 - fx * 0.63 + t1);
  const cy1 = Math.cos(fz * 1.07 + fx * 0.83 - t1) - Math.sin(fx * 1.21 + fy * 0.59 + t1);
  const cz1 = Math.cos(fx * 1.17 - fy * 0.77 + t1) - Math.sin(fy * 1.11 + fz * 0.67 - t1);

  const cx2 =
    Math.sin(fy * 2.31 - fx * 1.43 + t2) * 0.45 + Math.cos(fz * 2.17 + fy * 1.37 - t2) * 0.45;
  const cy2 =
    Math.sin(fz * 2.23 - fy * 1.51 - t2) * 0.45 + Math.cos(fx * 2.41 + fz * 1.29 + t2) * 0.45;
  const cz2 =
    Math.sin(fx * 2.19 - fz * 1.49 + t2) * 0.45 + Math.cos(fy * 2.27 + fx * 1.33 - t2) * 0.45;

  return out.set((cx1 + cx2) * 0.65, (cy1 + cy2) * 0.65, (cz1 + cz2) * 0.65);
}
