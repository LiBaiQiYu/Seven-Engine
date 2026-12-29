import type { RenderEnvironment } from '@ure/renderer-core/pipeline';
import { type SeascapeConfig, setSkySeascape } from '@ure/renderer-core/experimental';
import gulls from './art/coast-gulls.svg?raw';
import { ease } from './rock-route';
import type { SpriteSheet } from './sprites';
import type { RideMotion } from './motion';

function layer(svg: string, width = 1600, height = 900) {
  return { svg, width, height, x: 0, y: 0 };
}

export function createBay({ add }: SpriteSheet, env: RenderEnvironment) {
  const birds = add(layer(gulls));
  const sea: SeascapeConfig = {
    aspect: 1,
    horizon: 0.45,
    sunX: 0.68,
    sunHeight: 0.24,
    seconds: 0,
    drift: 0,
  };
  Object.assign(env.sky.zenithColor, { r: 0.009, g: 0.167, b: 0.51 });
  Object.assign(env.sky.horizonColor, { r: 0.74, g: 0.91, b: 0.95 });
  env.sky.cloudCoverage = 0.54;
  return (ride: RideMotion, left: number, top: number, w: number, h: number, time: number) => {
    const along = ease(time, 42, 56);
    const water = top + h * (0.45 - 0.11 * ease(time, 46, 52));
    const sy = (water - top) / 385;
    const sx = Math.max(w / 1600, Math.min(1.4, sy));
    const seconds = ride.seconds;
    setSkySeascape(env.sky, sea);
    sea.aspect = w / h;
    sea.horizon = (water - top) / h;
    sea.sunX = 0.69 - 0.12 * along + 0.1 * (1 - ease(sea.aspect, 0.6, 1.1));
    sea.sunHeight = sea.horizon * 0.63;
    sea.seconds = seconds;
    sea.drift = (time - 42) * 0.08;
    birds.put(
      left + w * (0.74 - 0.43 * along),
      top + h * 0.19 + 14 * Math.sin(seconds * 0.96),
      0.06 * Math.sin(seconds),
      Math.min(sx, 1),
      Math.min(sy, 1),
      840,
      149,
    );
    return sea.horizon;
  };
}

export function createSpray({ add }: SpriteSheet) {
  const veil = add(
    layer(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><defs><linearGradient id="m" x2="0" y2="1"><stop stop-color="#bcdce4"/><stop offset=".42" stop-color="#f3f6ef"/><stop offset=".75" stop-color="#d4f4f8"/><stop offset="1" stop-color="#6fc5d9"/></linearGradient></defs><rect width="640" height="480" fill="url(#m)"/></svg>`,
      640,
      480,
    ),
  );
  const foam = layer(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 260"><defs><radialGradient id="p"><stop stop-color="white"/><stop offset="1" stop-color="#e0fafd" stop-opacity="0"/></radialGradient></defs><ellipse cx="220" cy="130" rx="220" ry="130" fill="url(#p)"/></svg>`,
    440,
    260,
  );
  const spindrift = Array.from({ length: 15 }, () => add(foam));
  return (ride: RideMotion, left: number, top: number, w: number, h: number, time: number) => {
    const k = ease(time, 41, 43);
    veil.put(left - 2, top - 2, 0, (w + 4) / 640, (h + 4) / 480);
    veil.material.baseColor.a = ease(time, 41.3, 41.99) * (1 - ease(time, 42.01, 42.74));
    for (let i = 0; i < spindrift.length; i++) {
      const s = spindrift[i];
      if (!s) continue;
      const age = (i * 0.618 + ride.seconds * 0.175) % 1;
      s.material.baseColor.a = 4 * k * (1 - k) * Math.sin(age * Math.PI);
      s.put(
        left + w * (1.1 - 1.2 * age),
        top + h * (0.8 - 0.58 * Math.sin(Math.PI * k) * (0.52 + 0.48 * Math.cos(i * 3))),
        -0.14,
        w / 665,
        h / 475,
        220,
        130,
      );
    }
  };
}
