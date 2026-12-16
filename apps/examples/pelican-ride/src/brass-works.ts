import { rideSpec, type RideMotion } from './motion';
import type { Workshop } from './workshop';

const span = 1440;
const iron = '#493539';
const copper = '#a45b32';
const gold = '#e7aa57';
const edge = '#ffd98c';
const rail = -125;

type Section = ReturnType<Workshop['part']>;

function lantern(section: Section, x: number) {
  // The steam pipe rises through the foot of the rail to a caged gas mantle.
  section.rod(iron, x, 560, rail, x, 281, rail, 9, 4);
  section.rod(copper, x, 557, rail, x, 500, rail, 15, 10);
  section.rod(gold, x, 498, rail, x, 491, rail, 12);
  section.rod(gold, x, 483, rail + 6, x, 301, rail + 4, 2, 1.5);
  section.rod(copper, x, 302, rail, x, 279, rail, 6, 21);
  section.rod(edge, x, 282, rail, x, 278, rail, 22);
  section.rod('#ffdf83', x, 278, rail, x, 210, rail, 17, 27);
  section.rod('#fff5c1', x, 271, rail, x, 221, rail, 18.5, 26);
  for (let i = 0; i < 6; i++) {
    const c = Math.cos((Math.PI * i) / 3);
    const s = Math.sin((Math.PI * i) / 3);
    section.rod(iron, x + 20 * c, 278, rail + 20 * s, x + 30 * c, 210, rail + 30 * s, 2);
  }
  section.rod(iron, x, 210, rail, x, 184, rail, 36, 6);
  section.rod(gold, x, 211, rail, x, 207, rail, 36);
  section.ball(gold, x, 181, rail, 6, 8, 6);
}

function deck(section: Section) {
  const center = span / 2;
  section.box('#ba7647', center, 576.5, 0, span, 33, 250);
  section.box(iron, center, 578, 125, span, 24, 4);
  section.box(gold, center, 565, 125, span, 4, 7);
  section.box(copper, center, 593, 125, span, 7, 10);
  section.box(iron, center, 487, rail, span, 7, 9);
  section.box(gold, center, 483, rail, span, 3, 10);
  section.box(iron, center, 548, rail, span, 6, 9);

  for (const z of [-94, 94]) {
    section.box(iron, center, 560, z, span, 1, 10);
    section.box(gold, center, 559.2, z, span, 1, 6);
  }
  const bay = span / 12;
  for (let i = 0; i < 12; i++) {
    const x = i * bay;
    section.box('#844728', x + 1, 560, 0, 2, 0.6, 246);
    section.box(copper, x + 2, 578, 128, 9, 22, 3);
    section.rod(gold, x + 2, 578, 129, x + 2, 578, 133, 4, 3);
    section.box(iron, x, 521, rail, 6, 78, 8);
    section.box(copper, x, 487, rail, 10, 10, 12);
    section.rod(iron, x, 545, rail, x + bay / 2, 490, rail, 2);
    section.rod(iron, x + bay / 2, 490, rail, x + bay, 545, rail, 2);
    // A deeper lattice girder sits behind the rolled front lip.
    section.rod(iron, x, 592, 90, x + bay / 2, 656, 90, 8);
    section.rod(iron, x + bay / 2, 656, 90, x + bay, 592, 90, 8);
  }
  section.box(iron, center, 658, 90, span, 13, 16);
  section.box(copper, center, 655, 99, span, 3, 4);
  lantern(section, 1080);
}

export function createBrassWorks(shop: Workshop) {
  const first = shop.part();
  deck(first);
  const spans: Pick<Section, 'pose'>[] = [first];
  for (let i = 1; i < 9; i++) spans.push(shop.clone(first));

  // Shadows stay with the axles while the deck scrolls under the contact patches.
  const spec = rideSpec('brass');
  const contact = shop.part();
  contact.ball('#814728', 264, 559.96, -8, 197, 0.15, 35);
  contact.ball('#44272a', spec.frontX, 559.62, 0, 49, 0.17, 13);
  contact.ball('#44272a', spec.rearX, 559.62, 0, 31, 0.17, 10);

  return (ride: RideMotion, width: number) => {
    // Place the extra bay on the leading side to absorb a full span of travel.
    const start = -Math.min(3, Math.ceil((width * 0.53 + 100) / span)) * span;
    const origin = start - (ride.distance % span);
    for (let i = 0; i < spans.length; i++) spans[i]?.pose(origin + i * span, 0, 0);
  };
}
