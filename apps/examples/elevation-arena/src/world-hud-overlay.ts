import type { PerspectiveCamera } from '@ure/camera';
import type { ViewportMetrics } from '@ure/core';
import { Vector3, clamp } from '@ure/math';
import type {
  CombatDamageKind,
  CombatFeedbackEvent,
  EnemyHudSnapshot,
  WardHudSnapshot,
} from './arena-entities';

interface FloatingCombatText {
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

export interface HeroHudSnapshot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly mana: number;
  readonly maxMana: number;
  readonly level: number;
  readonly statusTag: string;
}

const MAX_POPUPS = 48;

function kindToFillStyle(kind: CombatDamageKind): string {
  if (kind === 'fire') return '#ff9b42';
  if (kind === 'ice') return '#7de8ff';
  if (kind === 'lightning') return '#b8f0ff';
  if (kind === 'void') return '#d48aff';
  if (kind === 'buff') return '#4ade80';
  return '#f8fafc';
}

/**
 * DPR-sharp, zero-DOM-churn World-Space Overhead Healthbars & Floating Combat Text overlay (ADR-0027):
 * - Projects 3D unit anchor positions via `@ure/camera` `worldToScreen` onto a transparent overlay canvas
 * - Dota 2 segmented 250-HP tick marks + delayed white damage trail + Hero Mana bar & Level badge
 * - Fog-of-War synced: enemy healthbars vanish automatically whenever occluded behind cliffs or forest trees
 */
export class WorldHudOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly popups: FloatingCombatText[];
  private readonly scratchWorld = new Vector3();
  private readonly scratchScreen = new Vector3();
  private nextPopupIdx = 0;
  private heroTrailHp = 1200;

  public constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.popups = Array.from({ length: MAX_POPUPS }, () => ({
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

  public spawnCombatText(ev: CombatFeedbackEvent): void {
    const slot = this.popups[this.nextPopupIdx];
    this.nextPopupIdx = (this.nextPopupIdx + 1) % MAX_POPUPS;
    if (!slot) return;
    const spread = ((this.nextPopupIdx * 37) % 11) / 10 - 0.5;
    slot.active = true;
    slot.x = ev.x + spread * 0.35;
    slot.y = ev.y;
    slot.z = ev.z;
    slot.vx = spread * 26;
    slot.vy = ev.critical ? -56 : -44;
    slot.age = 0;
    slot.lifetime = ev.critical ? 1.15 : 0.92;
    slot.text = ev.text;
    slot.color = kindToFillStyle(ev.kind);
    slot.critical = Boolean(ev.critical);
  }

  public update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    for (let i = 0; i < MAX_POPUPS; i++) {
      const p = this.popups[i];
      if (!p || !p.active) continue;
      p.age += safeDt;
      if (p.age >= p.lifetime) {
        p.active = false;
      }
    }
  }

  public render(
    camera: PerspectiveCamera,
    viewport: ViewportMetrics,
    hero: HeroHudSnapshot,
    enemies: readonly EnemyHudSnapshot[],
    wards: readonly WardHudSnapshot[],
    selectedEnemyName: string | null,
    dt: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const dpr = Math.max(1, viewport.effectiveDpr);
    const pw = Math.max(1, Math.round(viewport.logicalWidth * dpr));
    const ph = Math.max(1, Math.round(viewport.logicalHeight * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.logicalWidth, viewport.logicalHeight);

    if (this.heroTrailHp > hero.hp) {
      this.heroTrailHp = Math.max(hero.hp, this.heroTrailHp - 260 * dt);
    } else {
      this.heroTrailHp = hero.hp;
    }

    // 1. Ward mini golden duration bars
    for (let i = 0; i < wards.length; i++) {
      const w = wards[i];
      if (!w) continue;
      if (!this.project(camera, viewport, w.x, w.y + 1.82, w.z)) continue;
      const sx = this.scratchScreen.x;
      const sy = this.scratchScreen.y;
      const barW = 36;
      const barH = 4;
      const frac = clamp(w.remaining / Math.max(1, w.maxDuration), 0, 1);
      ctx.fillStyle = 'rgba(7, 11, 20, 0.78)';
      ctx.fillRect(sx - barW * 0.5 - 1, sy - 1, barW + 2, barH + 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(sx - barW * 0.5, sy, barW * frac, barH);
    }

    // 2. Visible Enemy segmented HP bars (strictly Fog-of-War culled!)
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || !e.visible) continue;
      if (!this.project(camera, viewport, e.x, e.y + 2.15, e.z)) continue;
      const sx = this.scratchScreen.x;
      const sy = this.scratchScreen.y;
      const isSelected = selectedEnemyName === e.name;
      this.drawUnitBar(ctx, sx, sy, {
        width: isSelected ? 78 : 68,
        hp: e.hp,
        maxHp: e.maxHp,
        trailHp: e.trailHp,
        hpColorTop: '#ff5266',
        hpColorBottom: '#b91c1c',
        manaRatio: null,
        level: null,
        label: isSelected ? e.name : e.trapped ? '引力束缚' : '',
        labelColor: e.trapped ? '#d8b4fe' : '#fecdd3',
      });
    }

    // 3. Hero segmented HP + Mana bar + Level badge
    if (this.project(camera, viewport, hero.x, hero.y + 2.45, hero.z)) {
      this.drawUnitBar(ctx, this.scratchScreen.x, this.scratchScreen.y, {
        width: 84,
        hp: hero.hp,
        maxHp: hero.maxHp,
        trailHp: this.heroTrailHp,
        hpColorTop: '#4ade80',
        hpColorBottom: '#15803d',
        manaRatio: clamp(hero.mana / Math.max(1, hero.maxMana), 0, 1),
        level: hero.level,
        label: hero.statusTag,
        labelColor: '#bae6fd',
      });
    }

    // 4. Floating Combat Text numbers & status popups
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < MAX_POPUPS; i++) {
      const p = this.popups[i];
      if (!p || !p.active) continue;
      if (!this.project(camera, viewport, p.x, p.y, p.z)) continue;
      const t = clamp(p.age / p.lifetime, 0, 1);
      const easeOut = 1 - Math.pow(1 - t, 2.5);
      const sx = this.scratchScreen.x + p.vx * easeOut;
      const sy = this.scratchScreen.y + p.vy * easeOut + 18 * t * t;
      const alpha = t < 0.12 ? t / 0.12 : t > 0.68 ? 1 - (t - 0.68) / 0.32 : 1;
      const popScale = t < 0.16 ? 1.32 - (t / 0.16) * 0.32 : 1.0;
      const fontSize = Math.round((p.critical ? 15 : 13) * popScale);

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `800 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(6, 10, 20, 0.9)';
      ctx.strokeText(p.text, sx, sy);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, sx, sy);
      ctx.restore();
    }
  }

  private project(
    camera: PerspectiveCamera,
    viewport: ViewportMetrics,
    wx: number,
    wy: number,
    wz: number,
  ): boolean {
    this.scratchWorld.set(wx, wy, wz);
    camera.worldToScreen(this.scratchWorld, viewport, this.scratchScreen);
    return (
      this.scratchScreen.z >= (camera.clipDepth === 'zero-to-one' ? 0 : -1) &&
      this.scratchScreen.z <= 1 &&
      this.scratchScreen.x >= -100 &&
      this.scratchScreen.x <= viewport.logicalWidth + 100 &&
      this.scratchScreen.y >= -60 &&
      this.scratchScreen.y <= viewport.logicalHeight + 60
    );
  }

  private drawUnitBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    spec: {
      readonly width: number;
      readonly hp: number;
      readonly maxHp: number;
      readonly trailHp: number;
      readonly hpColorTop: string;
      readonly hpColorBottom: string;
      readonly manaRatio: number | null;
      readonly level: number | null;
      readonly label: string;
      readonly labelColor: string;
    },
  ): void {
    const hpH = 7;
    const manaH = spec.manaRatio !== null ? 3 : 0;
    const totalH = hpH + (manaH > 0 ? manaH + 1 : 0);
    const x0 = Math.round(cx - spec.width * 0.5);
    const y0 = Math.round(cy - totalH);

    // Subtle crisp dark outer frame
    ctx.fillStyle = 'rgba(6, 10, 18, 0.88)';
    ctx.fillRect(x0 - 2, y0 - 2, spec.width + 4, totalH + 4);

    // Delayed white damage trail
    const trailFrac = clamp(spec.trailHp / Math.max(1, spec.maxHp), 0, 1);
    const hpFrac = clamp(spec.hp / Math.max(1, spec.maxHp), 0, 1);
    if (trailFrac > hpFrac) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.fillRect(x0, y0, spec.width * trailFrac, hpH);
    }

    // Main HP gradient bar
    const grad = ctx.createLinearGradient(0, y0, 0, y0 + hpH);
    grad.addColorStop(0, spec.hpColorTop);
    grad.addColorStop(1, spec.hpColorBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(x0, y0, spec.width * hpFrac, hpH);

    // Dota 2 segmented 250-HP tick notches (major notch every 1000 HP)
    ctx.fillStyle = 'rgba(5, 8, 15, 0.72)';
    for (let tick = 250; tick < spec.maxHp; tick += 250) {
      const tx = Math.round(x0 + (tick / spec.maxHp) * spec.width);
      const isMajor = tick % 1000 === 0;
      ctx.fillRect(tx, y0, isMajor ? 2 : 1, isMajor ? hpH : hpH - 2);
    }

    // Optional Hero Mana bar underneath
    if (spec.manaRatio !== null) {
      const my = y0 + hpH + 1;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(x0, my, spec.width, manaH);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(x0, my, spec.width * spec.manaRatio, manaH);
    }

    // Optional Dota 2 style compact level badge on left of Hero bar
    if (spec.level !== null) {
      const bw = 16;
      const bh = totalH + 4;
      const bx = x0 - bw - 3;
      const by = y0 - 2;
      ctx.fillStyle = 'rgba(12, 20, 34, 0.94)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.font = '700 9px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fef08a';
      ctx.fillText(String(spec.level), bx + bw * 0.5, by + bh * 0.5 + 0.5);
    }

    // Optional subtle status / selected target label right above bar
    if (spec.label) {
      ctx.font = '700 10px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.9)';
      ctx.strokeText(spec.label, cx, y0 - 4);
      ctx.fillStyle = spec.labelColor;
      ctx.fillText(spec.label, cx, y0 - 4);
    }
  }
}
