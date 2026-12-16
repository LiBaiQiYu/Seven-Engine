import { rideSpec, type RideMotion } from './motion';

// The authored 12 seconds are distance marks at cruise, not a wall-clock timeout.
const rock = rideSpec('rock');
const cruiseSpeed = (48 / 60) * 2 * Math.PI * rock.gearing * rock.rearRadius;
export function rockTime(ride: RideMotion): number {
  return Math.min(12, ride.distance / cruiseSpeed);
}

export function ease(time: number, start: number, end: number) {
  const t = Math.min(1, Math.max(0, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export class RockRoute {
  time = 0;
  closeUp = 1;
  exit = 0;
  wall = 0;
  stag = 0;
  doe = 0;
  fawn = 0;
  sun = 0;

  sample(ride: RideMotion) {
    const t = (this.time = rockTime(ride));
    this.closeUp = 1 - ease(t, 0.25, 3);
    this.exit = ease(t, 8.8, 12);
    this.wall = 0.13 * ease(t, 0, 9.5) + 0.56 * this.exit;
    this.stag = ease(t, 3, 3.85);
    this.doe = ease(t, 3.72, 4.62);
    this.fawn = ease(t, 4.5, 5.36);
    this.sun = ease(t, 6.18, 7.34);
  }
}
