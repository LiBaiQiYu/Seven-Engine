import type { RideMotion } from './motion';
import { ease } from './rock-route';
import type { Workshop } from './workshop';

export function createOrbitWorks(shop: Workshop) {
  const rail = shop.part();
  const stations = new Float32Array(48 * 16);
  const lengths = new Float32Array(48);
  const stripe = (a: number, b: number, color: string) => {
    rail.grid(47, 1, (u, v) => rail.vertex(color, u * 47, a + (b - a) * v, 0, 0, 0, 1));
  };
  stripe(-1, -0.93, '#b8ffff');
  stripe(-0.93, -0.76, '#11d8ff');
  stripe(-0.76, -0.65, '#087ecb');
  stripe(-0.65, -0.56, '#197fab');
  stripe(-0.56, -0.52, '#7feaff');
  stripe(-0.52, 0.46, '#095084');
  stripe(0.46, 0.53, '#247bbe');
  stripe(0.53, 0.67, '#0c4176');
  stripe(0.67, 0.84, '#03a6e8');
  stripe(0.84, 0.92, '#dcffff');
  stripe(0.92, 1, '#3adfff');
  stripe(1, 1.26, '#153563');
  stripe(1.26, 1.32, '#2986ca');
  rail.bindStations(stations);
  const lights = Array.from({ length: 18 }, () => {
    const p = shop.part();
    p.ball('#2a9ad7', 0, 0, 0, 40, 2.4, 0.8);
    p.ball('#b8ffff', -4, 0, 0.6, 25, 1.1, 0.8);
    return p;
  });
  return (
    ride: RideMotion,
    width: number,
    time: number,
    cx = 980,
    cy = 216,
    yaw = 0,
    pitch = 0,
  ) => {
    const slope = Math.tan(yaw) * Math.sin(pitch);
    const start = 465;
    const end = cx + 55;
    const turn = Math.max(start + 230, end + Math.min(282, width * 0.195));
    const mid = 560 + (start - 305) * slope;
    const reach = Math.max(1800, width * 1.3);
    const depth = 22 - 4 * ease(time, 63, 70);
    for (let i = 0; i < 48; i++) {
      const t = Math.max(0, (i - 10) / 37),
        u = 1 - t;
      const straight = Math.min(0, ((i - 10) * reach) / 10);
      const x = start + straight + (turn - start) * 3 * u * t + (end - start) * t * t * t;
      const y =
        mid +
        straight * slope +
        3 * u * u * t * (turn - start) * slope +
        3 * u * t * t * (cy + 88 - mid) +
        t * t * t * (cy - mid);
      const dx = (turn - start) * (1 - 2 * t) + (end - start) * t * t;
      const dy =
        (1 - 3 * t) * u * (turn - start) * slope +
        t * (2 - 3 * t) * (cy + 88 - mid) +
        t * t * (cy - mid);
      const d = Math.hypot(dx, dy);
      const w = depth * (0.12 + 0.88 * u);
      const k = i * 16;
      stations[k] = dx / d;
      stations[k + 1] = -dy / d;
      stations[k + 4] = (w * dy) / d;
      stations[k + 5] = (w * dx) / d;
      stations[k + 10] = 1;
      stations[k + 12] = x;
      stations[k + 13] = -y;
      stations[k + 15] = 1;
      if (i > 0)
        lengths[i] =
          (lengths[i - 1] ?? 0) +
          Math.hypot(x - (stations[k - 4] ?? 0), y + (stations[k - 3] ?? 0));
    }
    rail.pose(0, 0, 0);
    // Arc length keeps pulses moving at a continuous speed across the tangent.
    const length = lengths[47] ?? 0;
    for (let i = 0; i < lights.length; i++) {
      const at = ((i * length) / lights.length + ride.distance) % length;
      let segment = 0;
      while (segment < 46 && (lengths[segment + 1] ?? 0) < at) segment++;
      const from = lengths[segment] ?? 0;
      const pos = segment + (at - from) / Math.max(0.001, (lengths[segment + 1] ?? 0) - from);
      const k = Math.floor(pos) * 16;
      const t = pos % 1;
      const x = (stations[k + 12] ?? 0) * (1 - t) + (stations[k + 28] ?? 0) * t;
      const y = -(stations[k + 13] ?? 0) * (1 - t) - (stations[k + 29] ?? 0) * t;
      const scale = Math.min(1, (47 - pos) / 37) ** 2;
      lights[i]?.pose(
        x,
        y,
        2,
        Math.atan2(
          (stations[k + 13] ?? 0) - (stations[k + 29] ?? 0),
          (stations[k + 28] ?? 0) - (stations[k + 12] ?? 0),
        ),
        scale,
        scale,
        1,
      );
    }
  };
}
