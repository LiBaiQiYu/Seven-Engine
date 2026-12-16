import { Vector3 } from '@ure/math';
import { SingularityField, KerrTorus } from '@ure/physics';
import type { Workshop } from './workshop';
import { ease } from './rock-route';

// Integrate in a camera-facing plane measured in shadow radii. The craft
// has a restoring hover controller. Free fragments receive no restoring force.
export class OrbitGravity {
  readonly disk = new KerrTorus();
  readonly field = new SingularityField({
    axis: { x: 0, y: 0, z: 1 },
    radius: 12,
    coreRadius: 0.8,
    pullStrength: 4.8,
    swirlStrength: 1.6,
    equatorialPull: 0,
    damping: 0.29,
    maxAcceleration: 6,
  });
  private readonly force = new Vector3();
  private readonly offset = new Vector3();
  private readonly velocity = new Vector3();
  private readonly craft = new Vector3();
  private readonly debris = Array.from({ length: 22 }, () => ({
    p: new Vector3(),
    v: new Vector3(),
  }));
  private previous = -1;
  private fraction = 0;
  private lastStory = -1;
  x = 0;
  y = 0;
  private spawn(i: number, initial: boolean) {
    const obj = this.debris[i];
    if (!obj) return;
    const angle = i * 2.39996;
    const radius = initial ? 1.6 + ((i * 7) % 19) * 0.24 : 5.4;
    obj.p.set(radius * Math.cos(angle), radius * Math.sin(angle), 0);
    const speed = (0.45 + 0.06 * (i % 6)) * Math.sqrt(2.6 * radius);
    obj.v.set(-speed * Math.sin(angle), speed * Math.cos(angle), 0);
  }
  leave() {
    this.previous = -1;
  }
  sample(seconds: number, story: number, dx: number, dy: number, radius: number) {
    if (
      this.previous < 0 ||
      seconds < this.previous ||
      story < this.lastStory ||
      seconds - this.previous > 30
    ) {
      this.disk.reset();
      this.velocity.set(0, 0, 0);
      this.offset.set(0, 0, 0);
      for (let i = 0; i < this.debris.length; i++) this.spawn(i, true);
      // A chapter shortcut bypasses the opaque handover. Warm the missing
      // interval at cruise so its accretion state matches the full film.
      this.previous = seconds - Math.max(0, story - 57);
      this.fraction = 0;
    }
    this.fraction += (seconds - this.previous) * 60;
    this.previous = seconds;
    this.lastStory = story;
    const dt = 1 / 60;
    while (this.fraction >= 1 - 1e-8) {
      this.fraction--;
      this.disk.step();
      const a = this.force;
      for (let i = 0; i < this.debris.length; i++) {
        const obj = this.debris[i];
        if (!obj) continue;
        const { p, v } = obj;
        a.set(0, 0, 0);
        this.field.sampleAcceleration(p, v, a);
        v.addScaledVector(a, dt);
        p.addScaledVector(v, dt);
        if (p.lengthSq() < 1 || p.lengthSq() > 49) this.spawn(i, false);
      }
      const o = this.offset,
        v = this.velocity;
      this.craft.set(dx / radius + o.x, dy / radius + o.y, 0);
      a.set(0, 0, 0);
      this.field.sampleAcceleration(this.craft, v, a);
      v.addScaledVector(a, dt)
        .addScaledVector(o, -14 * dt)
        .addScaledVector(v, -5 * dt);
      o.addScaledVector(v, dt);
    }
    const scale = Math.min(radius, 215) * ease(story, 57, 60);
    this.x = scale * this.offset.x;
    this.y = scale * this.offset.y;
  }

  createFragments(shop: Workshop) {
    const pieces = this.debris.map((_, i) => {
      const part = shop.part();
      const size = 2 + (i % 5);
      part.rod('#43557a', -size, 0, 0, size, 0, 0, size * 0.68, 0.6);
      part.rod('#ffbc78', -size, -size * 0.6, 0, size, 0, 0, 0.8, 0.32);
      return part;
    });
    return (cx: number, cy: number, radius: number) => {
      for (let i = 0; i < pieces.length; i++) {
        const obj = this.debris[i];
        if (!obj) continue;
        const { p, v } = obj;
        const d = Math.sqrt(p.lengthSq());
        const size =
          ease(d, 1, 1.55) * (1 - ease(d, 4.6, 5.4)) * Math.min(radius / 100, 1.6) + 0.001;
        pieces[i]?.pose(
          cx + p.x * radius,
          cy + p.y * radius,
          0,
          Math.atan2(v.y, v.x),
          size,
          size,
          size,
        );
      }
    };
  }
}
