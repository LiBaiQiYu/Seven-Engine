import type { RvoAgentInput, RvoSolverOptions } from './contracts';

/**
 * Deterministic Reciprocal Velocity Obstacle (RVO) crowd avoidance solver (ADR-0027):
 * Evaluates collision-free 2D steering velocities for dense hero/creep/unit crowds with
 * zero per-frame allocations (`outVelocities` packed as `[vx0, vz0, vx1, vz1, ...]`).
 */
export class RvoCrowdSolver {
  public timeHorizon: number;
  public neighborDist: number;
  public sampleSteps: number;

  public constructor(options: RvoSolverOptions = {}) {
    this.timeHorizon = Math.max(0.15, options.timeHorizon ?? 1.25);
    this.neighborDist = Math.max(0.5, options.neighborDist ?? 4.5);
    this.sampleSteps = Math.max(4, Math.round(options.sampleSteps ?? 10));
  }

  /**
   * Compute collision-free velocities for all `agents` into `outVelocities` (`length >= agents.length * 2`).
   * Returns `outVelocities`.
   */
  public computeVelocities(
    agents: readonly RvoAgentInput[],
    outVelocities: Float32Array,
  ): Float32Array {
    const n = agents.length;
    const neighborDistSq = this.neighborDist * this.neighborDist;
    const horizon = this.timeHorizon;
    const steps = this.sampleSteps;

    for (let i = 0; i < n; i++) {
      const a = agents[i];
      if (!a) continue;

      const prefSpeed = Math.hypot(a.prefVx, a.prefVz);
      const clampedPrefSpeed = Math.min(prefSpeed, a.maxSpeed);
      const baseVx = prefSpeed > 1e-5 ? (a.prefVx / prefSpeed) * clampedPrefSpeed : 0;
      const baseVz = prefSpeed > 1e-5 ? (a.prefVz / prefSpeed) * clampedPrefSpeed : 0;

      // Soft physical separation impulse if already penetrating a neighbor's personal radius
      let sepX = 0;
      let sepZ = 0;
      let hasNearby = false;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const b = agents[j];
        if (!b) continue;
        const dx = a.x - b.x;
        const dz = a.z - b.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > neighborDistSq) continue;
        hasNearby = true;
        const minR = a.radius + b.radius;
        if (dSq < minR * minR) {
          const dist = Math.sqrt(dSq);
          const overlap = minR - dist;
          if (dist > 1e-4) {
            sepX += (dx / dist) * overlap * 3.2;
            sepZ += (dz / dist) * overlap * 3.2;
          } else {
            // Deterministic symmetry breaker when exact centers coincide
            const ang = (i * 2.399963) % (Math.PI * 2);
            sepX += Math.cos(ang) * minR * 2.0;
            sepZ += Math.sin(ang) * minR * 2.0;
          }
        }
      }

      if (!hasNearby) {
        outVelocities[i * 2] = baseVx;
        outVelocities[i * 2 + 1] = baseVz;
        continue;
      }

      // Stationary units only apply a bounded separation impulse so hold-position units do not drift/oscillate.
      if (prefSpeed <= 1e-4) {
        const sepMag = Math.hypot(sepX, sepZ);
        const cap = a.maxSpeed * 0.45;
        if (sepMag > cap && sepMag > 1e-5) {
          outVelocities[i * 2] = (sepX / sepMag) * cap;
          outVelocities[i * 2 + 1] = (sepZ / sepMag) * cap;
        } else {
          outVelocities[i * 2] = sepX;
          outVelocities[i * 2 + 1] = sepZ;
        }
        continue;
      }

      // Evaluate preferred velocity + rotated/scaled RVO candidates and pick minimum-penalty velocity
      let bestVx = baseVx + sepX;
      let bestVz = baseVz + sepZ;
      const bestLen = Math.hypot(bestVx, bestVz);
      if (bestLen > a.maxSpeed && bestLen > 1e-5) {
        bestVx = (bestVx / bestLen) * a.maxSpeed;
        bestVz = (bestVz / bestLen) * a.maxSpeed;
      }
      let bestPenalty = this.scoreCandidate(
        i,
        a,
        bestVx,
        bestVz,
        baseVx,
        baseVz,
        agents,
        neighborDistSq,
        horizon,
      );

      if (bestPenalty > 0.01 && a.maxSpeed > 1e-4) {
        const refAng = prefSpeed > 1e-4 ? Math.atan2(baseVz, baseVx) : 0;
        const candSpeed = clampedPrefSpeed > 0.1 ? clampedPrefSpeed : a.maxSpeed * 0.65;

        // Fan angles symmetrically around preferred heading (tiny right-hand bias breaks head-on deadlocks!)
        for (let k = 1; k <= steps; k++) {
          const delta = (k / steps) * Math.PI * 0.85;
          for (let side = 0; side < 2; side++) {
            const ang = refAng + (side === 0 ? delta : -delta);
            const cvx = Math.cos(ang) * candSpeed + sepX * 0.5;
            const cvz = Math.sin(ang) * candSpeed + sepZ * 0.5;
            const mag = Math.hypot(cvx, cvz);
            const fx = mag > a.maxSpeed ? (cvx / mag) * a.maxSpeed : cvx;
            const fz = mag > a.maxSpeed ? (cvz / mag) * a.maxSpeed : cvz;
            const pen =
              this.scoreCandidate(i, a, fx, fz, baseVx, baseVz, agents, neighborDistSq, horizon) +
              (side === 0 ? 0 : 0.002); // Consistent right-hand pass tie-break
            if (pen < bestPenalty) {
              bestPenalty = pen;
              bestVx = fx;
              bestVz = fz;
            }
          }
        }

        // Also test slowed-down yield candidate (`0.35x` speed) for narrow corridor queues
        const slowVx = baseVx * 0.35 + sepX * 0.65;
        const slowVz = baseVz * 0.35 + sepZ * 0.65;
        const slowPen = this.scoreCandidate(
          i,
          a,
          slowVx,
          slowVz,
          baseVx,
          baseVz,
          agents,
          neighborDistSq,
          horizon,
        );
        if (slowPen < bestPenalty) {
          bestVx = slowVx;
          bestVz = slowVz;
        }
      }

      outVelocities[i * 2] = bestVx;
      outVelocities[i * 2 + 1] = bestVz;
    }

    return outVelocities;
  }

  private scoreCandidate(
    selfIdx: number,
    a: RvoAgentInput,
    cvx: number,
    cvz: number,
    prefVx: number,
    prefVz: number,
    agents: readonly RvoAgentInput[],
    neighborDistSq: number,
    horizon: number,
  ): number {
    // Deviation from desired velocity + mild continuity damping to suppress 2-frame heading oscillation.
    let penalty = Math.hypot(cvx - prefVx, cvz - prefVz);
    if (a.vx * a.vx + a.vz * a.vz > 0.01) {
      penalty += 0.18 * Math.hypot(cvx - a.vx, cvz - a.vz);
    }
    let minTtc = Infinity;

    for (let j = 0; j < agents.length; j++) {
      if (j === selfIdx) continue;
      const b = agents[j];
      if (!b) continue;
      const relPx = b.x - a.x;
      const relPz = b.z - a.z;
      const distSq = relPx * relPx + relPz * relPz;
      if (distSq > neighborDistSq) continue;

      // Reciprocal relative velocity (RVO apex = 0.5 * (vA + vB) => 2*cand - vA - vB)
      const relVx = 2 * cvx - a.vx - b.vx;
      const relVz = 2 * cvz - a.vz - b.vz;
      const combR = a.radius + b.radius + 0.04;
      const combRSq = combR * combR;

      const c = distSq - combRSq;
      if (c <= 0) {
        // Already overlapping: penalize moving closer
        const closing = relPx * relVx + relPz * relVz;
        if (closing > 0) {
          minTtc = Math.min(minTtc, 0.04);
        }
        continue;
      }

      const vSq = relVx * relVx + relVz * relVz;
      if (vSq < 1e-6) continue;
      const bTerm = relPx * relVx + relPz * relVz;
      if (bTerm <= 0) continue; // Moving apart

      const disc = bTerm * bTerm - vSq * c;
      if (disc < 0) continue; // Misses collision cone

      const ttc = (bTerm - Math.sqrt(disc)) / vSq;
      if (ttc >= 0 && ttc < minTtc) {
        minTtc = ttc;
      }
    }

    if (minTtc < horizon) {
      penalty += (horizon / Math.max(0.04, minTtc)) * 2.2;
    }
    return penalty;
  }
}
