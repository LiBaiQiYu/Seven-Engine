import { rideSpec, type RideMotion } from './motion';
import { ease } from './rock-route';
import type { Workshop } from './workshop';

type Section = ReturnType<Workshop['part']>;

const span = 1200;
const pitch = span / 6;
const count = 9;
const steel = '#264255';
const concrete = '#e6d6b6';
const ivory = '#fff5cf';

function deck(part: Section) {
  const x = span / 2;
  part.box('#626e76', x, 569, 0, span, 18, 240);
  for (let i = 0; i < 24; i++) {
    const xp = i * 50 + 25;
    part.box('#e0d4bc', xp, 556, 115, 49.5, 11, 16);
    part.box('#768687', xp, 573, 122, 49, 13, 5);
    part.box('#4a555b', xp, 555, 115, 31, 1, 6);
    part.box('#4d5a61', xp, 561, -83, 48, 4, 12);
    if (i % 4 === 0) {
      part.box('#273d49', xp, 559.84, 0, 3, 0.45, 211);
      part.box('#eee4ce', xp, 550, 119, 9, 4, 6);
    }
  }
  part.box(steel, x, 587, 0, span, 18, 222);
  for (let i = 0; i < 16; i++) {
    const k = i * 75;
    part.box('#536371', k, 585, 113, 5, 19, 4);
    part.rod('#ced0bb', k, 584, 115, k, 584, 118, 2);
    part.box('#eee3ca', k, 522, -106, 4, 70, 8);
    part.box('#385368', k, 536, -108, 6, 4, 8);
  }
  part.rod('#899ca1', 0, 517, -111, span, 517, -111, 2.1);
  part.rod('#899ca1', 0, 540, -111, span, 540, -111, 2.1);
  part.box('#152e43', x, 596, 0, span, 5, 218);
  part.box('#c1cbca', x, 566, 120, span, 7, 3);
  part.box(ivory, x, 562, 120, span, 3, 4);
  part.box('#88a1aa', x, 581, 111, span, 3, 3);
  for (const z of [-95, 104]) part.box(ivory, x, 560, z, span, 0.7, 7);
  for (let i = 0; i < 6; i++) {
    const center = (i + 0.5) * pitch;
    part.box('#ffcc65', center, 560, 61, 124, 0.8, 9);
    part.box('#df963f', center, 569, 122, 22, 4, 2);
  }

  // Leave the camera side open so the tires and chain remain visible.
  part.box(steel, x, 557, -111, span, 9, 16);
  part.box(steel, x, 486, -111, span, 10, 12);
  part.box(ivory, x, 480, -111, span, 3, 14);
  part.box('#adc4c3', x, 490, -104, span, 2, 2);
  for (let i = 0; i < 8; i++) {
    const post = ((i + 0.5) * span) / 8;
    part.box(steel, post, 523, -111, 14, 65, 9);
    part.box(concrete, post + 4, 523, -105, 6, 65, 4);
    part.box('#496376', post, 553, -111, 24, 5, 15);
  }
}

function pier(part: Section) {
  const x = span / 2;
  part.box('#63818b', x, 606, 0, 236, 16, 177);
  part.box(concrete, x, 617, 0, 226, 16, 170);
  part.box('#a4b1ab', x, 673, 0, 88, 117, 126);
  part.box(concrete, x, 674, 63, 88, 115, 4);
  for (const side of [-1, 1]) {
    part.rod(concrete, x + side * 87, 620, 44, x + side * 23, 667, 44, 19, 21);
    part.box('#738e92', x + side * 41, 680, 66, 6, 86, 3);
  }
  part.box('#4e7886', x, 728, 0, 101, 19, 142);
  part.box('#526879', x, 762, 0, 113, 68, 151);
  for (let j = 0; j < 5; j++) {
    part.box(j % 2 ? '#a1a7a4' : '#d2c5a8', x, 636 + j * 19, 65, 85, 18, 5);
    for (const side of [-1, 1]) part.box('#6e8284', x + side * 32, 636 + j * 19, 68, 4, 19, 4);
  }
  for (const side of [-1, 1]) {
    part.box('#dec9a7', x, 604, side * 94, span, 14, 14);
    for (let i = 0; i < 22; i++) {
      const t = i / 22,
        next = (i + 1) / 22;
      const y = 626 + 172 * (2 * t - 1) ** 2,
        ny = 626 + 172 * (2 * next - 1) ** 2;
      const a = side * 88;
      part.rod('#c2aa8c', span * t - 600, y, a, span * next - 600, ny, a, 13);
      part.rod(
        '#ffe3b2',
        span * t - 600,
        y + 6,
        a + 4 * side,
        span * next - 600,
        ny + 6,
        a + 4 * side,
        5,
      );
      if (i % 2 === 1) part.box('#b39977', span * t - 600, (y + 607) / 2, a, 13, y - 607, 13);
    }
  }
}

function lightBank(shop: Workshop, offset: number) {
  const bank = shop.part();
  // One matrix per phase across every span. Unlit strips retract into the deck.
  for (let i = 0; i < count; i++) {
    const x = i * span + (offset + 0.5) * pitch;
    bank.box('#11d8ed', x, 0, 61, 137, 2, 16);
    bank.box('#cbffff', x, -1, 61, 122, 1, 6);
    bank.box('#47f9ff', x, 5, 120, 137, 4, 9);
  }
  return bank;
}

export function createCoastWorks(shop: Workshop) {
  const first = shop.part();
  deck(first);
  pier(first);
  const spans: Pick<Section, 'pose'>[] = [first];
  for (let i = 1; i < count; i++) spans.push(shop.clone(first));
  const banks = Array.from({ length: 6 }, (_, i) => lightBank(shop, i));
  const shadow = shop.part();
  const spec = rideSpec('coast');
  shadow.ball('#455766', (spec.frontX + spec.rearX) / 2, 559.87, -9, 205, 0.12, 31);
  for (const x of [spec.frontX, spec.rearX]) {
    shadow.ball('#334351', x, 559.69, 0, 56, 0.17, 16);
    shadow.ball('#152638', x, 559.42, 0, 34, 0.13, 8);
  }
  return (ride: RideMotion, width: number, time: number) => {
    const back = Math.min(3, Math.ceil((width * 0.56 + 120) / span));
    const origin = -back * span - (ride.distance % span);
    for (let i = 0; i < spans.length; i++) spans[i]?.pose(origin + i * span, 0, 0);
    for (let i = 0; i < banks.length; i++) {
      const start = 53 + i * 0.5;
      const lit = ease(time, start, start + 0.5);
      banks[i]?.pose(origin, 562 - 3.5 * lit, -6 + 6 * lit);
    }
  };
}
