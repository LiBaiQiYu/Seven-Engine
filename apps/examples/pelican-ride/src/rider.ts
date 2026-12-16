import { inkBike, inkHat, inkScarf } from './ink-costume';
import { type Era, type LegPose, type RideMotion, rideSpec } from './motion';
import { riderArt } from './rider-art';
import { ease, rockTime } from './rock-route';
import type { SpriteSheet } from './sprites';

// Blink timing follows elapsed animation time. Stopping on a landmark must
// never leave the rider frozen with a half-closed eye.
function blink(seconds: number) {
  const t = seconds % 9.375;
  const dt = t < 3 ? t - 1.4 : t < 6 ? t - 3.9 : t - 7.64;
  return ease(dt, -0.075, 0) * (1 - ease(dt, 0.047, 0.17));
}

export function createRider({ add }: SpriteSheet, era: Era) {
  const art = riderArt(era === 'brass' ? 'brass' : 'rock'),
    spec = rideSpec(era);
  const high = era === 'brass';

  function makeLeg(near: boolean) {
    const crank = add(art.crank);
    const thigh = add(near ? art.nearThigh : art.farThigh);
    const shin = add(near ? art.nearShin : art.farShin);
    const foot = add(near ? art.nearFoot : art.farFoot);
    return (p: LegPose) => {
      crank.span(spec.crankX, spec.crankY, p.pedalX, p.pedalY);
      thigh.span(p.hipX, p.hipY, p.kneeX, p.kneeY);
      shin.span(p.kneeX, p.kneeY, p.ankleX, p.ankleY);
      foot.put(p.pedalX, p.pedalY, p.footAngle);
    };
  }

  // The far shoe passes behind the front wheel, visible through the spokes.
  const far = makeLeg(false);
  const rear = add(art.rear),
    front = add(art.front),
    frame = add(art.frame);
  const bike = high ? null : inkBike(add, spec, front, rear, frame);
  const near = makeLeg(true);
  const body = add(art.body),
    arm = add(art.arm);
  const tail = art.expression ? add(art.expression.tail) : null;
  const tie = add(art.streamer);
  const scarf = high ? null : inkScarf(add, tie, tail);
  const head = add(art.head);
  const eye = art.expression ? add(art.expression.aperture) : null;
  const pupil = art.expression ? add(art.expression.pupil) : null;
  const hat = high ? null : inkHat(add);
  const pivotX = high ? 360 : 321,
    pivotY = high ? 85 : 161;
  const tieX = high ? 361 : 269,
    tieY = high ? 125 : 146;
  const gripX = high ? 375 : 389,
    gripY = high ? 205 : 325;

  return (ride: RideMotion, ink = 0, chapter = 0) => {
    far(ride.far);
    near(ride.near);
    front.put(spec.frontX, spec.frontY, ride.frontAngle);
    rear.put(spec.rearX, spec.rearY, ride.rearAngle);
    frame.put(0, 0);
    bike?.(ride, ink);
    const beat = 2 * ride.phase;
    const breath = Math.sin(ride.seconds * 2.6);
    const t = high ? 0 : rockTime(ride);
    // The eyes find the herd before the bill rises. The head settles on the
    // horizon after passing the lip of the cave, including long holds at 12 s.
    const deer = ease(t, 4.52, 5.16) * (1 - ease(t, 6.13, 7.02));
    const daylight = ease(t, 9.18, 10.38) * (1 - ease(t, 11.08, 12));
    const lights = ink * ease(chapter, 8, 9.1) * (1 - ease(chapter, 10.4, 11.65));
    const lift = 0.155 * deer + 0.215 * daylight - 0.105 * lights;
    const speed = ride.rpm / 48;
    const load = high ? 0 : Math.min(1.3, speed) * Math.cos(beat - 2.65);
    const lean = high
      ? (ride.rpm - 48) * 0.0008 + 0.014 * Math.sin(beat - 0.5) + 0.006 * breath
      : 0.041 * (speed - 1) + 0.019 * load + 0.007 * breath - 0.18 * lift;
    const c = Math.cos(lean),
      s = Math.sin(lean);
    const x = ride.near.hipX,
      y = ride.near.hipY;
    body.put(x, y, lean, 1, 1, spec.hipX, spec.hipY);
    // Compress the shoulder on each downstroke while the wingtip stays
    // planted on the bar. The frame, wheel centres and seat remain rigid.
    if (high) arm.put(gripX, gripY, 0.015 * Math.sin(beat - 0.9), 1, 1, gripX, gripY);
    else
      arm.put(
        gripX,
        gripY,
        -0.012 * load,
        1 - lean,
        1 - 0.04 * load - 0.026 * (speed - 1),
        gripX,
        gripY,
      );
    const hx = x + (pivotX - spec.hipX) * c - (pivotY - spec.hipY) * s;
    const hy = y + (pivotY - spec.hipY) * c + (pivotX - spec.hipX) * s + 1.8 * breath;
    const nod = high
      ? 0.024 * Math.sin(beat - 1.3) + 0.038 * Math.sin(ride.seconds * 1.25)
      : 0.028 * Math.cos(beat - 3.46) * Math.min(1.2, speed) +
        0.02 * breath +
        0.071 * (1 - ease(t, 0.3, 1.95)) -
        lift;
    head.put(hx, hy, nod, 1, 1, pivotX, pivotY);
    if (eye && pupil) {
      const gaze =
        ease(t, 4.28, 4.54) * (1 - ease(t, 5.95, 6.45)) +
        ease(t, 8.91, 9.23) * (1 - ease(t, 10.93, 11.46));
      const closed = blink(ride.seconds);
      const open = Math.max(0.01, 1 - closed);
      const angle = nod - (5 * Math.PI) / 180;
      hat?.(ink, hx, hy, angle);
      const ex = Math.cos(angle),
        ey = Math.sin(angle);
      const yOffset = -9 + 3 * closed;
      const eyeX = hx + 14 * ex - yOffset * ey,
        eyeY = hy + 14 * ey + yOffset * ex;
      const dx = 4.7 - 1.6 * gaze;
      const glance = ink * ease(chapter, 7.65, 8.14) * (1 - ease(chapter, 10.2, 11.22));
      const dy = (1.7 - 6.4 * gaze + 1.3 * (1 - ease(t, 0.4, 1.74)) + 3.3 * glance) * open;
      eye.put(eyeX, eyeY, angle, 1, open);
      pupil.put(eyeX + dx * ex - dy * ey, eyeY + dx * ey + dy * ex, angle, 1, open);
      eye.material.baseColor.a = pupil.material.baseColor.a = open < 0.055 ? 0 : 1;
    }
    const gust =
      ease(t, 4.35, 4.76) * (1 - ease(t, 4.76, 5.82)) +
      ease(t, 9, 9.52) * (1 - ease(t, 9.52, 10.8));
    const flutter = ride.seconds * 3.4 + ride.phase * 0.9;
    const wind = high
      ? 0.058 * Math.sin(ride.seconds * 7.6) + 0.024 * Math.sin(beat - 2) + (ride.rpm - 48) * 0.002
      : (0.035 + 0.029 * speed) * Math.sin(flutter) +
        0.024 * Math.sin(beat - 2) +
        0.17 * gust +
        0.14 * (speed - 1);
    const tx = hx + (tieX - pivotX) * Math.cos(nod) - (tieY - pivotY) * Math.sin(nod);
    const ty = hy + (tieX - pivotX) * Math.sin(nod) + (tieY - pivotY) * Math.cos(nod);
    tie.put(tx, ty, wind, 1, 1, tieX, tieY);
    scarf?.(ink, hx, hy, nod, wind, flutter);
    tail?.put(
      tx,
      ty,
      wind * 0.58 + 0.079 * Math.sin(flutter - 1.08) - 0.08 * (1 - speed),
      1,
      1,
      tieX,
      tieY,
    );
  };
}
