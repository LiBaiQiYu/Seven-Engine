import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  TorusGeometry,
  LatheGeometry,
  Vector2,
  type BufferGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Both renderers consume these exact, world-space triangles. No imported assets.
export function radio() {
  const batches = new Map<string, BufferGeometry[]>();
  const finishes = new Map<string, { color: Color; metal: number; rough: number }>();
  function paint(name: string, hex: number, rough: number, metal = 0) {
    finishes.set(name, { color: new Color(hex), rough, metal });
    return (g: BufferGeometry, x: number, y: number, z: number) => {
      const list = batches.get(name) ?? [];
      list.push((g.index ? g.toNonIndexed() : g).translate(x, y, z));
      batches.set(name, list);
    };
  }
  const floor = paint('floor', 0xe2d2be, 0.87),
    shell = paint('shell', 0x126467, 0.31, 0.13),
    ivory = paint('ivory', 0xffebc4, 0.38),
    brass = paint('brass', 0xf6bc68, 0.29, 0.84),
    dark = paint('graphite', 0x15232a, 0.64),
    red = paint('signal', 0xf6431d, 0.34),
    leather = paint('leather', 0x924021, 0.68),
    trim = paint('trim', 0x093237, 0.47);
  const box = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 4, r);
  const disc = (r: number, h: number) => new CylinderGeometry(r, r, h, 96).rotateX(Math.PI / 2);
  const ring = (r: number, d: number) => new TorusGeometry(r, d, 10, 100);
  // Inside-facing seamless sweep. The camera stays outside its near wall.
  const profile = [new Vector2(7, 25)];
  for (let i = 0; i <= 40; i++) {
    const angle = (i * Math.PI) / 80;
    profile.push(new Vector2(4 + 3 * Math.cos(angle), 3 - 3 * Math.sin(angle)));
  }
  profile.push(new Vector2(0, 0));
  floor(new LatheGeometry(profile, 128), 0, 0, 0);
  const cy = 1.14;
  shell(box(3.6, 2, 1.15, 0.215), 0, cy, 0);
  trim(box(3.57, 1.965, 0.08, 0.038), 0, cy, -0.27);
  brass(box(3.575, 1.97, 0.018, 0.008), 0, cy, -0.265);
  for (const x of [-1.34, 1.34]) {
    for (const z of [-0.32, 0.32]) {
      dark(new CylinderGeometry(0.126, 0.105, 0.165, 40), x, 0.0825, z);
      brass(new CylinderGeometry(0.14, 0.14, 0.05, 40), x, 0.137, z);
    }
    brass(box(0.24, 0.1, 0.33, 0.037), x, 2.17, 0);
    leather(box(0.14, 0.39, 0.21, 0.045), x, 2.395, 0);
    brass(disc(0.042, 0.032), x, 2.32, 0.109);
  }
  for (const sign of [-1, 1]) {
    const curve = new TorusGeometry(0.19, 0.07, 12, 36, Math.PI / 2).scale(1, 1, 1.5);
    if (sign < 0) curve.rotateY(Math.PI);
    leather(curve, sign * 1.15, 2.59, 0);
  }
  leather(box(2.31, 0.14, 0.21, 0.064), 0, 2.78, 0);
  for (const x of [-1.04, 1.04]) brass(box(0.038, 0.146, 0.216, 0.017), x, 2.78, 0);
  const sx = -0.68;
  trim(disc(0.855, 0.045), sx, cy, 0.584);
  dark(disc(0.805, 0.055), sx, cy, 0.6);
  brass(ring(0.826, 0.023), sx, cy, 0.627);
  for (let i = -12; i <= 12; i++) {
    const y = i * 0.061;
    const w = 2 * Math.sqrt(0.778 ** 2 - y * y);
    ivory(box(w, 0.034, 0.052, 0.016), sx, cy + y, 0.646);
  }
  brass(disc(0.152, 0.037), sx, cy, 0.69);
  shell(disc(0.127, 0.022), sx, cy, 0.718);
  for (let i = -2; i <= 2; i++)
    ivory(box(0.016, 0.139 - Math.abs(i) * 0.04, 0.008, 0.003), sx + i * 0.033, cy, 0.735);
  const dx = 0.93,
    dy = 1.475;
  brass(disc(0.522, 0.067), dx, dy, 0.597);
  dark(disc(0.488, 0.046), dx, dy, 0.628);
  for (let i = -24; i <= 24; i++) {
    const a = (i * Math.PI) / 32;
    const len = i % 4 === 0 ? 0.095 : 0.046;
    const r = 0.446 - len / 2;
    ivory(
      new BoxGeometry(i % 4 === 0 ? 0.016 : 0.009, len, 0.009).rotateZ(-a),
      dx + Math.sin(a) * r,
      dy + Math.cos(a) * r,
      0.657,
    );
  }
  brass(ring(0.295, 0.012), dx, dy, 0.671);
  ivory(disc(0.28, 0.124), dx, dy, 0.705);
  brass(ring(0.23, 0.007), dx, dy, 0.768);
  red(box(0.034, 0.182, 0.012, 0.006).rotateZ(-0.76), dx + 0.133, dy + 0.14, 0.775);
  for (const x of [0.6, 1.26]) {
    trim(disc(0.207, 0.048), x, 0.59, 0.586);
    brass(disc(0.177, 0.166), x, 0.59, 0.678);
    ivory(disc(0.151, 0.018), x, 0.59, 0.766);
    dark(new BoxGeometry(0.019, 0.08, 0.009).rotateZ(0.4), x - 0.038, 0.685, 0.778);
  }
  for (let i = 0; i < 4; i++)
    (i === 3 ? red : ivory)(box(0.154, 0.08, 0.23, 0.028), 0.515 + i * 0.198, 2.17, 0.195);
  function finish(name: string) {
    const entry = finishes.get(name);
    if (!entry) throw Error(name);
    return entry;
  }
  return Array.from(batches, ([name, parts]) => ({
    name,
    geometry: mergeGeometries(parts),
    ...finish(name),
  }));
}
export type Parts = ReturnType<typeof radio>;
export const targetY = 1.27,
  fov = 30;
export const sky = new Color(0.92, 0.965, 1),
  ground = new Color(0.75, 0.56, 0.43),
  sun = new Color(1, 0.917, 0.803);
export const defaults = {
  yaw: 24,
  elevation: 16,
  light: -46,
  power: 2.5,
  fill: 0.46,
  rough: 0.31,
  shadow: true,
  zoom: 1,
};
export type Settings = typeof defaults;
export function pose(s: Settings, aspect: number) {
  const a = (s.yaw * Math.PI) / 180,
    b = (s.elevation * Math.PI) / 180,
    l = (s.light * Math.PI) / 180;
  const d = Math.max(8.1, 9.65 / aspect) / s.zoom;
  return {
    eye: [
      d * Math.cos(b) * Math.sin(a),
      targetY + d * Math.sin(b),
      d * Math.cos(b) * Math.cos(a),
    ] as const,
    light: [Math.sin(l) * 0.8, 0.8, Math.cos(l) * 0.8] as const,
  };
}
