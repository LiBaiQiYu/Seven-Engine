import canyon from './art/canyon.svg?raw';
import cave from './art/cave.svg?raw';
import sun from './art/sun.svg?raw';
import herd from './art/deer.svg?raw';
import flock from './art/flock.svg?raw';
import type { SpriteSheet } from './sprites';
import type { RockRoute } from './rock-route';
import type { RideMotion } from './motion';

const daylight = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-180 -180 360 360">
<defs><radialGradient id="a"><stop offset=".44" stop-color="#fffdd7" stop-opacity=".8"/><stop offset="1" stop-color="#fff2b2" stop-opacity="0"/></radialGradient></defs>
<circle r="180" fill="url(#a)"/><circle r="93" fill="#ffffe8"/>
<path d="M-108 -7A109 109 0 1 1 71 84M-115 12A120 120 0 0 1 25 -117M112 40l4-9" fill="none" stroke="#fff7bd" stroke-width="2.1"/>
</svg>`;

// A near ledge and dry grass below the tread. Never masks a contact point.
const scrub = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 200">
<path fill="#38151c" d="M0 110l77-13 35 11 49-7 47 21 64-6 95 40 34-12 141 5 62-23 118-8 61-20 45 11 78 7 76-28 52 5 42-23 80 30 87 22 37-12V200H0Z"/>
<path fill="#210f19" d="M0 155l51-21 49 5 59-19 65 11 126 37 64-2 93 26 74-17 112-19 90 6 128-40 39 11 99-35 89-3 117 55 25 5v45H0Z"/>
<path fill="#250f17" d="M160 145Q142 90 81 73Q131 80 146 97L112 31Q150 68 163 121Q162 71 196 50L174 110Q205 90 248 96Q196 105 174 145Z
M1002 114Q972 75 938 63Q978 68 1002 92L971 26Q1008 61 1014 104Q1034 38 1089 8Q1030 70 1030 92L1086 55Q1065 81 1030 111Z"/>
<path d="M182 91l16-20M176 97l28-22M965 40l24 38M1032 71l25-32" stroke="#92382a" stroke-width="3"/></svg>`;

function art(svg: string, width: number, height: number) {
  return { svg, x: 0, y: 0, width, height };
}

export function createCavern({ add }: SpriteSheet, route: RockRoute) {
  const valley = add(art(canyon, 1600, 695));
  const light = add(art(daylight, 360, 360));
  const birds = add(art(flock, 198, 151));
  const cliff = add(art(cave, 1600, 695));
  const stamp = art(herd, 224, 166);
  const stag = add(stamp),
    doe = add(stamp),
    fawn = add(stamp);
  const axle = add(
    art(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 210">
 <g fill="none" stroke="#873f26" stroke-linecap="round">
 <path d="M8 145L329 61M94 4L127 201M258 36l22 95M32 62l131 -35M57 185l136 -36" stroke-dasharray="10 5 2 4"/>
 <g transform="rotate(-14 109 116)" stroke-width="3">
 <ellipse cx="109" cy="116" rx="52" ry="72"/><ellipse cx="109" cy="116" rx="44" ry="64"/>
 <path d="M109 53l3 51M109 129l-1 50M65 116l33 -2M119 116l34 -2M78 72l24 33M116 127l24 34M78 162l22 -36M116 106l24 -36"/>
 <ellipse cx="109" cy="116" rx="10" ry="14"/>
 <path stroke-width="1.5" d="M63 159C38 88 73 41 111 42M160 93Q176 162 119 190M54 123l6 -10M55 132l7 -12M57 143l7 -13M60 150l7 -12"/>
 <path d="M185 106l54 -2q10 12 0 21l-54 2q-9 -12 0 -21M185 106q12 8 0 21"/>
 <ellipse cx="273" cy="116" rx="15" ry="26"/><ellipse cx="273" cy="116" rx="6" ry="12"/>
 </g><path d="M174 41l14 -21 17 18 14 -21 14 17M249 20l-4 11m12 -10 -4 11m13 -12 -4 9" stroke-width="3"/>
 </g></svg>`,
      340,
      210,
    ),
  );
  const glyph = add(art(sun, 154, 154));
  doe.material.baseColor.set(0.45, 0.34, 0.44);
  return (ride: RideMotion, left: number, top: number, width: number, height: number) => {
    const h = 564 - top;
    const narrow = width < 920;
    // At the mouth of the cave the horizon remains anchored to the road.
    const skyWidth = Math.max(width * 1.09, Math.min(1490, height * 1.73));
    const sx = skyWidth / 1600,
      sy = h / 695;
    const skyLeft = left - (skyWidth - width) * 0.8 - width * 0.014 * route.exit;
    const size = Math.min(sx, sy);
    valley.put(skyLeft, top, 0, sx, sy);
    light.put(skyLeft + 1280 * sx, top + h * (narrow ? 0.27 : 0.39), 0, size, size, 180, 180);
    const flight = ride.seconds * 0.19;
    birds.put(
      skyLeft + sx * (1370 - 145 * route.exit + 58 * Math.sin(flight)),
      top + h * (narrow ? 0.28 : 0.4) + 9 * Math.sin(ride.seconds * 1.6),
      0.085 * Math.cos(flight),
      0.88 * size,
      0.88 * size,
      99,
      75,
    );
    const scale = Math.min(width / 1420, h / 670);
    axle.put(left + width * 0.69, top + h * 0.35, -0.05, scale, scale);
    axle.material.baseColor.a = narrow ? 0 : route.closeUp * 0.68;
    const wallX = left - route.wall * width;
    const wallScale = (1.57 * width) / 1600;
    cliff.put(wallX, top, 0, wallScale, sy);
    // Project the paintings from wall anchors but keep the marks isotropic.
    const paintScale = Math.min(wallScale, sy);
    const lift = narrow ? 0.14 : 0;
    stag.put(
      wallX + 677 * wallScale,
      top + h * (0.615 - lift),
      -0.06,
      paintScale,
      paintScale,
      112,
      103,
    );
    doe.put(
      wallX + 756 * wallScale,
      top + h * (0.49 - lift),
      0.04,
      paintScale * 0.75,
      paintScale * 0.75,
      112,
      103,
    );
    fawn.put(
      wallX + 808 * wallScale,
      top + h * (0.37 - lift),
      -0.1,
      paintScale * 0.48,
      paintScale * 0.48,
      112,
      103,
    );
    stag.material.baseColor.a = route.stag;
    doe.material.baseColor.a = route.doe;
    fawn.material.baseColor.a = route.fawn;
    glyph.put(
      wallX + 805 * wallScale,
      top + h * (0.598 - lift),
      0,
      paintScale * 0.76,
      paintScale * 0.76,
      77,
      77,
    );
    glyph.material.baseColor.a = route.sun;
  };
}

export function createLedge({ add }: SpriteSheet) {
  const brush = add(art(scrub, 1280, 200), true);
  return (ride: RideMotion, left: number, width: number) => {
    brush.strip(left, 585, width, 200, 1280, ride.distance * 1.12);
  };
}
