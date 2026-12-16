import { Matrix4 } from '@ure/math';
import { createSpriteQuadGeometry } from '@ure/geometry';
import { Material, type ForwardRenderer, type MeshHandle } from '@ure/renderer-core';
import type { Piece } from './rider-art';

type Art =
  | Piece
  | {
      readonly url: string;
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
// Decode each cutout once. Canvas is only a staging buffer for texture upload.
// The renderer retains its own immutable image bytes for device restoration.
async function decode(piece: Art, density: number, soft: boolean) {
  if ('url' in piece) density = 1;
  const w = Math.ceil(piece.width * density);
  const h = Math.ceil(piece.height * density);
  const svg =
    'url' in piece
      ? ''
      : piece.svg.replace(
          '<svg ',
          '<svg width="' + w + '" height="' + h + '" preserveAspectRatio="none" ',
        );
  const image = new Image();
  const url =
    'url' in piece ? piece.url : URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    image.src = url;
    await image.decode();
    const sheet = document.createElement('canvas');
    sheet.width = w;
    sheet.height = h;
    const ctx = sheet.getContext('2d');
    if (!ctx) throw Error('无法读取分层原画');
    ctx.setTransform(1, 0, 0, -1, 0, h);
    if (soft) ctx.filter = 'blur(' + 1.35 * density + 'px)';
    ctx.drawImage(image, 0, 0);
    return { width: w, height: h, data: new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer) };
  } finally {
    if (svg) URL.revokeObjectURL(url);
  }
}

export class Sprite {
  readonly worldMatrix = new Matrix4();
  readonly material: Material;
  constructor(
    public mesh: MeshHandle,
    readonly art: Art,
    readonly renderOrder: number,
    id: string,
  ) {
    this.material = new Material({
      id,
      shadingModel: 'unlit',
      alphaMode: 'blend',
      depthTest: false,
      depthWrite: false,
    });
  }

  private originalU: number | undefined;
  crop(fraction: number) {
    this.originalU = this.material.uvScale[0] ?? 1;
    this.material.uvScale[0] = this.originalU * fraction;
  }
  restoreCrop() {
    if (this.originalU !== undefined) {
      this.material.uvScale[0] = this.originalU;
      this.originalU = undefined;
    }
  }
  // Artwork is y-down. Convert to the right-handed engine frame only here.
  put(x: number, y: number, angle = 0, sx = 1, sy = 1, px = 0, py = 0) {
    const { width: w, height: h } = this.art;
    const u = (this.art.x + w / 2 - px) * sx,
      v = (this.art.y + h / 2 - py) * sy;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    this.worldMatrix.set(
      c * w * sx,
      s * h * sy,
      0,
      x + c * u - s * v,
      -s * w * sx,
      c * h * sy,
      0,
      -y - s * u - c * v,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    );
  }
  span(x: number, y: number, endX: number, endY: number) {
    const dx = endX - x,
      dy = endY - y;
    this.put(x, y, Math.atan2(dy, dx), Math.hypot(dx, dy) / 100);
  }
  strip(x: number, y: number, w: number, h: number, tile: number, scroll: number) {
    this.material.uvScale[0] = w / tile;
    this.material.uvOffset[0] = (scroll % tile) / tile;
    this.put(x, y, 0, w / this.art.width, h / this.art.height);
  }
}

export class SpriteSheet {
  readonly items: Sprite[] = [];
  private readonly visible: Sprite[] = [];
  submit(first: number, skipStart: number, skipEnd: number, limit: number) {
    let count = 0;
    for (let i = first; i < limit; i++) {
      if (i >= skipStart && i < skipEnd) continue;
      const item = this.items[i];
      if (item && item.material.baseColor.a > 0) this.visible[count++] = item;
    }
    this.visible.length = count;
    return this.visible;
  }
  private readonly mesh: MeshHandle;
  private readonly pending = new Map<Art, Promise<void>>();
  constructor(
    private readonly renderer: ForwardRenderer,
    private readonly signal: AbortSignal,
    private readonly prefix: string,
    private readonly density: number,
    private readonly order = 0,
  ) {
    this.mesh =
      renderer.getMeshHandle('ride-quad') ??
      renderer.uploadMesh(createSpriteQuadGeometry({ id: 'ride-quad' }));
  }
  dynamic(id: string, width: number, height: number, data: Uint8Array) {
    const sprite = new Sprite(
      this.mesh,
      { url: '', x: 0, y: 0, width, height },
      this.order + this.items.length,
      id,
    );
    this.items.push(sprite);
    this.renderer.uploadTexture({
      id,
      width,
      height,
      data,
      generateMipmaps: false,
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
    });
    return sprite;
  }
  update(id: string, data: Uint8Array) {
    if (!this.renderer.updateTexture(id, data)) throw Error('动态纹理缺失 ' + id);
  }
  add = (piece: Art, repeat = false): Sprite => {
    const shared = this.items.find((item) => item.art === piece);
    const id = shared?.material.id ?? this.prefix + '-' + this.items.length;
    const sprite = new Sprite(this.mesh, piece, this.order + this.items.length, id);
    this.items.push(sprite);
    if (shared) return sprite;
    const density = Math.min(this.density, 2048 / piece.width, piece.width >= 480 ? 1.5 : 3);
    this.pending.set(
      piece,
      decode(piece, density, this.prefix === 'city' && !repeat).then((image) => {
        this.signal.throwIfAborted();
        this.renderer.uploadTexture({
          id,
          ...image,
          wrapS: repeat ? 'repeat' : 'clamp-to-edge',
          wrapT: 'clamp-to-edge',
          minFilter: 'linear-mipmap-linear',
          generateMipmaps: true,
        });
      }),
    );
    return sprite;
  };
  async load() {
    await Promise.all(this.pending.values());
    this.pending.clear();
    this.refresh();
  }
  refresh() {
    const mesh = this.renderer.getMeshHandle(this.mesh.id);
    if (!mesh) throw Error('缺少角色网格');
    for (const item of this.items) {
      const texture = this.renderer.getTextureHandle(item.material.id);
      if (!texture) throw Error('缺少分层纹理 ' + item.material.id);
      item.mesh = mesh;
      item.material.baseColorTexture = texture;
    }
  }
}
