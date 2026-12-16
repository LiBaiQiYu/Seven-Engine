import type { RideMotion, RideSpec } from './motion';
import type { Piece } from './rider-art';
import { ease } from './rock-route';
import type { Sprite, SpriteSheet } from './sprites';

// Separate the rider-II drawing at its moving joints. Wheel and scarf pieces
// use local coordinates, while the fixed bamboo tubes follow the rig artboard.
function piece(x: number, y: number, width: number, height: number, art: string): Piece {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}">
    <defs>
      <linearGradient id="gold" x2=".85" y2=".4"><stop stop-color="#985124"/><stop offset=".5" stop-color="#ffe697"/><stop offset="1" stop-color="#c07b36"/></linearGradient>
      <linearGradient id="silk" x2=".25" y2="1"><stop stop-color="#e55f39"/><stop offset="1" stop-color="#95241d"/></linearGradient>
    </defs>
    <g stroke-linejoin="round" stroke-linecap="round" stroke="#2d3027" fill="none">${art}</g></svg>`;
  return { x, y, width, height, svg };
}

function bamboo(path: string, width: number) {
  return `<path d="${path}" stroke-width="${width}"/>
    <path d="${path}" stroke="#cd9348" stroke-width="${width - 5}"/>
    <path d="${path}" stroke="#ffe4aa" stroke-width="1.7"/>`;
}

function wheelArt() {
  let spokes = '';
  for (let i = 0; i < 32; i++) {
    spokes += `<path transform="rotate(${i * 11.25})" d="M${i % 2 ? -5 : 5} 4L0 -76" stroke-width="1.3"/>`;
  }
  return piece(
    -90,
    -90,
    180,
    180,
    `
    <circle r="80" stroke-width="16"/>
    <circle r="80" stroke="#b13e28" stroke-width="9"/>
    <circle r="83" stroke="#f4ab60" stroke-width="1.6"/>
    ${spokes}
    <circle r="74" stroke="#ffd37c" stroke-width="1.5"/>
    <path d="M-8 -80H9M-48 64l5 4" stroke="#ffda92" stroke-width="5"/>`,
  );
}

function frameArt() {
  let knots = '';
  for (let i = 0; i < 4; i++) {
    knots += `<path transform="translate(0 ${i * 4})" d="M226 354L243 365M388 354L406 362M151 467L168 468" stroke="#b13e28" stroke-width="3"/>`;
  }
  return piece(
    57,
    291,
    485,
    208,
    `
    ${bamboo('M66 470Q90 366 188 378M375 404Q455 328 531 415', 10)}
    ${bamboo('M161 469L118 361H229M78 361H215', 11)}
    ${bamboo('M163 472L237 364L290 463L397 364L237 364L225 338M163 472L290 463M451 472L395 360L389 325', 14)}
    ${bamboo('M389 326L414 316L395 332L380 332', 12)}
    <path d="M199 334Q199 328 224 330L268 335Q274 340 263 343L214 347Q201 346 199 334" fill="#673723" stroke-width="3"/>
    <g fill="url(#gold)" stroke-width="3">
      <circle cx="163" cy="472" r="13"/><circle cx="451" cy="472" r="9"/><circle cx="290" cy="463" r="27"/>
    </g>
    <circle cx="290" cy="463" r="17" stroke-width="3"/>
    <path d="M164 460L286 436M163 484L293 490" stroke-width="4"/>
    <path d="M164 460L286 436M163 484L293 490" stroke="#ffe4aa" stroke-dasharray="4 5"/>
    ${knots}
    <path d="M397 331Q450 285 454 314" stroke-width="4"/>`,
  );
}

type Add = SpriteSheet['add'];

export function inkBike(add: Add, spec: RideSpec, front: Sprite, rear: Sprite, frame: Sprite) {
  const wheel = wheelArt();
  const lead = add(wheel),
    trail = add(wheel),
    bambooFrame = add(frameArt());
  const lamp = add(
    piece(
      -22,
      -4,
      44,
      54,
      `
    <path d="M0 0V8M0 43V47" stroke-width="3"/>
    <ellipse cy="25" rx="17" ry="18" fill="#cc4022" stroke-width="2"/>
    <ellipse cy="25" rx="11" ry="18" fill="#ee6426" stroke="#973320" stroke-width="1.5"/>
    <ellipse cy="25" rx="5" ry="18" fill="#ffd269" stroke="none"/>
    <path d="M-7 7H7M-7 43H7" stroke-width="4"/>`,
    ),
  );
  const tassel = add(
    piece(
      -14,
      -4,
      20,
      22,
      `
    <path d="M-2 0Q-2 7 -11 14L-1 13 3 0Z" fill="url(#silk)"/>
    <circle r="2.5" fill="#ffe4aa"/>`,
    ),
  );
  return (ride: RideMotion, ink: number) => {
    front.material.baseColor.a = 1 - (lead.material.baseColor.a = ease(ink, 0, 0.41));
    rear.material.baseColor.a = 1 - (trail.material.baseColor.a = ease(ink, 0.54, 1));
    frame.material.baseColor.a = 1 - (bambooFrame.material.baseColor.a = ease(ink, 0.19, 0.74));
    lamp.material.baseColor.a = tassel.material.baseColor.a = ease(ink, 0.29, 0.72);
    lead.put(spec.frontX, spec.frontY, ride.frontAngle);
    trail.put(spec.rearX, spec.rearY, ride.rearAngle);
    bambooFrame.put(0, 0);
    const swing =
      (0.078 * ride.rpm) / 48 +
      0.135 * Math.sin(ride.seconds * 3.85) +
      0.027 * Math.sin(ride.phase);
    lamp.put(454, 314, swing);
    tassel.put(
      454 - 47 * Math.sin(swing),
      314 + 47 * Math.cos(swing),
      swing + 0.32 * Math.sin(ride.seconds * 3.85 - 1.2),
    );
  };
}

export function inkScarf(add: Add, tie: Sprite, tail: Sprite | null) {
  const short = add(
    piece(
      -104,
      -88,
      110,
      95,
      `
    <path d="M0 0Q-29 -35 -59 -48Q-85 -53 -98 -82Q-81 -67 -47 -67Q-14 -57 5 -6Z" fill="url(#silk)" stroke-width="2.4"/>
    <path d="M-59 -59Q-31 -58 -7 -17" stroke="#ef9968" stroke-width="3"/>`,
    ),
  );
  const long = add(
    piece(
      -168,
      -47,
      180,
      65,
      `
    <path d="M2 12Q-18 -23 -79 -10Q-124 3 -163 -24Q-131 -13 -94 -32Q-55 -55 6 -2Z" fill="url(#silk)" stroke-width="2.4"/>
    <path d="M-115 -12Q-66 -37 -27 -11" stroke="#ef9968" stroke-width="3"/>`,
    ),
  );
  const collar = add(
    piece(
      -18,
      -14,
      56,
      39,
      `
    <path d="M-6 -9Q11 3 25 -9L31 6Q19 21 -11 7Z" fill="url(#silk)" stroke-width="2.6"/>
    <path d="M-2 -4Q-14 -10 -12 8L1 15L7 1Z" fill="#b13e28" stroke-width="2.4"/>
    <path d="M-8 0L0 3M8 7L24 4" stroke="#ffb568" stroke-width="2"/>`,
    ),
  );
  return (ink: number, hx: number, hy: number, nod: number, wind: number, flutter: number) => {
    const fade = ease(ink, 0.37, 0.87);
    short.material.baseColor.a = long.material.baseColor.a = collar.material.baseColor.a = fade;
    tie.material.baseColor.a = 1 - fade;
    if (tail) tail.material.baseColor.a = 1 - fade;
    const x = hx - 19 * Math.cos(nod) - 37 * Math.sin(nod);
    const y = hy - 19 * Math.sin(nod) + 37 * Math.cos(nod);
    short.put(x, y, 0.58 * wind + 0.085 * Math.sin(flutter - 1.2));
    long.put(x, y, wind, 1 + 0.025 * Math.cos(flutter), 1);
    collar.put(x, y, nod);
  };
}

export function inkHat(add: Add) {
  const hat = add(
    piece(
      -102,
      -79,
      183,
      126,
      `
    <path d="M-45 -26Q-31 31 -16 42L-3 32" stroke="#8b4b21" stroke-width="2.8"/>
    <path d="M-98 -19Q-52 -54 1 -74Q53 -49 76 -29Q13 -39 -98 -19Z" fill="url(#gold)" stroke-width="3.5"/>
    <path d="M-80 -25L1 -70L-44 -30M-17 -33L1 -70L12 -34M47 -34L1 -69L63 -32M-56 -44Q-9 -55 44 -48" stroke="#865531" stroke-width="1.8"/>
    <path d="M-64 -35Q-4 -50 60 -35" stroke="#fff1bc" stroke-width="2" stroke-dasharray="4 3"/>`,
    ),
  );
  return (ink: number, hx: number, hy: number, angle: number) => {
    const fade = ease(ink, 0.16, 0.63);
    hat.material.baseColor.a = fade;
    hat.put(hx, hy - 14 * (1 - fade), angle);
  };
}
