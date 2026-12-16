import { ease } from './rock-route';

// Authored time remains tied to crank travel. A manual chapter jump uses a local origin.
export class BrassRoute {
  yaw = 0;
  pitch = 0;
  push = 0;
  edge = 0;
  steam = 0;
  shade = 0;
  sample(time: number, left: number, width: number) {
    const turn = ease(time, 29.35, 32);
    this.yaw = (turn * 25 * Math.PI) / 180;
    this.pitch = (turn * 7 * Math.PI) / 180;
    this.push = ease(time, 28, 28.78) * (1 - ease(time, 28.78, 30.65));
    this.edge = left + width + 390 - (width + 780) * ease(time, 26, 28);
    this.steam = ease(time, 38, 39.3) * (1 - ease(time, 41, 42));
    const rear = ease(time, 44, 50);
    const lift = ease(time, 46, 51);
    this.yaw -= ((25 * ease(time, 41, 43) + 25 * rear) * Math.PI) / 180;
    this.pitch += ((4 * ease(time, 40, 43) + 8 * lift) * Math.PI) / 180;
    this.yaw +=
      ((13 * ease(time, 56, 58) - 25 * ease(time, 58, 64) + 27 * ease(time, 66, 73)) * Math.PI) /
      180;
    this.pitch -= ((13 * ease(time, 56, 59) - 4 * ease(time, 61, 65)) * Math.PI) / 180;
    this.shade = ease(time, 47, 48.4) * (1 - ease(time, 48.4, 50.3));
  }
}
