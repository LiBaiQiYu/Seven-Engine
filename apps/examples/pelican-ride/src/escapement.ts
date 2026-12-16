import type { Workshop } from './workshop';

type Part = ReturnType<Workshop['part']>;
const brass = '#e2a048',
  bright = '#ffda7a',
  oxidised = '#653327',
  steel = '#402732';

function wheel(p: Part, r: number, teeth: number) {
  const step = (2 * Math.PI) / teeth;
  p.ring(oxidised, 0, 0, -6, r - 9, 12);
  p.ring(brass, 0, 0, 4, r - 9, 10);
  p.ring(bright, 0, 0, 13, r - 5, 1.8);
  p.ring(steel, 0, 0, 10, r - 16, 2);
  p.ring(brass, 0, 0, 2, r * 0.34, 5);
  p.rod(steel, 0, 0, -30, 0, 0, 20, 31);
  p.rod(brass, 0, 0, 20, 0, 0, 26, 27, 22);
  p.rod(steel, 0, 0, 26, 0, 0, 36, 16);
  p.ball(bright, 0, 0, 37, 11, 11, 5);
  for (let i = 0; i < teeth; i++) {
    const c = Math.cos(i * step),
      s = Math.sin(i * step);
    p.rod(brass, c * (r - 6), s * (r - 6), 0, c * (r + 9), s * (r + 9), 0, 8, 5);
    if (i % 4 !== 0) continue;
    const end = r - 19;
    p.rod(oxidised, c * 18, s * 18, -3, c * end, s * end, -3, 14, 9);
    p.rod(brass, c * 18, s * 18, 2, c * end, s * end, 2, 11, 6);
    p.rod(bright, c * 32, s * 32, 12, c * end, s * end, 7, 1.5);
    p.ball(steel, c * (r - 10), s * (r - 10), 14, 4, 4, 2);
  }
}

export function escapement(shop: Workshop) {
  const great = shop.part(),
    pinion = shop.part(),
    counter = shop.part();
  const crank = shop.part(),
    piston = shop.part(),
    guide = shop.part();
  guide.rod(steel, -22, -149, 0, -22, -310, 0, 6);
  guide.rod(steel, 22, -149, 0, 22, -310, 0, 6);
  guide.rod(oxidised, 0, -238, 0, 0, -390, 0, 29);
  for (let i = 0; i < 6; i++) guide.rod(brass, 0, -237 - i * 25, 0, 0, -245 - i * 25, 0, 33);
  guide.rod(brass, 0, -380, 0, 0, -398, 0, 35, 18);
  guide.rod(steel, 0, -398, 0, 0, -430, 0, 14);
  guide.rod(bright, 0, -426, 0, 0, -437, 0, 17);
  guide.rod(brass, 0, -417, 0, -58, -417, 0, 7);
  guide.rod(brass, -58, -417, 0, -58, -300, 0, 7);
  guide.rod(brass, -58, -300, 0, 0, -300, 0, 7);
  piston.rod(bright, 0, 0, 0, 0, -134, 0, 9);
  piston.rod(brass, 0, 0, 0, 0, -12, 0, 17);
  crank.rod(oxidised, 0, 0, 0, 201, 0, 0, 12);
  crank.rod(brass, 0, 0, 8, 201, 0, 8, 7);
  for (const end of [0, 201]) {
    crank.ball(steel, end, 0, 10, 18, 18, 6);
    crank.ring(bright, end, 0, 16, 14, 2);
    crank.ball(brass, end, 0, 18, 8, 8, 4);
  }
  wheel(great, 160, 40);
  wheel(pinion, 96, 24);
  wheel(counter, 80, 20);
  return (left: number, top: number, width: number, height: number, distance: number) => {
    const s = Math.min(1.55, width / 1220, height / 705);
    const x = left + width * (0.784 - (0.08 * distance) / (distance + 9000));
    const y = top + height * 0.704;
    const a = distance / 1360;
    great.pose(x, y, 0, a, s, s, s);
    const pinX = Math.cos(a) * 84,
      pinY = Math.sin(a) * 84;
    const reach = Math.sqrt(201 * 201 - pinX * pinX);
    crank.pose(x + pinX * s, y + pinY * s, 46 * s, Math.atan2(-reach, -pinX), s, s, s);
    piston.pose(x, y + (pinY - reach) * s, 46 * s, 0, s, s, s);
    guide.pose(x, y, 46 * s, 0, s, s, s);
    pinion.pose(x + 185 * s, y - 181 * s, 0, (-a * 40) / 24 + 0.11, s, s, s);
    counter.pose(x + 237 * s, y + 53 * s, 0, -2 * a + 0.13, s, s, s);
  };
}
