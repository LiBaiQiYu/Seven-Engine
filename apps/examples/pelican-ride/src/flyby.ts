import { Matrix4 } from '@ure/math';
import { ease } from './rock-route';

// The hull banks about its keel. The pilot shares the moving cockpit, with
// additional radial extension and transverse compression around the controls.
export class Flyby {
  readonly hull = new Matrix4();
  readonly pilot = new Matrix4();
  private readonly strain = new Matrix4();
  x = 0;
  y = 0;
  tide = 0;
  path(time: number, seconds: number, left: number, top: number, w: number, h: number) {
    const pass = ease(time, 62, 72);
    const dive = ease(time, 57, 61);
    this.x =
      left +
      w * (0.37 + (0.31 - 0.16 * (1 - ease(w, 690, 1180))) * pass) +
      Math.max(0, 850 - w) * (0.32 - 0.2 * pass);
    this.y =
      top +
      h *
        (0.6 -
          0.16 * dive +
          (0.09 + 0.17 * ease(w, 710, 1180)) * ease(time, 61, 67) -
          (0.06 + 0.17 * ease(w, 710, 1180)) * ease(time, 68, 74)) +
      9 * Math.sin(seconds * 1.7);
  }
  pose(
    time: number,
    seconds: number,
    cx: number,
    cy: number,
    radius: number,
    width: number,
    offsetX: number,
    offsetY: number,
  ) {
    const x = this.x + offsetX,
      y = this.y + offsetY;
    const dx = cx - x,
      dy = cy - y,
      d = Math.max(1, Math.hypot(dx, dy));
    const nx = dx / d,
      ny = -dy / d;
    const ratio = radius / d;
    this.tide = 0.32 * (1 - Math.exp(-12 * ratio ** 3));
    const pitch =
      -0.23 +
      0.49 * ease(time, 60, 64) -
      0.58 * ease(time, 66, 71) +
      0.04 * Math.sin(1.3 * seconds);
    const size =
      Math.min(0.95, width / 870) * (1 - 0.31 * ease(time, 58, 64) + 0.28 * ease(time, 68, 72));
    const c = Math.cos(pitch) * size,
      s = Math.sin(pitch) * size;
    const bank = 0.19 + 0.31 * Math.sin(0.56 * (time - 60));
    const b = Math.sin(bank),
      a = Math.cos(bank);
    this.hull.set(
      c,
      s * a,
      -s * b,
      x - c * 305 + s * a * 349,
      -s,
      c * a,
      -c * b,
      -y + s * 305 + c * a * 349,
      0,
      size * b,
      size * a,
      size * b * 349,
      0,
      0,
      0,
      1,
    );
    // Anchor at the instrument grips to keep both hands on the controls.
    const hx = x + 115 * c + 34 * s * a,
      hy = -y - 115 * s + 34 * c * a;
    const stretch = 1 + this.tide,
      squeeze = 1 / Math.sqrt(stretch);
    const along = stretch - squeeze;
    const xx = squeeze + along * nx * nx,
      xy = along * nx * ny,
      yy = squeeze + along * ny * ny;
    this.strain.set(
      xx,
      xy,
      0,
      hx - xx * hx - xy * hy,
      xy,
      yy,
      0,
      hy - xy * hx - yy * hy,
      0,
      0,
      squeeze,
      0,
      0,
      0,
      0,
      1,
    );
    this.pilot.multiplyMatrices(this.strain, this.hull);
  }
}
