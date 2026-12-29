import type { Flyby } from './flyby';
import type { RenderEnvironment } from '@ure/renderer-core/pipeline';
import { type SingularitySkyConfig, setSkySingularity } from '@ure/renderer-core/experimental';
import type { OrbitGravity } from './orbit-gravity';
import sun from './art/sun.svg?raw';
import { ease } from './rock-route';
import type { SpriteSheet } from './sprites';
import type { RideMotion } from './motion';

function layer(svg: string, width: number, height: number) {
  return { svg, width, height, x: 0, y: 0 };
}
function paint(w: number, h: number, body: string) {
  return layer(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`,
    w,
    h,
  );
}
// A grazing view of a blue planet. The dark limb remains below the rider.
function planet() {
  return paint(
    1600,
    480,
    `<defs>
 <radialGradient id="limb" cx="50%" cy="50%" r="50%">
 <stop offset=".87" stop-color="#080e28"/><stop offset=".953" stop-color="#122656"/>
 <stop offset=".986" stop-color="#377dbb"/><stop offset=".994" stop-color="#89e7fc"/>
 <stop offset=".996" stop-color="#f2fffd"/><stop offset=".997" stop-color="#64b8fa" stop-opacity=".74"/>
 <stop offset="1" stop-color="#4785c6" stop-opacity="0"/></radialGradient>
 <radialGradient id="blue"><stop stop-color="#4599fb" stop-opacity=".42"/><stop offset="1" stop-color="#2376e3" stop-opacity="0"/></radialGradient>
 </defs><ellipse cx="610" cy="117" rx="878" ry="98" fill="url(#blue)"/>
 <circle cx="610" cy="1940" r="1860" fill="url(#limb)"/>`,
  );
}
export function createOrbitSky(
  { add }: SpriteSheet,
  env: RenderEnvironment,
  gravity: OrbitGravity,
) {
  const lens: SingularitySkyConfig = {
    aspect: 1,
    centerX: 0.5,
    centerY: 0.5,
    radius: 0.15,
    angle: 0.25,
    seconds: 0,
    drift: 0,
    strength: 1,
    volume: gravity.disk.volume,
    spin: gravity.disk.spin,
    intensity: gravity.disk.intensity,
  };
  const horizon = add(planet());
  return (
    ride: RideMotion,
    time: number,
    left: number,
    top: number,
    w: number,
    h: number,
    flight: Flyby,
    header: number,
  ) => {
    const tunnel = ease(time, 69.6, 74);
    const travel = ease(time, 58, 70);
    const span = Math.max(w * 1.56, h * 2.15);
    horizon.put(
      left + w * 0.32,
      top + h * (0.57 + 0.67 * ease(time, 58, 64)),
      0.115,
      span / 1600,
      span / 1600,
      610,
      90,
    );
    horizon.material.baseColor.a = 1 - ease(time, 59, 63);
    const narrow = 1 - ease(w, 760, 1200);
    const centerX = left + w * (0.8 - 0.45 * ease(time, 60, 71) + 0.08 * tunnel);
    const base = Math.min(w / 1300, h / 830) * (0.7 + 0.3 * ease(time, 57, 63));
    const clearance = Math.min(0.43, header + (224 * base) / h);
    const aim = Math.max(0.32 - 0.035 * narrow, clearance);
    const centerY = top + h * (aim + (0.48 - aim) * tunnel);
    const size = base * (1 + 0.56 * ease(time, 60, 67) + 1.8 * tunnel);
    setSkySingularity(env.sky, lens);
    lens.aspect = w / h;
    lens.centerX = (centerX - left) / w;
    lens.centerY = (centerY - top) / h;
    lens.radius = (111 * size) / h;
    lens.angle = 0.24 - 0.04 * Math.sin(ride.seconds * 0.63);
    lens.drift = travel * 0.28 + tunnel * 0.08;
    flight.path(time, ride.seconds, left, top, w, h);
    gravity.sample(ride.seconds, time, flight.x - centerX, flight.y - centerY, lens.radius * h);
    lens.seconds = gravity.disk.time;
    lens.intensity = gravity.disk.intensity;
    return lens;
  };
}

export function createPassage({ add }: SpriteSheet) {
  const burst = add(
    paint(
      620,
      640,
      '<defs><linearGradient id="c"><stop stop-color="#00d6fc" stop-opacity="0"/><stop offset=".14" stop-color="#62fcff"/><stop offset=".19" stop-color="#103561"/><stop offset=".48" stop-color="#061329"/><stop offset=".82" stop-color="#154276"/><stop offset=".88" stop-color="#67ffff"/><stop offset="1" stop-color="#11caff" stop-opacity="0"/></linearGradient></defs><rect width="620" height="640" fill="url(#c)"/><path d="M105 0V640M519 0V640" stroke="#fff" stroke-width="4"/><g fill="none" stroke="#4ee5fe" transform="translate(310 320)"><circle r="124" opacity=".4"/><circle r="117" stroke-width="4" stroke-dasharray="1 11"/><circle r="83" stroke-width="2" stroke-dasharray="10 6"/><circle r="75" stroke="#fff"/><path d="M-212 0H-38L-9 -30L-23 -3L213 -3M-39 14H4L28 -44L11 13H61" stroke-width="3"/></g>',
    ),
  );
  const field = add(
    paint(
      680,
      380,
      '<defs><radialGradient id="r"><stop stop-color="#ffbf60"/><stop offset=".39" stop-color="#b24c21"/><stop offset="1" stop-color="#301022"/></radialGradient></defs><rect width="680" height="380" fill="url(#r)"/>',
    ),
  );
  const stamp = add(layer(sun, 154, 154));
  return (time: number, left: number, top: number, w: number, h: number) => {
    const center = left + w * 0.5;
    const screen = Math.max(w, h * 0.78) * 1.78;
    burst.material.baseColor.a = time > 56 && time < 58 ? 1 : 0;
    burst.put(
      center + (w + screen + h * 0.2) * (0.5 - ease(time, 56, 58)),
      top + h / 2,
      0.16,
      screen / 620,
      screen / 620,
      310,
      320,
    );
    const close = ease(time, 73.8, 75);
    const open = ease(time, 75, 76);
    field.material.baseColor.a = close * (1 - open);
    field.put(left - 1, top - 1, 0, (w + 2) / 680, (h + 2) / 380);
    const scale = (Math.min(w, h) / 154) * (1.28 - 0.72 * close - 0.41 * open);
    stamp.put(center, top + h * 0.5, 0.5 * (1 - close), scale, scale, 77, 77);
    stamp.material.baseColor.a = close * (1 - open);
  };
}
