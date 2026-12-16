import type { Workshop } from './workshop';
import type { RideMotion } from './motion';

const hull = '#d2e8ec',
  slate = '#496981',
  blue = '#235d85',
  graphite = '#101d34';
const ice = '#9cffff',
  flame = '#18c8ff',
  copper = '#ff9867';
type Part = ReturnType<Workshop['part']>;

// A swept airfoil with chord and dihedral varying from root to wingtip.
function foil(p: Part, side: number, fin: boolean) {
  const edge = (t: number) => (fin ? 100 - 87 * t : 118 - 112 * t);
  const chord = (t: number) => (fin ? 149 - 106 * t : 283 - 235 * t);
  const y = (t: number) => (fin ? 342 - 117 * t : 392 + 12 * t - 45 * t ** 4);
  const z = (t: number) => side * (fin ? 54 + 44 * t : 48 + 226 * t);
  const panel = (start: number, end: number, color: string) => {
    p.grid(32, 12, (u, v) => {
      const t = start + (end - start) * v;
      const a = 2 * Math.PI * u * side;
      const thickness = (1 - t * 0.72) * (fin ? 9 : 17);
      const x = edge(t) + chord(t) * (0.5 + 0.5 * Math.cos(a));
      const depth = Math.sin(a);
      const dy = fin ? -117 : 12 - 180 * t ** 3;
      const dz = fin ? 44 : 226;
      const norm = Math.hypot(dy, dz);
      const ny = dz / norm,
        nz = (-side * dy) / norm;
      p.vertex(
        color,
        x,
        y(t) + ny * depth * thickness,
        z(t) + nz * depth * thickness,
        (Math.cos(a) * 2 * thickness) / chord(t),
        ny * depth,
        nz * depth,
      );
    });
  };
  panel(0, 0.52, blue);
  panel(0.52, 0.74, hull);
  panel(0.74, 0.82, copper);
  panel(0.82, 1, slate);
  p.rod(ice, edge(1) - 15, y(1), z(1), edge(1) + chord(1), y(1), z(1), 2.7, 1.1);
}

export function createShip(shop: Workshop) {
  const body = shop.part(),
    jet = shop.part();
  // Long keel, underslung heat shield, raised cockpit sill and split prow.
  body.ball(graphite, 286, 401, 0, 259, 61, 87);
  body.ball(slate, 291, 450, 0, 134, 21, 54);
  body.ball(slate, 286, 415, 0, 237, 50, 79);
  body.rod(hull, 350, 395, 0, 624, 359, 0, 62, 3);
  body.rod(graphite, 353, 419, 0, 591, 379, 0, 40, 2);
  body.ball(graphite, 281, 352, 0, 177, 48, 72);
  body.rod(slate, 165, 360, 0, 201, 256, 0, 42, 15);
  body.ball(graphite, 204, 301, 0, 29, 62, 49);
  body.rod(graphite, 374, 382, 0, 420, 315, 0, 13, 9);
  body.rod(slate, 420, 315, -72, 420, 315, 72, 7);
  for (const side of [-1, 1]) {
    foil(body, side, false);
    foil(body, side, true);
    const z = side * 75;
    body.rod(hull, 109, 362, z, 372, 386, z, 21, 37);
    body.rod(hull, 372, 386, z, 603, 360, side * 10, 37, 2);
    body.rod(blue, 134, 371, z + side * 19, 368, 394, z + side * 31, 8, 14);
    body.rod(flame, 357, 394, z + side * 44, 570, 368, side * 27, 3.1, 0.8);
    body.rod(copper, 379, 357, z + side * 24, 541, 359, side * 42, 4, 1);
    body.rod(graphite, 435, 371, z, 423, 307, side * 68, 18, 4);
    body.rod(ice, 423, 306, side * 68, 523, 355, side * 46, 3, 1);
    for (let i = 0; i < 5; i++)
      body.rod(graphite, 302 + 11 * i, 368, side * 109, 294 + 11 * i, 380, side * 110, 3);
    // Outboard engine, ceramic jacket and ion nozzle.
    const e = side * 151;
    body.rod(graphite, 34, 396, e, 214, 396, e, 30, 20);
    body.rod(hull, 91, 396, e, 251, 396, e, 34, 4);
    body.rod(blue, 51, 396, e, 96, 396, e, 34, 36);
    body.rod(copper, 86, 396, e, 93, 396, e, 37);
    body.rod(ice, 45, 396, e, 51, 396, e, 33);
    body.rod(slate, 21, 396, e, 44, 396, e, 22, 32);
    body.rod(flame, 13, 396, e, 23, 396, e, 18, 21);
    body.rod(ice, 91, 395, e + side * 35, 206, 395, e + side * 13, 2.6, 1);
    jet.rod(flame, 0, 0, e, -177, 0, e, 15, 0.3);
    jet.rod(ice, 0, 0, e + side * 8, -105, 0, e + side * 6, 10, 0.3);
    jet.rod(ice, -5, 0, e - side * 9, -143, 0, e - side * 5, 5, 0.3);
  }
  return (ride: RideMotion) => {
    body.pose(0, 0, 0);
    jet.pose(15, 396, 0, 0, 0.15 + ride.rpm / 56 + 0.055 * Math.sin(ride.seconds * 24), 1, 1);
  };
}
