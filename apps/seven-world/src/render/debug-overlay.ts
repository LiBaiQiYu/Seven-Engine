import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';

export type DebugOverlayMode = 'vision' | 'elevation' | 'navgrid' | 'brush' | 'none';

/** Zero-allocation RGBA8 worldOverlay texture controller for Seven World M0 tactical views. */
export class DebugOverlayController {
  public readonly width: number;
  public readonly height: number;
  private readonly pixels: Uint8Array;
  private readonly textureHandle: TextureHandle;
  private mode: DebugOverlayMode = 'vision';
  private lastVisionVersion = -1;
  private lastNavVersion = -1;
  private dirty = true;

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly map: CompiledMap,
  ) {
    this.width = map.viewshed.gridWidth;
    this.height = map.viewshed.gridHeight;
    this.pixels = new Uint8Array(this.width * this.height * 4);
    this.textureHandle = renderer.uploadTexture({
      id: 'sw.debug.worldOverlay',
      width: this.width,
      height: this.height,
      format: 'rgba8',
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data: this.pixels,
    });
    this.syncWorldOverlayConfig();
  }

  public getMode(): DebugOverlayMode {
    return this.mode;
  }

  public setMode(mode: DebugOverlayMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.dirty = true;
    this.syncWorldOverlayConfig();
  }

  public update(visionVersion: number, navVersion: number): void {
    if (this.mode === 'none') return;
    if (
      !this.dirty &&
      this.mode === 'vision' &&
      visionVersion === this.lastVisionVersion
    ) {
      return;
    }
    if (!this.dirty && this.mode === 'navgrid' && navVersion === this.lastNavVersion) {
      return;
    }
    if (!this.dirty && (this.mode === 'elevation' || this.mode === 'brush')) {
      return;
    }

    this.bakePixels();
    this.renderer.updateTexture(this.textureHandle.id, this.pixels);
    this.lastVisionVersion = visionVersion;
    this.lastNavVersion = navVersion;
    this.dirty = false;
  }

  private syncWorldOverlayConfig(): void {
    const ov = this.renderer.environment.worldOverlay;
    const hm = this.map.heightmap;
    ov.texture = this.textureHandle;
    ov.minX = hm.originX;
    ov.minZ = hm.originZ;
    ov.sizeX = hm.worldWidth;
    ov.sizeZ = hm.worldDepth;
    ov.enabled = this.mode !== 'none';

    if (this.mode === 'vision') {
      ov.minBrightness = 0.4;
      ov.desaturation = 0.55;
      Object.assign(ov.unseenTint, { r: 0.04, g: 0.07, b: 0.13, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.18, g: 0.55, b: 0.25, a: 1 });
      Object.assign(ov.accentColor, { r: 0.72, g: 0.58, b: 0.14, a: 1 });
    } else if (this.mode === 'elevation') {
      ov.minBrightness = 0.85;
      ov.desaturation = 0.0;
      Object.assign(ov.unseenTint, { r: 0, g: 0, b: 0, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.35, g: 0.52, b: 0.85, a: 1 });
      Object.assign(ov.accentColor, { r: 0.1, g: 0.65, b: 0.88, a: 1 });
    } else if (this.mode === 'navgrid') {
      ov.minBrightness = 0.45;
      ov.desaturation = 0.4;
      Object.assign(ov.unseenTint, { r: 0.55, g: 0.08, b: 0.12, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.12, g: 0.65, b: 0.85, a: 1 });
      Object.assign(ov.accentColor, { r: 0.9, g: 0.2, b: 0.25, a: 1 });
    } else if (this.mode === 'brush') {
      ov.minBrightness = 0.7;
      ov.desaturation = 0.15;
      Object.assign(ov.unseenTint, { r: 0, g: 0, b: 0, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.18, g: 0.85, b: 0.35, a: 1 });
      Object.assign(ov.accentColor, { r: 0, g: 0, b: 0, a: 1 });
    }
  }

  private bakePixels(): void {
    const map = this.map;
    const hm = map.heightmap;
    const w = this.width;
    const h = this.height;
    const cellX = hm.worldWidth / w;
    const cellZ = hm.worldDepth / h;
    const vis = map.viewshed.visibility;
    const out = this.pixels;

    for (let gz = 0; gz < h; gz++) {
      const wz = hm.originZ + (gz + 0.5) * cellZ;
      const row = gz * w;
      for (let gx = 0; gx < w; gx++) {
        const wx = hm.originX + (gx + 0.5) * cellX;
        const idx = row + gx;
        const o = idx * 4;

        let r = 255;
        let g = 0;
        let b = 0;

        if (this.mode === 'vision') {
          const v = Math.max(0, Math.min(1, vis[idx] ?? 0));
          r = Math.round(v * 255);
          if (v > 0.25 && map.getBrushAt(wx, wz)) g = 110;
          for (const anchor of map.blueprint.objectiveAnchors) {
            const dist = Math.hypot(wx - anchor.x, wz - anchor.z);
            if (dist <= anchor.radius) b = Math.max(b, 140);
          }
        } else if (this.mode === 'elevation') {
          const zone = map.getZoneAt(wx, wz);
          r = 255;
          if (zone === 'highground') g = 190;
          else if (zone === 'bridge') g = 100;
          else if (zone === 'river') b = 180;
          else if (zone === 'void') r = 135;
        } else if (this.mode === 'navgrid') {
          const walkable = map.isWalkable(wx, wz);
          const zone = map.getZoneAt(wx, wz);
          if (!walkable) {
            r = 45;
            b = 220;
          } else if (zone === 'river') {
            r = 235;
            g = 175;
          } else {
            r = 255;
          }
        } else if (this.mode === 'brush') {
          r = 240;
          if (map.getBrushAt(wx, wz)) g = 255;
        }

        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
      }
    }
  }
}
