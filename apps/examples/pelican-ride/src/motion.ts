import { TwoBoneIK2D } from '@ure/animation';
/** Rider artboard coordinates (right, down). Clockwise radians start at the top of the crank. */
export type Era = 'rock' | 'brass' | 'coast';

export interface RideSpec {
  readonly hipX: number;
  readonly hipY: number;
  readonly thigh: number;
  readonly shin: number;
  readonly crankX: number;
  readonly crankY: number;
  readonly crankRadius: number;
  readonly frontX: number;
  readonly frontY: number;
  readonly frontRadius: number;
  readonly rearX: number;
  readonly rearY: number;
  readonly rearRadius: number;
  /** Driven wheel turns per crank turn. */
  readonly gearing: number;
}

const rock: RideSpec = Object.freeze({
  hipX: 244,
  hipY: 323,
  thigh: 87,
  shin: 98,
  crankX: 290,
  crankY: 463,
  crankRadius: 44,
  frontX: 451,
  frontY: 472,
  frontRadius: 88,
  rearX: 163,
  rearY: 472,
  rearRadius: 88,
  gearing: 1.75,
});

const brass: RideSpec = Object.freeze({
  hipX: 305,
  hipY: 229,
  thigh: 113,
  shin: 122,
  crankX: 377,
  crankY: 415,
  crankRadius: 47,
  frontX: 377,
  frontY: 415,
  frontRadius: 145,
  rearX: 132,
  rearY: 502,
  rearRadius: 58,
  gearing: 1,
});

const coast: RideSpec = Object.freeze({ ...rock, gearing: 2.75 });
export function rideSpec(era: Era): RideSpec {
  return era === 'coast' ? coast : era === 'rock' ? rock : brass;
}

class Leg {
  hipX = 0;
  hipY = 0;
  kneeX = 0;
  kneeY = 0;
  ankleX = 0;
  ankleY = 0;
  pedalX = 0;
  pedalY = 0;
  footAngle = 0;
}

/** The rider owns both pose buffers and updates them in place, including after a stop. */
export type LegPose = Readonly<Leg>;

function solveLeg(
  solver: TwoBoneIK2D,
  leg: Leg,
  spec: RideSpec,
  hipX: number,
  hipY: number,
  offsetX: number,
  offsetY: number,
  footAngle: number,
): void {
  leg.hipX = hipX;
  leg.hipY = hipY;
  leg.pedalX = spec.crankX + offsetX;
  leg.pedalY = spec.crankY + offsetY;

  // The pedal turns freely on its spindle. Rotate the foot's ankle (-12, -16)
  // around the contact point, leaving the sole on the platform through recovery.
  leg.footAngle = footAngle;
  const c = Math.cos(footAngle);
  const s = Math.sin(footAngle);
  leg.ankleX = leg.pedalX - 12 * c + 16 * s;
  leg.ankleY = leg.pedalY - 12 * s - 16 * c;

  solver.solve(hipX, hipY, leg.ankleX, leg.ankleY, 1);
  leg.kneeX = solver.jointX;
  leg.kneeY = solver.jointY;
}

// 48 rpm at 24s must land on 316 degrees in the dimension storyboard.
const storyPhase = (244 * Math.PI) / 180;
const acceleration = 48; // rpm per second
const cruise = (48 / 60) * 2 * Math.PI;

/** Integrate smoothstep over the two-second handover, then cruise at the new ratio. */
function inkTravel(time: number): number {
  if (time <= 12) return 0;
  if (time >= 14) return time - 13;
  const s = (time - 12) / 2;
  return s * s * s * (2 - s);
}

/** All angles accumulate through multiple revolutions. */
export class RideMotion {
  readonly era: Era;
  private readonly solver: TwoBoneIK2D;
  private readonly spec: RideSpec;
  private readonly travelPerRadian: number;
  private readonly inkSpeedGain: number;
  private readonly nearLeg = new Leg();
  private readonly farLeg = new Leg();
  private rotation = 0;
  private cadence = 48;
  private time = 0;

  static story(era: Era) {
    return new RideMotion(era, true, storyPhase);
  }
  constructor(
    era: Era,
    journey = false,
    private readonly startPhase = (2 * Math.PI) / 9,
  ) {
    this.era = era;
    this.spec = rideSpec(era);
    this.solver = new TwoBoneIK2D(this.spec.thigh, this.spec.shin);
    const drivenRadius = era === 'rock' ? this.spec.rearRadius : this.spec.frontRadius;
    this.travelPerRadian = this.spec.gearing * drivenRadius;
    this.inkSpeedGain =
      journey && era === 'rock' ? (2 - this.spec.gearing) * drivenRadius * cruise : 0;
    this.solve();
  }

  reset() {
    this.rotation = 0;
    this.cadence = 48;
    this.time = 0;
    this.solve();
  }
  get near(): LegPose {
    return this.nearLeg;
  }
  get far(): LegPose {
    return this.farLeg;
  }
  get phase(): number {
    return this.startPhase + this.rotation;
  }
  /** Authored seconds at 48 RPM. The story follows the crank even during speed changes. */
  get travelTime(): number {
    return this.rotation / cruise;
  }
  get distance(): number {
    return this.rotation * this.travelPerRadian + this.inkSpeedGain * inkTravel(this.travelTime);
  }
  get frontAngle(): number {
    return this.distance / this.spec.frontRadius;
  }
  get rearAngle(): number {
    return this.distance / this.spec.rearRadius;
  }
  get rpm(): number {
    return this.cadence;
  }
  get seconds(): number {
    return this.time;
  }

  /** Advance in simulation seconds with a constant command. Invalid or paused steps are inert. */
  advance(dtSeconds: number, targetRpm: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0 || !Number.isFinite(targetRpm)) return;
    const target = Math.min(96, Math.max(0, targetRpm));
    const gap = target - this.cadence;
    const ramp = Math.min(dtSeconds, Math.abs(gap) / acceleration);
    const next =
      Math.abs(gap) <= acceleration * dtSeconds
        ? target
        : this.cadence + Math.sign(gap) * acceleration * dtSeconds;

    // Integrate the linear ramp and any remaining cruise time inside this step.
    const rpmSeconds = (this.cadence + next) * 0.5 * ramp + next * (dtSeconds - ramp);
    this.rotation += rpmSeconds * ((2 * Math.PI) / 60);
    this.cadence = next;
    this.time += dtSeconds;
    this.solve();
  }

  // Negative time on the opening rig supplies the last downstroke before frame zero.
  preRoll(offset: number, cadence: number) {
    this.rotation = offset * cruise;
    this.time = offset;
    this.cadence = cadence;
    this.solve();
  }
  wrap(remainder: number) {
    this.rotation = Math.max(0, remainder) * cruise;
    this.time = this.cadence > 0 ? (Math.max(0, remainder) * 48) / this.cadence : 0;
    this.solve();
  }
  landFeet(weight: number) {
    this.solve();
    if (weight <= 0) return;
    const w = Math.min(weight, 1);
    const s = this.spec;
    this.support(this.nearLeg, s, 317, w);
    this.support(this.farLeg, s, 330, w);
  }
  private support(leg: Leg, s: RideSpec, x: number, w: number) {
    solveLeg(
      this.solver,
      leg,
      s,
      leg.hipX + (s.hipX - leg.hipX) * w,
      leg.hipY + (s.hipY - leg.hipY) * w,
      leg.pedalX + (x - leg.pedalX) * w - s.crankX,
      leg.pedalY + (445 - leg.pedalY) * w - s.crankY,
      leg.footAngle * (1 - w),
    );
  }
  private solve(): void {
    const angle = this.phase;
    const spec = this.spec;
    // Two small weight shifts per turn, with the forward motion lagging the load.
    const hipX = spec.hipX + 0.85 * Math.sin(2 * angle - 0.45);
    const hipY = spec.hipY - 1.25 * Math.cos(2 * angle);
    const x = spec.crankRadius * Math.sin(angle);
    const y = -spec.crankRadius * Math.cos(angle);
    const toeLift = 0.125 * Math.sin(angle + 0.65);
    solveLeg(this.solver, this.nearLeg, spec, hipX, hipY, x, y, 0.035 - toeLift);
    solveLeg(this.solver, this.farLeg, spec, hipX, hipY, -x, -y, 0.035 + toeLift);
  }
}
