import { ease } from './rock-route';
import type { Workshop } from './workshop';

function cue(t: number, a: number, b: number, c: number, d: number) {
  return ease(t, a, b) * (1 - ease(t, c, d));
}

// Distance cues direct attention. Elapsed time drives involuntary movement on holds.
export class Expression {
  open = 1;
  dx = 0;
  dy = 0;
  tilt = 0;
  jaw = 0;
  inhale = 0;

  sample(coast: boolean, time: number, seconds: number, rpm: number) {
    const look = coast ? cue(time, 45.52, 45.8, 50, 50.4) : cue(time, 29.68, 29.93, 32.15, 32.6);
    const follow = coast ? cue(time, 46, 47.5, 50.25, 52) : cue(time, 30, 30.78, 32.4, 33.36);
    const focus = coast ? cue(time, 52.3, 52.63, 55.25, 55.8) : cue(time, 37.81, 38.21, 40.6, 41.3);
    const brace = coast ? cue(time, 52.7, 53.5, 55.35, 56) : cue(time, 38.2, 38.92, 40.74, 41.5);
    const t = (seconds + (coast ? 0.6 : 0)) % 10;
    const dt = t - (t < 3 ? 1.45 : t < 5 ? 4.38 : t < 8 ? 7.57 : 8.32);
    const blink = cue(dt, -0.076, 0, 0.046, 0.175);
    const effort = rpm / 96;
    this.open = (1 - 0.27 * focus - 0.1 * effort + 0.08 * look) * (1 - 0.95 * blink);
    this.dx = 4 - 3.8 * look + 1.4 * focus + 0.45 * Math.sin(seconds * 1.35);
    this.dy = -3.6 * look + 2.5 * focus + 0.5 * Math.sin(seconds * 2.1);
    this.tilt = (coast ? -0.116 : -0.087) * follow + 0.085 * brace;
    this.inhale = Math.sin(seconds * 2.55 - 0.57);
    this.jaw = 0.012 + 0.043 * follow + 0.016 * brace + 0.012 * this.inhale * (0.4 + 0.6 * effort);
  }
}

type Part = ReturnType<Workshop['part']>;

// Each station is an ellipse with independent depth and height. The throat
// hangs from the jaw line, with most of its volume behind the midpoint.
function mandible(part: Part, length: number, lower: boolean) {
  const width = (t: number) =>
    lower ? 1 + 19 * (1 - t) + 11 * Math.sin(Math.PI * t) : 2 + 21 * (1 - t * t);
  const height = (t: number) =>
    lower
      ? 1 + 10 * (1 - t) + 15 * Math.sin(Math.PI * t) * (1.26 - 0.62 * t)
      : 2 + 10 * (1 - t * t);
  const axis = (t: number) => (lower ? 6 + height(t) + 5 * t : 2 + 11 * t ** 5);
  const color = lower ? '#f4892d' : '#ffbf45';
  // Bake adjacent angular bands with shared positions and normals. No
  // overlapping highlight geometry at grazing angles.
  const band = (start: number, end: number, paint: string, steps: number) => {
    for (const side of [-1, 1]) {
      part.grid(steps, 40, (v, t) => {
        const angle = side * (start + (end - start) * (side > 0 ? v : 1 - v));
        const a = Math.cos(angle),
          b = Math.sin(angle);
        const r = height(t),
          w = width(t),
          h = 0.0001;
        const dy = axis(t + h) - axis(t - h) + a * (height(t + h) - height(t - h));
        const dz = b * (width(t + h) - width(t - h));
        part.vertex(
          paint,
          t * length,
          axis(t) + a * r,
          b * w,
          -((dy * a) / r + (dz * b) / w) / (2 * h * length),
          a / r,
          b / w,
        );
      });
    }
  };
  if (lower) {
    band(0, 1.08, color, 6);
    band(1.08, 1.22, '#ffae40', 1);
    band(1.22, Math.PI, color, 10);
  } else {
    band(0, 0.85, color, 4);
    band(0.85, 1.14, '#803521', 2);
    band(1.14, 2.18, color, 6);
    band(2.18, 2.45, '#ffdf82', 2);
    band(2.45, Math.PI, color, 4);
  }
  for (const side of [-1, 1]) {
    if (!lower) part.ball('#883a23', 18, 0, side * 22.6, 6, 1.9, 1.6);
  }
  if (!lower) {
    part.ball('#ffaf32', length - 1, 13, 0, 4, 4, 4);
    part.rod('#d6561c', length, 13, 0, length + 2, 23, 0, 3.6, 0.55);
  } else part.ball('#f4892d', length, 12, 0, 1.5, 1.5, 1.5);
}

class SpringValue {
  public value = 0;
  private velocity = 0;

  public reset(target: number): void {
    this.value = target;
    this.velocity = 0;
  }

  public update(target: number, dt: number, stiffness: number, damping: number): number {
    if (dt <= 0) return this.value;
    const steps = Math.min(6, Math.max(1, Math.ceil(dt / (1 / 90))));
    const step = dt / steps;
    for (let i = 0; i < steps; i++) {
      const acceleration = (target - this.value) * stiffness - this.velocity * damping;
      this.velocity += acceleration * step;
      this.value += this.velocity * step;
    }
    return this.value;
  }
}

export type ExpressionFace = ((
  pose: Expression,
  x: number,
  y: number,
  angle: number,
  seconds?: number,
) => void) & {
  readonly head: Part;
  readonly pouch: Part;
};

export function createExpression(shop: Workshop, head: Part, coast: boolean): ExpressionFace {
  const eyes = shop.part(),
    bill = shop.part(),
    pouch = shop.part();
  const length = coast ? 119 : 143;
  mandible(bill, length, false);
  mandible(pouch, length - 4, true);
  for (const side of [-1, 1]) {
    const z = side * (coast ? 45 : 57);
    eyes.ball('#173040', 0, 0, z, 13, 15, 3.6);
    eyes.ball('#fff6da', 0, 0, z + 2 * side, 11.6, 13.7, 3.7);
    eyes.ball('#183049', 4, 0, z + 5 * side, 7.6, 10, 3.1);
    eyes.ball('#ffffff', 6, -4, z + 8 * side, 2.9, 2.9, 1.3);
    eyes.ball('#67c7d1', 3, 5, z + 8 * side, 1.4, 1.4, 0.8);
    const depth = side * (coast ? 30 : 34);
    head.ball('#fff5dd', 0, 20, depth, 18, 11, 6);
    for (let j = 0; j < 3; j++) {
      head.rod(
        j === 1 ? '#ffe4b9' : '#fff5dd',
        2,
        17 + j * 4,
        depth,
        -21 + j * 4,
        20 + j * 6,
        depth - side * 5,
        5,
        0.5,
      );
    }
  }
  const headSpring = new SpringValue();
  const pouchSpring = new SpringValue();
  let lastSeconds = Number.NaN;
  const basePitch = coast ? 0.126 : 0.105;
  const face = (
    pose: Expression,
    x: number,
    y: number,
    angle: number,
    seconds: number = 0,
  ): void => {
    const rawNod = angle + pose.tilt;
    const rawPouch = rawNod + basePitch + pose.jaw;
    if (!Number.isFinite(lastSeconds) || seconds < lastSeconds || seconds - lastSeconds > 0.25) {
      headSpring.reset(rawNod);
      pouchSpring.reset(rawPouch);
    } else {
      const dt = seconds - lastSeconds;
      headSpring.update(rawNod, dt, 135, 12.5);
      pouchSpring.update(rawPouch, dt, 62, 6.5);
    }
    lastSeconds = seconds;
    const nod = headSpring.value;
    const pouchAngle = pouchSpring.value;
    const c = Math.cos(nod),
      s = Math.sin(nod);
    head.pose(x, y, 0, nod);
    const ex = (coast ? 13 : 15) + pose.dx,
      ey = (coast ? -6 : -8) + pose.dy;
    eyes.pose(
      x + ex * c - ey * s,
      y + ex * s + ey * c,
      0,
      nod,
      coast ? 0.89 : 1,
      pose.open * (coast ? 0.78 : 1),
      1,
    );
    const bx = x + 17 * c - 13 * s,
      by = y + 17 * s + 13 * c;
    const pitch = nod + basePitch;
    bill.pose(bx, by, 0, pitch);
    pouch.pose(bx, by, 0, pouchAngle, 1, 1 + pose.inhale * 0.045, 1);
  };
  return Object.assign(face, { head, pouch });
}
