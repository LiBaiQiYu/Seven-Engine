import { Material } from '@ure/renderer-core';
import type { StaticArrays } from './static-mesh';

/** Append a tapered open tube (beak, leg, twig detail) with smooth normals and vertex colours. */
export function addTaperedTube(
  a: StaticArrays,
  p0: { x: number; y: number; z: number },
  p1: { x: number; y: number; z: number },
  r0: number,
  r1: number,
  color: { r: number; g: number; b: number },
  segs = 6,
): void {
  // Build an orthonormal basis perpendicular to the tube axis.
  let tx = p1.x - p0.x;
  let ty = p1.y - p0.y;
  let tz = p1.z - p0.z;
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl;
  ty /= tl;
  tz /= tl;
  let ux = 0;
  let uy = 1;
  const uz = 0;
  if (Math.abs(ty) > 0.95) {
    ux = 1;
    uy = 0;
  }
  // X = normalize(up x T)
  let xx = uy * tz - uz * ty;
  let xy = uz * tx - ux * tz;
  let xz = ux * ty - uy * tx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl;
  xy /= xl;
  xz /= xl;
  // Y = T x X
  const yx = ty * xz - tz * xy;
  const yy = tz * xx - tx * xz;
  const yz = tx * xy - ty * xx;
  const start = a.pos.length / 3;
  for (let i = 0; i <= segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const nx = xx * ca + yx * sa;
    const ny = xy * ca + yy * sa;
    const nz = xz * ca + yz * sa;
    a.pos.push(p0.x + nx * r0, p0.y + ny * r0, p0.z + nz * r0);
    a.pos.push(p1.x + nx * r1, p1.y + ny * r1, p1.z + nz * r1);
    a.nor.push(nx, ny, nz, nx, ny, nz);
    a.uv.push(i / segs, 0, i / segs, 1);
    a.col.push(color.r, color.g, color.b, color.r, color.g, color.b);
  }
  for (let i = 0; i < segs; i++) {
    const v = start + i * 2;
    a.idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
  }
}

/** PBR material tinted purely by COLOR_0 vertex colours (white base). */
export function vertexColorPbrMaterial(id: string, roughness = 0.8): Material {
  return new Material({
    id,
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    metallic: 0,
    roughness,
    doubleSided: true,
    castShadow: false,
    receiveShadow: false,
  });
}
