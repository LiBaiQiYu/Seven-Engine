import type { ViewportMetrics } from '@ure/core';
import type { Matrix4 } from '@ure/math';

/**
 * Minimal structural 2D canvas context subset for DOM-free testing and browser Canvas2D rendering
 * (ADR-0132). Zero references to `window`, `document`, or `HTMLCanvasElement`.
 */
export interface HudCanvas2DContext {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: 'left' | 'center' | 'right';
  textBaseline: 'top' | 'middle' | 'alphabetic' | 'bottom';
  globalAlpha: number;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  fill(): void;
  stroke(): void;
}

export interface WorldBarInput {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly value: number;
  readonly maxValue: number;
  readonly secondaryValue?: number | undefined;
  readonly secondaryMaxValue?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly color?: string | undefined;
  readonly secondaryColor?: string | undefined;
  readonly segmentStep?: number | undefined;
  readonly badge?: string | undefined;
  readonly label?: string | undefined;
  readonly visible?: boolean | undefined;
}

export interface ProjectedWorldBar {
  readonly id: string;
  readonly screenX: number;
  readonly screenY: number;
  readonly depth: number;
  readonly width: number;
  readonly height: number;
  readonly fillRatio: number;
  readonly trailRatio: number;
  readonly secondaryRatio: number;
  readonly segmentCount: number;
  readonly color: string;
  readonly secondaryColor: string;
  readonly badge?: string | undefined;
  readonly label?: string | undefined;
}

export interface FloatingTextSpawn {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly text: string;
  readonly color?: string | undefined;
  readonly lifetime?: number | undefined;
  readonly velocityX?: number | undefined;
  readonly velocityY?: number | undefined;
  readonly critical?: boolean | undefined;
}

export interface ProjectedFloatingText {
  readonly screenX: number;
  readonly screenY: number;
  readonly depth: number;
  readonly text: string;
  readonly color: string;
  readonly alpha: number;
  readonly scale: number;
  readonly critical: boolean;
}

export interface WorldHudOptions {
  /** Maximum pooled floating combat text entries (default `64`). */
  readonly maxFloatingTexts?: number | undefined;
  /** Fraction of max bar width decayed per second on the white damage trail (default `0.42`). */
  readonly trailDecayPerSec?: number | undefined;
}

interface FloatingSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  age: number;
  lifetime: number;
  text: string;
  color: string;
  critical: boolean;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function projectWorldPoint(
  vp: Float32Array,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
): { sx: number; sy: number; ndcZ: number } | null {
  const cx = (vp[0] ?? 0) * x + (vp[4] ?? 0) * y + (vp[8] ?? 0) * z + (vp[12] ?? 0);
  const cy = (vp[1] ?? 0) * x + (vp[5] ?? 0) * y + (vp[9] ?? 0) * z + (vp[13] ?? 0);
  const cz = (vp[2] ?? 0) * x + (vp[6] ?? 0) * y + (vp[10] ?? 0) * z + (vp[14] ?? 0);
  const cw = (vp[3] ?? 0) * x + (vp[7] ?? 0) * y + (vp[11] ?? 0) * z + (vp[15] ?? 0);
  if (cw <= 1e-5) return null;
  const invW = 1 / cw;
  const ndcX = cx * invW;
  const ndcY = cy * invW;
  const ndcZ = cz * invW;
  if (ndcZ < -1 || ndcZ > 1 || ndcX < -1.15 || ndcX > 1.15 || ndcY < -1.15 || ndcY > 1.15) {
    return null;
  }
  return {
    sx: (ndcX * 0.5 + 0.5) * width,
    sy: (0.5 - ndcY * 0.5) * height,
    ndcZ,
  };
}

/**
 * Headless, pooled world-space healthbar & floating combat text controller (ADR-0132).
 * Handles fog-of-war culling, delayed white damage trails, depth sorting, and ring-buffered popups.
 */
export class WorldHudController {
  private readonly slots: FloatingSlot[];
  private readonly trailRatios = new Map<string, number>();
  private readonly seenIds = new Set<string>();
  private readonly trailDecay: number;
  private nextSlot = 0;

  public constructor(options: WorldHudOptions = {}) {
    const cap = Math.max(1, Math.floor(options.maxFloatingTexts ?? 64));
    this.trailDecay = Math.max(0.01, options.trailDecayPerSec ?? 0.42);
    this.slots = Array.from({ length: cap }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      age: 0,
      lifetime: 1,
      text: '',
      color: '#ffffff',
      critical: false,
    }));
  }

  public get activeFloatingCount(): number {
    let n = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]?.active) n++;
    }
    return n;
  }

  public spawnFloatingText(spawn: FloatingTextSpawn): void {
    const slot = this.slots[this.nextSlot];
    this.nextSlot = (this.nextSlot + 1) % this.slots.length;
    if (!slot) return;
    slot.active = true;
    slot.x = spawn.x;
    slot.y = spawn.y;
    slot.z = spawn.z;
    slot.vx = spawn.velocityX ?? 0;
    slot.vy = spawn.velocityY ?? (spawn.critical ? -56 : -40);
    slot.age = 0;
    slot.lifetime = Math.max(0.05, spawn.lifetime ?? (spawn.critical ? 1.15 : 0.9));
    slot.text = spawn.text;
    slot.color = spawn.color ?? '#f8fafc';
    slot.critical = Boolean(spawn.critical);
  }

  public update(dt: number): void {
    const safeDt = Math.max(0, dt);
    if (safeDt <= 0) return;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s || !s.active) continue;
      s.age += safeDt;
      if (s.age >= s.lifetime) s.active = false;
    }
  }

  public projectBars(
    viewProjection: Matrix4,
    viewport: ViewportMetrics,
    inputs: readonly WorldBarInput[],
    dt: number,
    out: ProjectedWorldBar[] = [],
  ): ProjectedWorldBar[] {
    out.length = 0;
    this.seenIds.clear();
    const safeDt = Math.max(0, dt);
    const vp = viewProjection.elements;

    for (let i = 0; i < inputs.length; i++) {
      const item = inputs[i];
      if (!item) continue;
      this.seenIds.add(item.id);
      const maxV = Math.max(1e-6, item.maxValue);
      const fillRatio = clamp01(item.value / maxV);
      const prevTrail = this.trailRatios.get(item.id) ?? fillRatio;
      const nextTrail =
        prevTrail > fillRatio
          ? Math.max(fillRatio, prevTrail - this.trailDecay * safeDt)
          : fillRatio;
      this.trailRatios.set(item.id, nextTrail);

      if (item.visible === false) continue;
      const proj = projectWorldPoint(
        vp,
        item.x,
        item.y,
        item.z,
        viewport.logicalWidth,
        viewport.logicalHeight,
      );
      if (!proj) continue;

      const secondaryMax = item.secondaryMaxValue ?? 0;
      const secondaryRatio =
        item.secondaryValue !== undefined && secondaryMax > 1e-6
          ? clamp01(item.secondaryValue / secondaryMax)
          : 0;
      const segmentCount =
        item.segmentStep && item.segmentStep > 0 ? Math.floor(maxV / item.segmentStep) : 0;

      out.push({
        id: item.id,
        screenX: proj.sx,
        screenY: proj.sy,
        depth: proj.ndcZ,
        width: item.width ?? 64,
        height: item.height ?? 7,
        fillRatio,
        trailRatio: nextTrail,
        secondaryRatio,
        segmentCount: Math.min(20, Math.max(0, segmentCount)),
        color: item.color ?? '#22c55e',
        secondaryColor: item.secondaryColor ?? '#3b82f6',
        badge: item.badge,
        label: item.label,
      });
    }

    // Prune stale trail entries for despawned entities.
    for (const id of this.trailRatios.keys()) {
      if (!this.seenIds.has(id)) this.trailRatios.delete(id);
    }

    // Sort back-to-front so closer units draw on top.
    out.sort((a, b) => b.depth - a.depth);
    return out;
  }

  public projectFloatingTexts(
    viewProjection: Matrix4,
    viewport: ViewportMetrics,
    out: ProjectedFloatingText[] = [],
  ): ProjectedFloatingText[] {
    out.length = 0;
    const vp = viewProjection.elements;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s || !s.active) continue;
      const proj = projectWorldPoint(
        vp,
        s.x,
        s.y,
        s.z,
        viewport.logicalWidth,
        viewport.logicalHeight,
      );
      if (!proj) continue;
      const t = clamp01(s.age / s.lifetime);
      const easeOut = 1 - (1 - t) * (1 - t);
      out.push({
        screenX: proj.sx + s.vx * easeOut,
        screenY: proj.sy + s.vy * easeOut,
        depth: proj.ndcZ,
        text: s.text,
        color: s.color,
        alpha: t < 0.65 ? 1 : clamp01(1 - (t - 0.65) / 0.35),
        scale: s.critical ? 1.25 - 0.15 * easeOut : 1,
        critical: s.critical,
      });
    }
    out.sort((a, b) => b.depth - a.depth);
    return out;
  }

  public reset(): void {
    for (const s of this.slots) s.active = false;
    this.trailRatios.clear();
    this.nextSlot = 0;
  }
}

/** Render projected world bars and floating text onto a DPR-scaled Canvas2D context. */
export function drawWorldHudToCanvas2D(
  ctx: HudCanvas2DContext,
  viewport: ViewportMetrics,
  bars: readonly ProjectedWorldBar[],
  texts: readonly ProjectedFloatingText[],
): void {
  const dpr = Math.max(1, viewport.effectiveDpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewport.logicalWidth, viewport.logicalHeight);

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (!b) continue;
    const x = b.screenX - b.width * 0.5;
    const y = b.screenY - b.height * 0.5;
    const totalH = b.secondaryRatio > 0 ? b.height + 4 : b.height;

    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(8, 12, 20, 0.82)';
    ctx.fillRect(x - 1, y - 1, b.width + 2, totalH + 2);

    if (b.trailRatio > b.fillRatio) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(x, y, b.width * b.trailRatio, b.height);
    }
    ctx.fillStyle = b.color;
    ctx.fillRect(x, y, b.width * b.fillRatio, b.height);

    if (b.segmentCount > 1) {
      ctx.fillStyle = 'rgba(8, 12, 20, 0.72)';
      const step = b.width / b.segmentCount;
      for (let s = 1; s < b.segmentCount; s++) {
        ctx.fillRect(x + s * step, y, 1, b.height);
      }
    }

    if (b.secondaryRatio > 0) {
      ctx.fillStyle = b.secondaryColor;
      ctx.fillRect(x, y + b.height + 1, b.width * b.secondaryRatio, 2);
    }

    if (b.badge) {
      ctx.fillStyle = 'rgba(12, 18, 30, 0.92)';
      ctx.fillRect(x - 16, y - 1, 14, totalH + 2);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.badge, x - 9, y + totalH * 0.5);
    }

    if (b.label) {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(b.label, b.screenX, y - 2);
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    if (!t) continue;
    ctx.globalAlpha = t.alpha;
    const px = Math.round((t.critical ? 15 : 12) * t.scale);
    ctx.font = `${t.critical ? 'bold ' : ''}${px}px sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8, 12, 20, 0.85)';
    ctx.strokeText(t.text, t.screenX, t.screenY);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.screenX, t.screenY);
  }
  ctx.globalAlpha = 1;
}
