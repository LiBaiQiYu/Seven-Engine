import { Color } from '@ure/math';
import {
  type HdrEnvironmentSource,
  Material,
  type TextureDesc,
  type TextureHandle,
} from '@ure/renderer-core';

export const MESH_PITCH = 2.4;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexColor(hex: number, a: number = 1): Color {
  return new Color(
    srgbToLinear(((hex >> 16) & 0xff) / 255),
    srgbToLinear(((hex >> 8) & 0xff) / 255),
    srgbToLinear((hex & 0xff) / 255),
    a,
  );
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function canvasToRgba(c: HTMLCanvasElement): Uint8Array {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const img = ctx.getImageData(0, 0, c.width, c.height);
  return new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength).slice();
}

export type TextureUploader = (desc: TextureDesc) => TextureHandle;

let texSeq = 1;
function uploadCanvas(
  upload: TextureUploader,
  c: HTMLCanvasElement,
  opts: {
    id?: string;
    wrap?: 'repeat' | 'clamp-to-edge';
    maxAnisotropy?: number;
    mipmaps?: boolean;
    colorSpace?: 'srgb' | 'linear';
  } = {},
): TextureHandle {
  const mipmaps = opts.mipmaps ?? true;
  return upload({
    id: opts.id ?? `nuc_tex_${texSeq++}`,
    width: c.width,
    height: c.height,
    format: 'rgba8',
    colorSpace: opts.colorSpace ?? 'srgb',
    minFilter: mipmaps ? 'linear-mipmap-linear' : 'linear',
    magFilter: 'linear',
    wrapS: opts.wrap ?? 'clamp-to-edge',
    wrapT: opts.wrap ?? 'clamp-to-edge',
    generateMipmaps: mipmaps,
    maxAnisotropy: opts.maxAnisotropy ?? 8,
    data: canvasToRgba(c),
  });
}

function buildRoughNoiseCanvas(): HTMLCanvasElement {
  const S = 256;
  const [c, g] = makeCanvas(S, S);
  const img = g.createImageData(S, S);
  const r = rng(7);
  for (let i = 0; i < S * S; i++) {
    const v = 150 + Math.floor(r() * 70);
    // glTF metallicRoughness convention: G = roughness, B = metallic
    img.data[i * 4] = 255;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalAlpha = 0.5;
  g.drawImage(c, 1, 1);
  return c;
}

function buildHexMeshCanvas(colorHex: number): HTMLCanvasElement {
  const S = 512;
  const [c, g] = makeCanvas(S, S);
  g.clearRect(0, 0, S, S);
  const r = (colorHex >> 16) & 0xff;
  const gr = (colorHex >> 8) & 0xff;
  const b = colorHex & 0xff;
  g.fillStyle = `rgb(${r},${gr},${b})`;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'destination-out';
  const px = S / 8;
  const rx = px * 0.39;
  const ry = (px * 0.39) / 0.8660254;
  for (let row = 0; row < 8; row++) {
    for (let col = -1; col <= 8; col++) {
      const cx = col * px + (row % 2) * px * 0.5 + px * 0.5;
      const cy = row * px + px * 0.5;
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalCompositeOperation = 'source-over';
  return c;
}

function buildPcbCanvas(base: string, trace: string): HTMLCanvasElement {
  const S = 512;
  const [c, g] = makeCanvas(S, S);
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  const r = rng(1234);
  g.strokeStyle = trace;
  g.lineCap = 'round';
  for (let i = 0; i < 260; i++) {
    g.lineWidth = 0.8 + r() * 1.2;
    g.globalAlpha = 0.25 + r() * 0.35;
    let x = r() * S;
    let y = r() * S;
    g.beginPath();
    g.moveTo(x, y);
    const segs = 2 + Math.floor(r() * 3);
    for (let k = 0; k < segs; k++) {
      if (r() > 0.5) x += 20 + r() * 90;
      else y += 20 + r() * 90;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 0.7;
  for (let i = 0; i < 220; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 1.4 + r() * 2.2;
    g.fillStyle = r() > 0.35 ? '#b89a55' : '#8d9096';
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = base;
    g.beginPath();
    g.arc(x, y, rad * 0.45, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 0.5;
  g.fillStyle = '#d7dbe0';
  for (let i = 0; i < 40; i++) {
    const x = r() * S;
    const y = r() * S;
    if (r() > 0.5) g.fillRect(x, y, 6 + r() * 16, 1.5);
    else g.fillRect(x, y, 1.5, 6 + r() * 16);
  }
  return c;
}

function drawBarcode(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
): void {
  const r = rng(seed);
  g.fillStyle = '#111';
  let cx = x;
  while (cx < x + w) {
    const bw = 1 + Math.floor(r() * 3);
    if (r() > 0.45) g.fillRect(cx, y, bw, h);
    cx += bw + 1;
  }
}

function buildNucMarkCanvas(fg: string, lw: number): HTMLCanvasElement {
  const [c, g] = makeCanvas(512, 512);
  const s = 512 * 0.3;
  g.save();
  g.translate(256, 512 * 0.4);
  g.scale(s, s);
  g.strokeStyle = fg;
  g.lineWidth = lw / s;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-0.62, 0.1);
  g.bezierCurveTo(-0.78, -0.35, -0.55, -0.95, 0, -0.95);
  g.bezierCurveTo(0.55, -0.95, 0.78, -0.35, 0.62, 0.1);
  g.bezierCurveTo(0.55, 0.3, 0.42, 0.38, 0.36, 0.52);
  g.lineTo(0.3, 0.82);
  g.lineTo(-0.3, 0.82);
  g.lineTo(-0.36, 0.52);
  g.bezierCurveTo(-0.42, 0.38, -0.55, 0.3, -0.62, 0.1);
  g.closePath();
  g.stroke();
  g.beginPath();
  g.ellipse(-0.27, -0.18, 0.17, 0.2, 0.15, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.ellipse(0.27, -0.18, 0.17, 0.2, -0.15, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(0, 0.06);
  g.lineTo(-0.09, 0.3);
  g.lineTo(0.09, 0.3);
  g.closePath();
  g.stroke();
  for (const x of [-0.15, 0, 0.15]) {
    g.beginPath();
    g.moveTo(x, 0.5);
    g.lineTo(x, 0.82);
    g.stroke();
  }
  g.restore();
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.font = '600 36px "Segoe UI", Arial, sans-serif';
  g.fillText('intel', 256 - 30, 512 * 0.83);
  g.font = '700 62px "Segoe UI", Arial, sans-serif';
  g.fillText('NUC', 256 + 52, 512 * 0.86);
  return c;
}

function makeSticker(
  upload: TextureUploader,
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
  opts: { metallic?: number; roughness?: number } = {},
): Material {
  const [c, g] = makeCanvas(w, h);
  draw(g, w, h);
  const tex = uploadCanvas(upload, c, { wrap: 'clamp-to-edge', maxAnisotropy: 16 });
  return new Material({
    id: `sticker_${texSeq}`,
    baseColor: hexColor(0xffffff),
    baseColorTexture: tex,
    metallic: opts.metallic ?? 0.0,
    roughness: opts.roughness ?? 0.5,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

export interface MaterialPalette {
  readonly chassis: Material;
  readonly lattice: Material;
  readonly frame: Material;
  readonly frameDark: Material;
  readonly psu: Material;
  readonly alu: Material;
  readonly aluDark: Material;
  readonly finDark: Material;
  readonly finAlu: Material;
  readonly copper: Material;
  readonly gold: Material;
  readonly chrome: Material;
  readonly steelBright: Material;
  readonly plastic: Material;
  readonly plasticGloss: Material;
  readonly fanBlade: Material;
  readonly frontPanel: Material;
  readonly rubber: Material;
  readonly cable: Material;
  readonly usbBlue: Material;
  readonly usbBlack: Material;
  readonly audioBlue: Material;
  readonly audioGreen: Material;
  readonly audioPink: Material;
  readonly ledWhite: Material;
  readonly pcb: Material;
  readonly pcbGreen: Material;
  readonly ic: Material;
  readonly socket: Material;
  readonly stickerIntel: Material;
  readonly stickerHDD: Material;
  readonly stickerSSD2: Material;
  readonly stickerFan: Material;
  readonly stickerPSU: Material;
  readonly stickerCPU: Material;
  readonly stickerRAM: Material;
  readonly stickerSSD: Material;
  readonly stickerGPU: Material;
  readonly stickerCore: Material;
  readonly markCover: Material;
  meshSheetMaterial(sizeX: number, sizeY: number, colorHex?: number, pitch?: number): Material;
}

export function createMaterials(upload: TextureUploader): MaterialPalette {
  const roughTex = uploadCanvas(upload, buildRoughNoiseCanvas(), {
    id: 'nuc_rough_noise',
    wrap: 'repeat',
    maxAnisotropy: 8,
    colorSpace: 'linear',
  });
  const hexTexDark = uploadCanvas(upload, buildHexMeshCanvas(0x282b31), {
    id: 'nuc_hex_mesh_dark',
    wrap: 'repeat',
    maxAnisotropy: 16,
  });
  const hexTexPsu = uploadCanvas(upload, buildHexMeshCanvas(0x2e3138), {
    id: 'nuc_hex_mesh_psu',
    wrap: 'repeat',
    maxAnisotropy: 16,
  });
  let mSeq = 1;
  const std = (
    color: number,
    metallic: number,
    roughness: number,
    extra: {
      rough?: boolean;
      poFactor?: number;
      poUnits?: number;
      emissive?: number;
      emissiveMul?: number;
    } = {},
  ): Material => {
    const em = extra.emissive !== undefined ? hexColor(extra.emissive) : undefined;
    const mul = extra.emissiveMul ?? 1;
    return new Material({
      id: `nuc_mat_${mSeq++}`,
      baseColor: hexColor(color),
      metallic,
      roughness,
      metallicRoughnessTexture: extra.rough ? roughTex : null,
      uvScale: extra.rough ? [3, 3] : [1, 1],
      polygonOffsetFactor: extra.poFactor,
      polygonOffsetUnits: extra.poUnits,
      emissiveColor: em ? new Color(em.r * mul, em.g * mul, em.b * mul, 1) : undefined,
    });
  };

  const pcbTex = uploadCanvas(upload, buildPcbCanvas('#0d1a22', '#1d3a4a'), {
    id: 'nuc_pcb_dark',
    wrap: 'clamp-to-edge',
    maxAnisotropy: 16,
  });
  const pcbGreenTex = uploadCanvas(upload, buildPcbCanvas('#0b2018', '#1c4a34'), {
    id: 'nuc_pcb_green',
    wrap: 'clamp-to-edge',
    maxAnisotropy: 16,
  });
  const markTex = uploadCanvas(upload, buildNucMarkCanvas('rgba(226,230,236,0.92)', 6), {
    id: 'nuc_mark_cover',
    wrap: 'clamp-to-edge',
    maxAnisotropy: 16,
  });

  return {
    chassis: std(0x2e3138, 0.55, 0.5, { rough: true }),
    lattice: std(0x25282e, 0.58, 0.54, { rough: true }),
    frame: std(0x202328, 0.6, 0.64, { rough: true, poFactor: 1.5, poUnits: 2 }),
    frameDark: std(0x1c1f23, 0.68, 0.5),
    psu: std(0x1b1d21, 0.62, 0.52, { rough: true }),
    alu: std(0x9a9ea4, 0.9, 0.55, { rough: true }),
    aluDark: std(0x24272c, 0.8, 0.48, { rough: true }),
    finDark: std(0x181a1e, 0.78, 0.46),
    finAlu: std(0x868b92, 0.92, 0.44),
    copper: std(0xc0763e, 1.0, 0.28),
    gold: std(0xdfb04f, 1.0, 0.26),
    chrome: std(0xd0d4da, 1.0, 0.2),
    steelBright: std(0x969ba2, 0.94, 0.34),
    plastic: std(0x15171b, 0.0, 0.76),
    plasticGloss: std(0x121417, 0.0, 0.48),
    fanBlade: std(0x101215, 0.0, 0.72),
    frontPanel: std(0x212429, 0.22, 0.55, { rough: true }),
    rubber: std(0x101012, 0.0, 0.9),
    cable: std(0x131519, 0.05, 0.55),
    usbBlue: std(0x1b5fbe, 0.1, 0.45),
    usbBlack: std(0x0c0d10, 0.1, 0.5),
    audioBlue: std(0x2a6fd0, 0.1, 0.5),
    audioGreen: std(0x2fae62, 0.1, 0.5),
    audioPink: std(0xd0507a, 0.1, 0.5),
    ledWhite: std(0x24282e, 0.0, 0.4, { emissive: 0xdfe9ff, emissiveMul: 1.5 }),
    pcb: new Material({
      id: 'nuc_pcb',
      baseColor: hexColor(0xffffff),
      baseColorTexture: pcbTex,
      metallic: 0.15,
      roughness: 0.55,
    }),
    pcbGreen: new Material({
      id: 'nuc_pcb_g',
      baseColor: hexColor(0xffffff),
      baseColorTexture: pcbGreenTex,
      metallic: 0.15,
      roughness: 0.55,
    }),
    ic: std(0x0e0f12, 0.2, 0.4),
    socket: std(0x1e2024, 0.3, 0.5),
    stickerIntel: makeSticker(upload, 256, 512, (g, w, h) => {
      g.fillStyle = '#c9ccd1';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#16181b';
      g.font = '700 36px "Segoe UI", Arial, sans-serif';
      g.fillText('intel', 16, 46);
      g.font = '600 15px "Segoe UI", Arial, sans-serif';
      g.fillText('NUC 13 Extreme Kit', 16, 74);
      g.font = '400 13px "Segoe UI", Arial, sans-serif';
      g.fillText('Raptor Canyon', 16, 96);
      g.fillText('NUC13RNGi9', 16, 114);
      g.fillText('13th Gen Intel Core', 16, 138);
      g.fillText('i9-13900K', 16, 156);
      drawBarcode(g, 16, 174, 224, 34, 11);
      drawBarcode(g, 16, 218, 224, 34, 23);
      g.font = '400 12px "Segoe UI", Arial, sans-serif';
      g.fillText('MODEL  NUC13RNGi9', 16, 276);
      g.strokeStyle = '#16181b';
      g.lineWidth = 2;
      g.strokeRect(16, 292, 112, 56);
      g.font = '700 22px "Segoe UI", Arial, sans-serif';
      g.fillText('FC  CE', 28, 330);
      drawBarcode(g, 16, 372, 224, 66, 31);
      g.font = '400 11px "Segoe UI", Arial, sans-serif';
      g.fillText('示意标签 · 非真实铭牌', 16, 470);
    }),
    stickerHDD: makeSticker(upload, 384, 256, (g, w, h) => {
      g.fillStyle = '#e7e9ec';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#16181b';
      g.font = '700 30px "Segoe UI", Arial, sans-serif';
      g.fillText('3.5" HDD  8TB', 18, 48);
      g.font = '400 18px "Segoe UI", Arial, sans-serif';
      g.fillText('SATA 6Gb/s · 7200 rpm (示意)', 18, 82);
      drawBarcode(g, 18, 104, 300, 44, 17);
      g.font = '400 15px "Segoe UI", Arial, sans-serif';
      g.fillText('硬盘位与型号均为示意', 18, 184);
      g.fillText('NUC 13 Extreme 仅提供安装位', 18, 208);
    }),
    stickerSSD2: makeSticker(upload, 384, 128, (g, w, h) => {
      g.fillStyle = '#1b1d20';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#e8ebef';
      g.font = '700 26px "Segoe UI", Arial, sans-serif';
      g.fillText('2.5" SATA SSD  2TB', 16, 42);
      g.font = '400 17px "Segoe UI", Arial, sans-serif';
      g.fillText('SATA 6Gb/s (示意)', 16, 72);
      drawBarcode(g, 16, 84, 240, 28, 41);
    }),
    stickerFan: makeSticker(upload, 256, 256, (g, w, h) => {
      g.fillStyle = '#d9dce0';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = '#16181b';
      g.lineWidth = 4;
      g.strokeRect(10, 10, w - 20, h - 20);
      g.fillStyle = '#16181b';
      g.textAlign = 'center';
      g.font = '700 30px "Segoe UI", Arial, sans-serif';
      g.fillText('120 mm', w / 2, 74);
      g.font = '600 20px "Segoe UI", Arial, sans-serif';
      g.fillText('DC 12V  0.60A', w / 2, 108);
      g.font = '400 16px "Segoe UI", Arial, sans-serif';
      g.fillText('FOXCONN', w / 2, 142);
      g.fillText('DC12025B12U', w / 2, 166);
      g.fillText('示意铭牌', w / 2, 206);
    }),
    stickerPSU: makeSticker(upload, 512, 384, (g, w, h) => {
      g.fillStyle = '#111214';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = '#d8dbe0';
      g.lineWidth = 3;
      g.strokeRect(14, 14, w - 28, h - 28);
      g.fillStyle = '#e6e9ee';
      g.font = '700 34px "Segoe UI", Arial, sans-serif';
      g.fillText('750W  SFX 12VO', 34, 70);
      g.font = '600 24px "Segoe UI", Arial, sans-serif';
      g.fillText('80 PLUS GOLD · FULL MODULAR', 34, 108);
      g.font = '400 18px "Segoe UI", Arial, sans-serif';
      g.fillText('AC INPUT 100-240V ~ 10A 50/60Hz', 34, 150);
      g.fillText('DC OUTPUT +12V 62.5A  750W', 34, 176);
      drawBarcode(g, 34, 204, 300, 40, 5);
      g.fillStyle = '#e0b23c';
      g.fillRect(34, 262, 96, 56);
      g.fillStyle = '#111214';
      g.font = '700 22px "Segoe UI", Arial, sans-serif';
      g.fillText('80+', 52, 298);
      g.fillStyle = '#e6e9ee';
      g.font = '400 16px "Segoe UI", Arial, sans-serif';
      g.fillText('规格依据 Intel 官方资料', 150, 290);
    }),
    stickerCPU: makeSticker(
      upload,
      256,
      256,
      (g, w, h) => {
        g.fillStyle = '#b9bcc1';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#1a1c1f';
        g.font = '700 26px "Segoe UI", Arial, sans-serif';
        g.textAlign = 'center';
        g.fillText('INTEL CORE', w / 2, 74);
        g.font = '700 34px "Segoe UI", Arial, sans-serif';
        g.fillText('i9-13900K', w / 2, 122);
        g.font = '400 18px "Segoe UI", Arial, sans-serif';
        g.fillText('13th Gen · LGA1700', w / 2, 156);
        g.fillText('SRL4B', w / 2, 186);
      },
      { metallic: 0.6, roughness: 0.4 },
    ),
    stickerRAM: makeSticker(upload, 256, 128, (g, w, h) => {
      g.fillStyle = '#e9ebee';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#17191c';
      g.font = '700 24px "Segoe UI", Arial, sans-serif';
      g.fillText('DDR5 SO-DIMM', 14, 40);
      g.font = '400 18px "Segoe UI", Arial, sans-serif';
      g.fillText('16GB 4800MT/s (示意)', 14, 72);
      drawBarcode(g, 14, 88, 200, 26, 3);
    }),
    stickerSSD: makeSticker(upload, 256, 128, (g, w, h) => {
      g.fillStyle = '#1b1d20';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#e8ebef';
      g.font = '700 24px "Segoe UI", Arial, sans-serif';
      g.fillText('M.2 2280 NVMe', 14, 40);
      g.font = '400 18px "Segoe UI", Arial, sans-serif';
      g.fillText('PCIe 4.0 x4 1TB (示意)', 14, 72);
      drawBarcode(g, 14, 88, 200, 26, 9);
    }),
    stickerGPU: makeSticker(
      upload,
      512,
      96,
      (g, w, h) => {
        g.fillStyle = '#17181b';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#cfd3d8';
        g.font = '700 34px "Segoe UI", Arial, sans-serif';
        g.fillText('3-SLOT · TRIPLE FAN', 20, 44);
        g.font = '400 20px "Segoe UI", Arial, sans-serif';
        g.fillText('独立显卡示意模型  313 mm', 20, 78);
      },
      { metallic: 0.2, roughness: 0.5 },
    ),
    stickerCore: makeSticker(upload, 256, 256, (g, w, h) => {
      g.fillStyle = '#0f62c9';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffffff';
      g.font = '700 30px "Segoe UI", Arial, sans-serif';
      g.textAlign = 'center';
      g.fillText('intel', w / 2, 70);
      g.font = '700 54px "Segoe UI", Arial, sans-serif';
      g.fillText('CORE', w / 2, 140);
      g.font = '700 40px "Segoe UI", Arial, sans-serif';
      g.fillText('i9', w / 2, 200);
    }),
    markCover: new Material({
      id: 'nuc_mark_cover_mat',
      baseColor: hexColor(0xffffff),
      baseColorTexture: markTex,
      alphaMode: 'blend',
      depthWrite: false,
      metallic: 0.2,
      roughness: 0.5,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    meshSheetMaterial(
      sizeX: number,
      sizeY: number,
      colorHex: number = 0x282b31,
      pitch: number = MESH_PITCH,
    ): Material {
      return new Material({
        id: `nuc_mesh_${mSeq++}`,
        baseColor: hexColor(0xffffff),
        baseColorTexture: colorHex === 0x282b31 ? hexTexDark : hexTexPsu,
        metallic: 0.55,
        roughness: 0.5,
        alphaMode: 'mask',
        alphaCutoff: 0.42,
        alphaToCoverage: true,
        doubleSided: true,
        uvScale: [sizeX / (8 * pitch), sizeY / (8 * pitch * 0.8660254)],
      });
    },
  };
}

/** Generate crisp repeating tile texture for the engineering mode floor grid (depth-tested). */
export function createEngineeringGridTexture(upload: TextureUploader): TextureHandle {
  const S = 256;
  const [c, g] = makeCanvas(S, S);
  g.fillStyle = '#1b1e24';
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(72, 84, 102, 0.38)';
  g.lineWidth = 2;
  for (let i = 1; i < 4; i++) {
    const p = (S * i) / 4;
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, S);
    g.stroke();
    g.beginPath();
    g.moveTo(0, p);
    g.lineTo(S, p);
    g.stroke();
  }
  g.strokeStyle = 'rgba(104, 120, 144, 0.62)';
  g.lineWidth = 3;
  g.strokeRect(0, 0, S, S);
  return uploadCanvas(upload, c, { id: 'nuc_eng_grid', wrap: 'repeat', maxAnisotropy: 16 });
}

/** Generate radial studio floor disc texture fading seamlessly into the background. */
export function createFloorPoolTexture(upload: TextureUploader): TextureHandle {
  const [c, g] = makeCanvas(512, 512);
  const grad = g.createRadialGradient(256, 256, 12, 256, 256, 256);
  grad.addColorStop(0, 'rgba(60, 64, 72, 0.96)');
  grad.addColorStop(0.32, 'rgba(30, 32, 38, 0.92)');
  grad.addColorStop(0.68, 'rgba(14, 15, 19, 0.80)');
  grad.addColorStop(1, 'rgba(11, 12, 14, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  return uploadCanvas(upload, c, { id: 'nuc_floor_pool', wrap: 'clamp-to-edge', maxAnisotropy: 8 });
}

/**
 * Generate a procedural linear equirectangular studio softbox HDR environment
 * for Seven Engine's Compute IBL / multi-scattering PBR pipeline (ADR-0092 / ADR-0094).
 */
export function createStudioHdrEnvironment(kind: 'product' | 'engineer'): HdrEnvironmentSource {
  const width = 256;
  const height = 128;
  const data = new Float32Array(width * height * 4);
  const isEng = kind === 'engineer';

  const baseR = isEng ? 0.14 : 0.05;
  const baseG = isEng ? 0.145 : 0.052;
  const baseB = isEng ? 0.155 : 0.058;

  const softbox = (
    dx: number,
    dy: number,
    dz: number,
    cx: number,
    cy: number,
    cz: number,
    widthCos: number,
    r: number,
    g: number,
    b: number,
  ): [number, number, number] => {
    const l = Math.hypot(cx, cy, cz);
    const dot = (dx * cx + dy * cy + dz * cz) / l;
    const t = Math.max(0, Math.min(1, (dot - widthCos) / (1 - widthCos)));
    const w = t * t * (3 - 2 * t);
    return [r * w, g * w, b * w];
  };

  for (let y = 0; y < height; y++) {
    const theta = ((y + 0.5) / height) * Math.PI;
    const sinT = Math.sin(theta);
    const dy = Math.cos(theta);
    for (let x = 0; x < width; x++) {
      const phi = ((x + 0.5) / width) * Math.PI * 2;
      const dx = -sinT * Math.cos(phi);
      const dz = -sinT * Math.sin(phi);

      let rr = baseR;
      let gg = baseG;
      let bb = baseB;

      // Overhead neutral studio strip
      const top = softbox(
        dx,
        dy,
        dz,
        0,
        1,
        0.15,
        0.72,
        isEng ? 2.6 : 3.2,
        isEng ? 2.65 : 3.25,
        isEng ? 2.75 : 3.4,
      );
      // Soft key box
      const key = softbox(
        dx,
        dy,
        dz,
        -0.78,
        0.34,
        0.52,
        0.74,
        isEng ? 2.0 : 2.8,
        isEng ? 1.98 : 2.72,
        isEng ? 1.92 : 2.6,
      );
      // Subtle cool rim strip
      const rim = softbox(
        dx,
        dy,
        dz,
        0.78,
        0.25,
        -0.58,
        0.76,
        isEng ? 1.7 : 2.1,
        isEng ? 1.82 : 2.25,
        isEng ? 2.0 : 2.6,
      );
      // Gentle rear/front bounce fill so dark anodized rear I/O stays legible
      const fill = softbox(
        dx,
        dy,
        dz,
        0.1,
        -0.05,
        0.98,
        0.5,
        isEng ? 1.15 : 0.78,
        isEng ? 1.16 : 0.8,
        isEng ? 1.2 : 0.84,
      );
      const rear = softbox(
        dx,
        dy,
        dz,
        0.0,
        0.1,
        -0.98,
        0.55,
        isEng ? 1.15 : 0.88,
        isEng ? 1.16 : 0.9,
        isEng ? 1.2 : 0.95,
      );

      rr += top[0] + key[0] + rim[0] + fill[0] + rear[0];
      gg += top[1] + key[1] + rim[1] + fill[1] + rear[1];
      bb += top[2] + key[2] + rim[2] + fill[2] + rear[2];

      const horizon = Math.exp(-dy * dy * 10) * (isEng ? 0.24 : 0.16);
      rr += horizon;
      gg += horizon * 1.01;
      bb += horizon * 1.03;

      const idx = (y * width + x) * 4;
      data[idx] = rr;
      data[idx + 1] = gg;
      data[idx + 2] = bb;
      data[idx + 3] = 1;
    }
  }
  return { width, height, data };
}
