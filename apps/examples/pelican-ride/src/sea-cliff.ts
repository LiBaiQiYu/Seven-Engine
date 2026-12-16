import type { Workshop } from './workshop';
import { ease } from './rock-route';
type Part = ReturnType<Workshop['part']>;
type Point = readonly [number, number, number];

function face(p: Part, color: string, a: Point, b: Point, c: Point, d: Point) {
  const u = b[0] - a[0],
    v = b[1] - a[1],
    w = b[2] - a[2];
  const i = c[0] - a[0],
    j = c[1] - a[1],
    k = c[2] - a[2];
  const nx = v * k - w * j,
    ny = w * i - u * k,
    nz = u * j - v * i;
  p.grid(1, 1, (m, n) => {
    const q = n ? (m ? d : c) : m ? b : a;
    p.vertex(color, q[0], q[1], q[2], nx, ny, nz);
  });
}
function summit(x: number) {
  return (
    8 +
    176 * ease(x, -411, -91) +
    ease(x, 35, 345) * (96 + 33 * Math.sin(x * 0.027)) +
    15 * Math.sin(x * 0.046) * (1 - ease(x, -210, -60))
  );
}
function point(i: number, j: number): Point {
  const x = i * 11 - 416;
  const noise = Math.sin(i * 13 + j * 6.71) * 5 + 5 * Math.cos(i * 1.41) + 4 * Math.sin(i * 0.48);
  const t = j / 10;
  const grass = j === 10;
  const y = -summit(x) + noise * 0.46;
  if (j > 10) return [x, y - 6 + Math.sin(i * 0.26) * 6, 6 - 30 * (j - 10)];
  const z = 54 + 41 * Math.sin(i * 0.195) + 16 * Math.cos(i * 0.85);
  return [
    x - (1 - t) * 57 + 3 * Math.sin(j + i),
    grass ? y : 32 + (y - 32) * t + noise * 0.6,
    z + (1 - t) * 82 + 17 * Math.sin(j * 1.66 + i * 0.2) + noise,
  ];
}
export function cape(p: Part) {
  const rock = ['#ba896d', '#dfb78c', '#f0c69a', '#d29f78', '#be926e', '#b8886a'];
  for (let i = 0; i < 101; i++) {
    for (let j = 0; j < 13; j++) {
      const tone = Math.round(
        2.5 +
          1.15 * Math.sin(i * 0.24 + j * 0.52) +
          0.78 * Math.cos(i * 0.67 - j * 0.73) +
          0.51 * Math.cos(i * 12.79 + j * 7.23),
      );
      const color =
        j >= 10
          ? j === 10
            ? '#9faa49'
            : '#759348'
          : j === 9
            ? '#556c3d'
            : j < 2
              ? '#826d60'
              : (rock[(tone + 6) % 6] ?? '#bc966d');
      face(p, color, point(i, j), point(i + 1, j), point(i, j + 1), point(i + 1, j + 1));
    }
    const x = i * 11 - 416,
      h = summit(x);
    if (i % 2 === 0 && Math.abs(x) > 91) {
      const a = Math.sin(i * 0.27) + 0.45 * Math.cos(i * 1.33);
      p.ball('#496435', x, -h - 6, 18, 19, 10 + 6 * Math.cos(i), 20);
      if (a > 0) {
        const height = 28 + 38 * a;
        p.rod('#584738', x, -h, -4, x + 5, -h - height, -4, 2);
        for (let k = 0; k < 3; k++) {
          const y = -h - 10 - height * k * 0.26;
          p.rod(
            k === 0 ? '#184338' : k === 1 ? '#316445' : '#4f7d46',
            x + 2 * k,
            y,
            -4,
            x + 5,
            y - height * 0.64,
            -4,
            12 + 5 * a - 2 * k,
            0.5,
          );
        }
      }
    }
    if (i % 3 === 0)
      p.ball(
        i % 2 ? '#685d57' : '#977961',
        x - 44 + 19 * Math.sin(i),
        7,
        150 + 45 * Math.cos(i),
        17 + 11 * Math.cos(i) ** 2,
        10 + ((i * 17) % 23),
        19,
      );
  }
  p.ball('#829749', -48, -183, -4, 89, 12, 46);
}
