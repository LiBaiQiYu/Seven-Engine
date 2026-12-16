import type { RideMotion } from './motion';
import type { Workshop } from './workshop';

type Part = ReturnType<Workshop['part']>;

// Sweep a flattened, tapered vane backwards. The cosine spacing rounds both
// ends. Analytic normals include the bow of the shaft and the narrowing tip.
function vane(
  part: Part,
  color: string,
  x: number,
  y: number,
  z: number,
  length: number,
  rise: number,
  flare: number,
  width: number,
  bow: number,
) {
  const depth = width * 0.43;
  part.grid(10, 12, (u, v) => {
    const a = Math.cos(2 * Math.PI * u),
      b = -Math.sin(2 * Math.PI * u);
    const angle = Math.PI * v;
    const t = (1 - Math.cos(angle)) * 0.5;
    const dt = 0.5 * Math.sin(angle);
    const taper = 1.24 - 0.62 * t;
    const r = Math.sin(angle) * taper;
    const dr = Math.cos(angle) * taper - 0.62 * dt * Math.sin(angle);
    const dy = (rise - 4 * bow * (1 - 2 * t)) * dt + width * dr * a;
    const dz = flare * dt + depth * dr * b;
    const ny = a / width,
      nz = b / depth;
    part.vertex(
      color,
      x - length * t,
      y + rise * t - 4 * bow * t * (1 - t) + width * r * a,
      z + flare * t + depth * r * b,
      dy * ny + dz * nz,
      length * dt * ny,
      length * dt * nz,
    );
  });
}

export function createPlumage(shop: Workshop, era: 'brass' | 'coast') {
  const coast = era === 'coast';
  const tail = shop.part(),
    coverts = shop.part(),
    shoulder = shop.part();
  const white = coast ? '#f7ffff' : '#fff5dc';
  const pearl = coast ? '#dcecef' : '#f3e3c8';
  const shade = coast ? '#94b8c7' : '#c6bcae';
  const ink = coast ? '#14283e' : '#23314a';
  const slate = coast ? '#215069' : '#45556a';
  const rootX = coast ? -17 : -57;
  const rootY = coast ? -25 : -43;
  const wingX = coast ? 92 : 9;
  const wingY = coast ? -65 : -62;
  for (const side of [-1, 1]) {
    // The central pair of rectrices extend furthest. Outer feathers lift
    // clear of the dark pair, leaving a pale broken contour against the sky.
    vane(tail, ink, 0, 0, side * 4, 103, -12, side * 3, 10, -5);
    vane(tail, slate, 0, -2, side * 10, 94, -21, side * 6, 9, -3);
    vane(tail, ink, 0, 3, side * 15, 86, -6, side * 8, 10, -3);
    vane(coverts, shade, 1, 1, side * 20, 78, -13, side * 11, 10, 3);
    vane(coverts, pearl, 5, -2, side * 22, 80, -24, side * 6, 11, 1);
    vane(coverts, white, 12, -6, side * 19, 72, -28, side * 5, 11, 4);
    if (!coast) {
      // Flight feathers sit below the ivory mantle and behind the arm.
      vane(shoulder, ink, -21, 19, side * 49, 104, 12, side * 5, 11, -6);
      vane(shoulder, slate, -14, 17, side * 53, 104, 4, side * 4, 11, -5);
      vane(shoulder, ink, -8, 10, side * 55, 100, 0, side * 4, 11, -4);
      vane(shoulder, shade, -10, 8, side * 58, 85, -9, side * 1, 11, 1);
      vane(shoulder, pearl, -8, 3, side * 58, 75, -12, side * -3, 13, 3);
      vane(shoulder, white, -9, -4, side * 54, 63, -16, side * -6, 11, 5);
    }
    // The coastal suit leaves only the short shoulder feathers exposed.
    const h = coast ? 51 : 63;
    const span = coast ? 0.72 : 1;
    vane(shoulder, shade, 7, 5, side * h, 66 * span, 15, side * 1, 9, 0);
    vane(shoulder, pearl, 9, 1, side * (h + 3), 60 * span, 9, 0, 10, 2);
    vane(shoulder, white, 8, -3, side * (h + 4), 53 * span, 1, 0, 11, 4);
    vane(shoulder, pearl, 10, -5, side * (h + 2), 46 * span, -8, side * -3, 10, 4);
    vane(shoulder, white, 12, -6, side * h, 38 * span, -13, side * -7, 9, 3);
  }
  return (ride: RideMotion, lean: number) => {
    const { hipX, hipY } = ride.near;
    const c = Math.cos(lean),
      s = Math.sin(lean);
    const tx = hipX + rootX * c - rootY * s;
    const ty = hipY + rootX * s + rootY * c;
    const speed = ride.rpm / 96;
    const gust = ride.seconds * 4.1 + ride.phase * 0.5;
    const beat = ride.phase * 2;
    const lift = lean + (speed - 0.5) * 0.11;
    tail.pose(
      tx,
      ty,
      0,
      lift + 0.044 * Math.sin(beat - 1.66) + (0.012 + 0.04 * speed) * Math.sin(gust - 0.7),
    );
    coverts.pose(
      tx,
      ty,
      0,
      lift + 0.036 * Math.sin(beat - 1.25) + (0.008 + 0.03 * speed) * Math.sin(gust),
    );
    shoulder.pose(
      hipX + wingX * c - wingY * s,
      hipY + wingX * s + wingY * c,
      0,
      lean + 0.022 * Math.sin(beat - 1) + 0.016 * Math.sin(ride.seconds * 2.55),
    );
  };
}
