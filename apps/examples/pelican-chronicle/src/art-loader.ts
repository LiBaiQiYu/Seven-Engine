import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';

export interface ChronicleArtTextures {
  readonly era1Bg: TextureHandle;
  readonly era2Bg: TextureHandle;
  readonly era1Pelican: TextureHandle;
  readonly era2Pelican: TextureHandle;
  readonly era2Clouds: TextureHandle;
  readonly era2Reeds: TextureHandle;
  readonly roadTex: TextureHandle;
}

async function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load artwork: ${url}`));
    img.src = url;
  });
}

function flipVerticalRgba(src: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    const srcOff = (h - 1 - y) * rowBytes;
    const dstOff = y * rowBytes;
    out.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return out;
}

async function loadArtworkTexture(
  renderer: ForwardRenderer,
  id: string,
  url: string,
  maxSize: number,
  options: { keyWhiteBg?: boolean; wheelCutoutY?: number; wrapRepeatX?: boolean } = {},
): Promise<TextureHandle> {
  const img = await decodeImage(url);
  const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(2, Math.round(img.naturalWidth * scale));
  const h = Math.max(2, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  const mirrorSeamless = Boolean(options.wrapRepeatX && !options.keyWhiteBg);
  const outW = mirrorSeamless ? w * 2 : w;
  canvas.width = outW;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for artwork upload');
  ctx.drawImage(img, 0, 0, w, h);
  if (mirrorSeamless) {
    // Mirror horizontally onto the right half so UV repeat scrolling is 100% seamless!
    ctx.save();
    ctx.translate(outW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();
  }
  const imgData = ctx.getImageData(0, 0, outW, h);
  const pixels = imgData.data;

  if (options.keyWhiteBg) {
    // 1. Border flood-fill removes pure white exterior while preserving interior white feathers.
    const total = w * h;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const isExteriorWhite = (idx: number): boolean => {
      const o = idx * 4;
      const r = pixels[o] ?? 0;
      const g = pixels[o + 1] ?? 0;
      const b = pixels[o + 2] ?? 0;
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      return minC >= 224 && maxC - minC <= 26;
    };

    const enqueue = (idx: number): void => {
      if (visited[idx] || !isExteriorWhite(idx)) return;
      visited[idx] = 1;
      queue[tail++] = idx;
    };

    for (let x = 0; x < w; x++) {
      enqueue(x);
      enqueue((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      enqueue(y * w);
      enqueue(y * w + (w - 1));
    }

    while (head < tail) {
      const idx = queue[head++] ?? 0;
      pixels[idx * 4 + 3] = 0;
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) enqueue(idx - 1);
      if (x < w - 1) enqueue(idx + 1);
      if (y > 0) enqueue(idx - w);
      if (y < h - 1) enqueue(idx + w);
    }

    // 2. Key out pure white enclosed cutouts inside lower bicycle frame & spoke wheel region.
    const cutoutStartY = Math.round(h * (options.wheelCutoutY ?? 0.58));
    for (let y = cutoutStartY; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const o = idx * 4;
        if ((pixels[o + 3] ?? 0) === 0) continue;
        const r = pixels[o] ?? 0;
        const g = pixels[o + 1] ?? 0;
        const b = pixels[o + 2] ?? 0;
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        if (minC >= 238 && maxC - minC <= 14) {
          pixels[o + 3] = 0;
        }
      }
    }

    // 3. Soften 1-pixel fringe adjacent to transparent pixels for crisp anti-aliased silhouettes.
    const alphaCopy = new Uint8Array(total);
    for (let i = 0; i < total; i++) alphaCopy[i] = pixels[i * 4 + 3] ?? 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (alphaCopy[idx] === 0) continue;
        const touchesBg =
          alphaCopy[idx - 1] === 0 ||
          alphaCopy[idx + 1] === 0 ||
          alphaCopy[idx - w] === 0 ||
          alphaCopy[idx + w] === 0;
        if (!touchesBg) continue;
        const o = idx * 4;
        const luma = ((pixels[o] ?? 0) + (pixels[o + 1] ?? 0) + (pixels[o + 2] ?? 0)) / 3;
        if (luma > 205) {
          pixels[o + 3] = Math.round(((255 - luma) / 50) * 180);
        }
      }
    }
  }

  return renderer.uploadTexture({
    id,
    width: outW,
    height: h,
    data: flipVerticalRgba(pixels, outW, h),
    wrapS: options.wrapRepeatX ? 'repeat' : 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: !options.keyWhiteBg,
  });
}

function buildInkCloudStrip(renderer: ForwardRenderer): TextureHandle {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.clearRect(0, 0, w, h);

  // Soft wispy ink-scroll cloud wisps fully inside vertical margins (zero box clipping!)
  const puffs = [
    [130, 128, 105, 32],
    [220, 114, 85, 26],
    [470, 146, 115, 34],
    [575, 134, 82, 24],
    [810, 122, 108, 30],
    [905, 136, 78, 24],
  ] as const;
  for (const [cx, cy, rx, ry] of puffs) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1.0);
    grad.addColorStop(0, 'rgba(255, 249, 232, 0.56)');
    grad.addColorStop(0.55, 'rgba(246, 232, 200, 0.24)');
    grad.addColorStop(1, 'rgba(246, 232, 200, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(205, 166, 98, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx - rx * 0.65, cy + ry * 0.12);
    ctx.bezierCurveTo(
      cx - rx * 0.2,
      cy - ry * 0.45,
      cx + rx * 0.25,
      cy - ry * 0.42,
      cx + rx * 0.68,
      cy + ry * 0.16,
    );
    ctx.stroke();
  }

  const data = ctx.getImageData(0, 0, w, h).data;
  return renderer.uploadTexture({
    id: 'pelican:era2-clouds',
    width: w,
    height: h,
    data: flipVerticalRgba(data, w, h),
    wrapS: 'repeat',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  });
}

function buildInkReedStrip(renderer: ForwardRenderer): TextureHandle {
  const w = 512;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.clearRect(0, 0, w, h);

  // Crisp paper-cut foreground reeds & hanging vermilion lanterns for true 2.5D depth overlap
  for (let i = 0; i < 24; i++) {
    const bx = i * 22 + 8;
    const bh = 42 + ((i * 29) % 68);
    const lean = ((i % 3) - 1) * 14;
    ctx.strokeStyle = i % 2 === 0 ? '#123836' : '#1E4D45';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(bx, h);
    ctx.quadraticCurveTo(bx + lean * 0.5, h - bh * 0.6, bx + lean, h - bh);
    ctx.stroke();

    // Ink reed leaf
    ctx.fillStyle = '#255D52';
    ctx.beginPath();
    ctx.ellipse(bx + lean, h - bh, 3.5, 9, lean * 0.02, 0, Math.PI * 2);
    ctx.fill();
  }

  const data = ctx.getImageData(0, 0, w, h).data;
  return renderer.uploadTexture({
    id: 'pelican:era2-reeds',
    width: w,
    height: h,
    data: flipVerticalRgba(data, w, h),
    wrapS: 'repeat',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  });
}

function buildRoadTexture(renderer: ForwardRenderer): TextureHandle {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  ctx.fillStyle = '#333A46';
  ctx.fillRect(0, 0, w, h);

  // Subtle asphalt grain + lane markings
  for (let i = 0; i < 1600; i++) {
    const x = (i * 73) % w;
    const y = (i * 137) % h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = 'rgba(255, 224, 130, 0.85)';
  ctx.fillRect(16, h * 0.47, 92, 12);
  ctx.fillRect(148, h * 0.47, 92, 12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fillRect(0, 14, w, 6);
  ctx.fillRect(0, h - 20, w, 6);

  const data = ctx.getImageData(0, 0, w, h).data;
  return renderer.uploadTexture({
    id: 'pelican:road-tex',
    width: w,
    height: h,
    data: flipVerticalRgba(data, w, h),
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
  });
}

export async function loadChronicleArtTextures(
  renderer: ForwardRenderer,
): Promise<ChronicleArtTextures> {
  const [era1Bg, era2Bg, era1Pelican, era2Pelican] = await Promise.all([
    loadArtworkTexture(renderer, 'pelican:era1-bg', '/art/era1-prehistoric-bg.jpg', 1024, {
      wrapRepeatX: true,
    }),
    loadArtworkTexture(renderer, 'pelican:era2-bg', '/art/era2-ink-scroll-bg.jpg', 1024, {
      wrapRepeatX: true,
    }),
    loadArtworkTexture(renderer, 'pelican:era1-sprite', '/art/era1-pelican-sprite.jpg', 768, {
      keyWhiteBg: true,
      wheelCutoutY: 0.62,
    }),
    loadArtworkTexture(renderer, 'pelican:era2-sprite', '/art/era2-pelican-sprite.jpg', 768, {
      keyWhiteBg: true,
      wheelCutoutY: 0.56,
    }),
  ]);

  return {
    era1Bg,
    era2Bg,
    era1Pelican,
    era2Pelican,
    era2Clouds: buildInkCloudStrip(renderer),
    era2Reeds: buildInkReedStrip(renderer),
    roadTex: buildRoadTexture(renderer),
  };
}
