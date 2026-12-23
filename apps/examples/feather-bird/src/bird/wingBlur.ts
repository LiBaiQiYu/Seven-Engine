import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { Material, type TextureDesc, type TextureHandle } from '@ure/renderer-core';
import { colorHex } from '../mathx';
import { DEG, mulberry32, smoothstep } from './util';
import { SIDES, sideSign, type Rig } from './rig';
import type { BirdMeshEntry } from './types';

// A hummingbird's wings in flight beat far faster than a frame: what you see is
// a translucent smear over the arc they sweep, denser where the wing turns
// round at either end, streaked, never the same two frames running. This is
// that smear: a shallow fan per wing weighted to the chest bone, drawn instead
// of the real blades while the bird flies.

export interface WingBlur {
  readonly entries: readonly BirdMeshEntry[];
  readonly material: Material;
  /** Texture that the stage uploads and attaches to `material` (survives palette / toggles). */
  readonly textureDesc: TextureDesc;
  /** amount 0 (hidden) .. 1, tilt = stroke-plane lean (parity only; the fan is skinned to the chest) */
  set(amount: number, tilt?: number): void;
  attachTexture(handle: TextureHandle): void;
}

function srgbByte(linear: number): number {
  const x = Math.max(0, Math.min(1, linear));
  const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, s)) * 255);
}

function createBlurTexture(rig: Rig): { data: Uint8Array; width: number; height: number } {
  const TW = 128;
  const TH = 32;
  const data = new Uint8Array(TW * TH * 4);
  const base = colorHex(rig.species.wing.color);
  const r = srgbByte(base.r * 1.6);
  const g = srgbByte(base.g * 1.6);
  const b = srgbByte(base.b * 1.6);
  const rng = mulberry32(rig.species.seed + 501);
  const cols = new Float32Array(TW);
  for (let x = 0; x < TW; x++) {
    cols[x] = 0.45 + 0.55 * Math.pow(rng(), 2.2) + (rng() < 0.12 ? 0.6 : 0);
  }
  for (let y = 0; y < TH; y++) {
    const rv = TH > 1 ? y / (TH - 1) : 0;
    const radial = smoothstep(0.05, 0.4, rv) * (1 - smoothstep(0.8, 1, rv));
    for (let x = 0; x < TW; x++) {
      const a = TW > 1 ? x / (TW - 1) : 0;
      const along =
        smoothstep(0, 0.06, a) *
        (1 - smoothstep(0.94, 1, a)) *
        (0.5 + 0.9 * Math.pow(Math.abs(a * 2 - 1), 2.5));
      const streak = cols[x] ?? 0.5;
      const alpha = Math.max(0, Math.min(1, radial * along * 0.72 * streak));
      const o = (y * TW + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = Math.round(alpha * 255);
    }
  }
  return { data, width: TW, height: TH };
}

export function createWingBlur(rig: Rig): WingBlur {
  const W = rig.species.wing;
  const R = W.hand + W.primaryLen[1] * 0.92;
  const chestIndex = rig.index('chest');
  const texPixels = createBlurTexture(rig);
  const material = new Material({
    id: 'bird.wingBlur.mat',
    shadingModel: 'unlit',
    baseColor: { r: 1, g: 1, b: 1, a: 0 },
    alphaMode: 'blend',
    blendMode: 'alpha',
    doubleSided: true,
    depthTest: true,
    depthWrite: false,
    castShadow: false,
    receiveShadow: false,
  });
  const textureDesc: TextureDesc = {
    id: 'bird.wingBlur.tex',
    width: texPixels.width,
    height: texPixels.height,
    format: 'rgba8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data: texPixels.data,
  };

  const entries: BirdMeshEntry[] = [];
  const NA = 28;
  const NR = 6;
  for (const side of SIDES) {
    const sg = sideSign(side);
    const shoulder = rig.rest[`shoulder.${side}`]?.worldPos;
    if (!shoulder) continue;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    // four shallow cones: the stroke is not flat, the tip draws a figure of eight
    for (const elev of [-24, -8, 8, 24]) {
      const start = pos.length / 3;
      for (let i = 0; i <= NA; i++) {
        const a = i / NA;
        const phi = (-98 + 172 * a) * DEG; // from behind the back to in front of the breast
        for (let j = 0; j <= NR; j++) {
          const r = j / NR;
          const y = Math.tan(elev * DEG) * r * R * (0.6 + 0.4 * Math.cos((a - 0.5) * Math.PI * 2));
          pos.push(
            shoulder.x + sg * Math.cos(phi) * r * R,
            shoulder.y + y + 0.04 * r,
            shoulder.z + Math.sin(phi) * r * R,
          );
          nor.push(0, 1, 0);
          uv.push(a, r);
        }
      }
      for (let i = 0; i < NA; i++) {
        for (let j = 0; j < NR; j++) {
          const p0 = start + i * (NR + 1) + j;
          const p1 = p0 + NR + 1;
          idx.push(p0, p1, p0 + 1, p1, p1 + 1, p0 + 1);
        }
      }
    }
    const count = pos.length / 3;
    const joints = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      joints[i * 4] = chestIndex;
      joints[i * 4 + 1] = chestIndex;
      joints[i * 4 + 2] = chestIndex;
      joints[i * 4 + 3] = chestIndex;
      weights[i * 4] = 1;
    }
    const vertices = createInterleavedVertexBuffer(pos, nor, uv);
    const mesh = new Mesh(`bird.wingBlur.${side}`, `bird.wingBlur.${side}`, [
      new MeshPrimitive({
        id: `bird.wingBlur.${side}:p`,
        vertices,
        indices: new Uint32Array(idx),
        skinning: { joints, weights },
      }),
    ]);
    entries.push({
      mesh,
      material,
      castShadow: false,
      isVisible: () => visible,
    });
  }

  let visible = false;
  return {
    entries,
    material,
    textureDesc,
    attachTexture(handle: TextureHandle) {
      material.baseColorTexture = handle;
    },
    set(amount: number) {
      visible = amount > 0.004;
      material.baseColor.a = visible ? Math.min(1, amount * (0.8 + 0.45 * Math.random())) : 0;
    },
  };
}
