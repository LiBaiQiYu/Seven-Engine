import { createCavern, createLedge } from './cavern';
import { createDust } from './dust';
import type { RockRoute } from './rock-route';
import town from './art/town.svg?raw';
import hall from './art/hall.svg?raw';
import gear from './art/gear.svg?raw';
import rail from './art/rail.svg?raw';
import { rideSpec, type Era, type RideMotion } from './motion';
import type { SpriteSheet } from './sprites';

function layer(svg: string, width: number, height: number) {
  return { svg, x: 0, y: 0, width, height };
}
function paint(width: number, height: number, content: string) {
  return layer(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      width +
      ' ' +
      height +
      '">' +
      content +
      '</svg>',
    width,
    height,
  );
}

// Both strips have a level tread 36 art units below their top edge.
function road(high: boolean) {
  let detail = '';
  if (high) {
    for (let i = 0; i < 8; i++) {
      detail +=
        '<path transform="translate(' +
        i * 120 +
        ' 0)" d="M72 0L44 23M97 23L69 46M51 46L12 80" stroke="#78422b" opacity=".72"/>';
    }
  } else {
    for (let i = 0; i < 102; i++) {
      detail +=
        '<path d="M' +
        (7 + ((i * 317) % 940)) +
        ' ' +
        (3 + ((i * i * 47 + i) % 59)) +
        'l' +
        (2 + (i % 11)) +
        ' -1" stroke="' +
        (i % 3 ? '#af5634' : '#fff5b8') +
        '" stroke-width="' +
        (1 + (i % 3)) +
        '" opacity=".7"/>';
    }
  }
  return paint(
    960,
    400,
    `<defs>
    <linearGradient id="sand" x2="0" y2="1"><stop stop-color="#e99e51"/><stop offset=".36" stop-color="#ffe4a0"/><stop offset=".52" stop-color="#f9cb76"/><stop offset=".95" stop-color="#b56237"/></linearGradient>
    <linearGradient id="clay" x2="0" y2=".8"><stop stop-color="#883d2b"/><stop offset="1" stop-color="#27151e"/></linearGradient>
    <pattern id="bridge" width="480" height="320" patternUnits="userSpaceOnUse"><path fill="#612f29" d="M0 80H480V320H0Z"/>
    <path stroke="#d88e50" stroke-width="5" fill="#281c27" d="M37 350V256A203 121 0 0 1 443 256V350"/>
    <path stroke="#bf7640" stroke-width="16" stroke-dasharray="18 4" d="M18 256A222 143 0 0 1 462 256" fill="none"/>
    <path stroke="#ffdd8d" stroke-width="4" stroke-dasharray="4 16" d="M0 89H480"/></pattern>
  </defs>
  <rect width="960" height="400" fill="#291822"/>
  <rect width="960" height="82" fill="url(#sand)"/>
  ${
    high
      ? `<path d="M0 23H960M0 46H960M0 79H960" stroke="#864927" fill="none"/>
   <path d="M0 80H960V319H0Z" fill="url(#bridge)"/>
   <path d="M0 83H960M0 97H960" stroke="#e8a253" stroke-width="4"/>`
      : `<path d="M0 12L125 15 204 8 268 12 400 16 597 9 739 16 916 12H960" stroke="#fff2b4" fill="none" stroke-width="4"/>
   <path d="M0 67L114 71 149 63 182 65 291 58 413 67 547 60 702 71 873 65 960 67V400H0Z" fill="url(#clay)"/>
   <path d="M0 119L115 113 211 122 304 97 390 107 521 98 616 85 738 122 808 89 960 119V400H0Z" fill="#321821"/>
   <path d="M39 84L102 87 138 73M176 99L275 88 335 78M417 70L466 73 541 69M648 84L678 93 828 80M856 113L899 87" stroke="#c85631" fill="none" stroke-width="3"/>`
  }
    ${detail}`,
  );
}

export function createHall({ add }: SpriteSheet, solid = false) {
  const canal = solid
    ? add(
        paint(
          640,
          330,
          `
    <defs><linearGradient id="river" x2="0" y2="1"><stop stop-color="#f5c982"/><stop offset=".35" stop-color="#a05f3d"/><stop offset=".86" stop-color="#422737"/><stop offset="1" stop-color="#211a2a"/></linearGradient></defs>
    <rect width="640" height="330" fill="url(#river)"/>
    <path fill="#6b392d" opacity=".6" d="M0 55H640V208H611V198A134 85 0 0 0 343 198V208H296V198A134 85 0 0 0 28 198V208H0Z"/>
    <path fill="none" stroke="#ffbe68" stroke-width="4" opacity=".55" d="M23 200A139 90 0 0 1 301 200M338 200A139 90 0 0 1 616 200M0 92H640"/>
    <path stroke="#f6b567" stroke-width="3" opacity=".42" d="M30 208h97m-12 7h52m28 34h125m37-35h84m8 0h25m34 11h83m-110 42h105M60 279h86"/>
    <path stroke="#432330" stroke-width="9" opacity=".65" d="M0 200H78m187 0h103m200 0h72"/>
    `,
        ),
        true,
      )
    : null;
  const far = add(layer(town, 1600, 695));
  const middle = add(layer(hall, 1600, 695));
  const wheel = layer(gear, 482, 482);
  const cog = add(wheel),
    small = add(wheel);
  if (solid) cog.material.baseColor.a = small.material.baseColor.a = 0;
  const haze = solid
    ? paint(
        260,
        144,
        '<defs><radialGradient id="s"><stop stop-color="#fff3cf"/><stop offset="1" stop-color="#ffe3b0" stop-opacity="0"/></radialGradient></defs><ellipse cx="130" cy="72" rx="130" ry="72" fill="url(#s)"/>',
      )
    : null;
  const exhaust = haze ? Array.from({ length: 8 }, () => add(haze)) : [];
  const fence = solid ? null : add(layer(rail, 1540, 99), true);
  return (ride: RideMotion, left: number, top: number, width: number, height: number) => {
    const d = ride.distance;
    const w = Math.max(width * 1.12, Math.min(1430, height * 1.78)),
      h = (solid ? 670 : 564) - top;
    const x = left - (w - width) * (width < 850 ? 0.35 : 0.5);
    // Keep unique landmarks in this short tracking shot as the tread loops.
    const drift = d / (d + 4500);
    const midX = x - 0.032 * width * drift;
    const scale = w / 1600;
    canal?.strip(left - 20, 570, width + 40, Math.max(240, top + height - 552), 970, d * 0.08);
    far.put(x - 0.009 * width * drift, top - 10, 0, scale, (h + 10) / 695);
    middle.put(midX, top, 0, scale, h / 695);
    const size = Math.min(scale, h / 695);
    cog.put(midX + 1096 * scale, top + h * 0.765, d / 1200, 0.67 * size, 0.67 * size, 241, 241);
    small.put(
      midX + 1261 * scale,
      top + h * 0.512,
      ((-d / 1200) * 0.67) / 0.415,
      0.415 * size,
      0.415 * size,
      241,
      241,
    );
    for (let i = 0; i < exhaust.length; i++) {
      const cloud = exhaust[i];
      if (!cloud) continue;
      const age = (ride.seconds * 0.34 + i * 0.618) % 1;
      cloud.material.baseColor.a = 0.37 * Math.sin(age * Math.PI);
      const k = size * (0.36 + 1.2 * age);
      cloud.put(
        midX + (1330 - 430 * age) * scale,
        top + h * (0.78 - 0.22 * age) + 21 * Math.sin(9 * age + i),
        -0.1,
        k,
        k,
        130,
        72,
      );
    }
    fence?.strip(left, 439, width, 89, 1386, d * 0.72);
  };
}
export function createLandscape(sheet: SpriteSheet, era: Era, route: RockRoute) {
  const { add } = sheet,
    high = era === 'brass',
    spec = rideSpec(era);
  const backdrop = high ? createHall(sheet) : createCavern(sheet, route);
  const track = add(road(high), true);
  const shadow = add(
    paint(
      520,
      40,
      `<defs><radialGradient id="s"><stop stop-color="#371721" stop-opacity=".65"/><stop offset="1" stop-color="#311320" stop-opacity="0"/></radialGradient></defs>
    <ellipse cx="260" cy="20" rx="260" ry="20" fill="url(#s)"/>
    <ellipse cx="${spec.frontX - 45}" cy="20" rx="62" ry="7" fill="url(#s)"/>
    <ellipse cx="${spec.rearX - 45}" cy="20" rx="62" ry="7" fill="url(#s)"/>`,
    ),
  );
  const dust = high ? null : createDust(sheet);
  const ledge = high ? null : createLedge(sheet);
  shadow.put(45, 540);
  return (ride: RideMotion, left: number, top: number, width: number, height: number) => {
    backdrop(ride, left, top, width, height);
    const d = ride.distance;
    dust?.(ride);
    ledge?.(ride, left, width);
    track.strip(left, 524, width, Math.max(400, top + height - 524), 960, d);
  };
}
