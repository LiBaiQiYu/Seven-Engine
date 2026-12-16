/**
 * Analytic planar IK. Reuse one solver per chain. Coordinates and lengths
 * must share the same units. Results are overwritten in place on each solve.
 */
export class TwoBoneIK2D {
  public jointX = 0;
  public jointY = 0;
  public endX = 0;
  public endY = 0;
  private readonly minReach: number;
  private readonly maxReach: number;

  public constructor(
    private readonly upper: number,
    private readonly lower: number,
  ) {
    this.maxReach = upper + lower;
    this.minReach = Math.abs(upper - lower);
    if (!(upper > 0 && lower > 0 && Number.isFinite(this.maxReach))) {
      throw new RangeError('TwoBoneIK2D requires positive lengths with a finite sum.');
    }
  }

  /**
   * +1 bends toward (dy, -dx), -1 toward (-dy, dx). Coincident endpoints
   * use +X as the reference direction. Returns true for reachable targets.
   * Out-of-range targets are projected to the nearest reachable radius.
   * Invalid input or numeric overflow returns false without changing the pose.
   */
  public solve(
    rootX: number,
    rootY: number,
    targetX: number,
    targetY: number,
    bend: 1 | -1,
  ): boolean {
    const dx = targetX - rootX;
    const dy = targetY - rootY;
    const distance = Math.hypot(dx, dy);
    if (!Number.isFinite(distance) || (bend !== 1 && bend !== -1)) return false;

    const ux = distance === 0 ? 1 : dx / distance;
    const uy = distance === 0 ? 0 : dy / distance;
    const reach = Math.max(this.minReach, Math.min(this.maxReach, distance));
    const reached = distance === reach;
    const endX = reached ? targetX : rootX + reach * ux;
    const endY = reached ? targetY : rootY + reach * uy;

    // Exact tangencies avoid a small spurious side offset due to roundoff.
    let along: number;
    if (reach === 0) along = 0;
    else if (reach === this.maxReach) along = this.upper;
    else if (reach === this.minReach) along = this.upper > this.lower ? this.upper : -this.upper;
    else {
      // Factor a²-b² and divide before multiplying. This also handles
      // equal lengths when the target is very close to the root.
      along = reach * 0.5 + ((this.upper - this.lower) / reach) * (this.maxReach * 0.5);
    }
    const cosine = Math.max(-1, Math.min(1, along / this.upper));
    const offset = bend * this.upper * Math.sqrt((1 - cosine) * (1 + cosine));
    const jointX = rootX + (ux * along + uy * offset);
    const jointY = rootY + (uy * along - ux * offset);
    if (
      !Number.isFinite(jointX) ||
      !Number.isFinite(jointY) ||
      !Number.isFinite(endX) ||
      !Number.isFinite(endY)
    )
      return false;

    this.jointX = jointX;
    this.jointY = jointY;
    this.endX = endX;
    this.endY = endY;
    return reached;
  }
}
