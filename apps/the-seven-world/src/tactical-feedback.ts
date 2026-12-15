import type { PerspectiveCamera } from '@ure/camera';
import type { ViewportMetrics } from '@ure/core';
import type { AbilityTargetingState, TargetableEntity } from '@ure/input';
import { type ColorLike, Quaternion, type Vec3Like, Vector3, clamp } from '@ure/math';
import type { DecalDesc } from '@ure/renderer-core';

/**
 * MOBA Tactical Ground Decals (move/attack-move chevrons, skill aiming rings/skillshot lines,
 * selection rings, recall/ping rings) + World-Space 2D Overhead HP/Mana Bars & Floating Combat Text.
 */

interface GroundFeedbackDecal {
  readonly id: string;
  readonly pattern: 'move-click' | 'impact-ring' | 'target-ring';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly startSize: number;
  readonly endSize: number;
  readonly color: ColorLike;
  readonly emissive: number;
  readonly lifetime: number;
  age: number;
}

interface FloatingPopup {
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

export interface MinimapPingMarker {
  readonly x: number;
  readonly z: number;
  readonly kind: 'standard' | 'danger';
  readonly progress: number;
}

export interface HeroOverlayInfo {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly mana: number;
  readonly maxMana: number;
  readonly level: number;
  readonly statusTag: string;
  readonly recallProgress: number;
  readonly shieldRemaining: number;
}

const MOVE_EMERALD: ColorLike = { r: 0.16, g: 0.98, b: 0.52, a: 1 };
const ATTACK_CRIMSON: ColorLike = { r: 1.0, g: 0.28, b: 0.34, a: 1 };
const PING_CYAN: ColorLike = { r: 0.25, g: 0.88, b: 1.0, a: 1 };
const HERO_RING: ColorLike = { r: 0.26, g: 0.88, b: 1.0, a: 0.08 };
const SELECT_RING: ColorLike = { r: 1.0, g: 0.26, b: 0.34, a: 0.12 };
const MAX_POPUPS = 40;

export class TacticalFeedbackRenderer {
  private readonly hudCanvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly decals: GroundFeedbackDecal[] = [];
  private readonly mergedDecals: DecalDesc[] = [];
  private readonly pings: {
    x: number;
    z: number;
    kind: 'standard' | 'danger';
    age: number;
    lifetime: number;
  }[] = [];
  private readonly popups: FloatingPopup[];
  private readonly lineQuat = new Quaternion();
  private readonly scratchWorld = new Vector3();
  private readonly scratchScreen = new Vector3();

  private decalCounter = 0;
  private nextPopupIdx = 0;
  private elapsed = 0;

  public constructor(hudCanvas: HTMLCanvasElement) {
    this.hudCanvas = hudCanvas;
    this.ctx = hudCanvas.getContext('2d');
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
      color: '#fff',
      critical: false,
    }));
  }

  public spawnMoveChevron(x: number, y: number, z: number, isAttackMove: boolean): void {
    this.decals.push({
      id: `sw:move-${++this.decalCounter}`,
      pattern: 'move-click',
      x,
      y,
      z,
      startSize: 2.1,
      endSize: 2.1,
      color: isAttackMove ? ATTACK_CRIMSON : MOVE_EMERALD,
      emissive: 1.75,
      lifetime: 0.58,
      age: 0,
    });
    if (this.decals.length > 16) this.decals.shift();
  }

  public spawnImpactRing(
    x: number,
    y: number,
    z: number,
    radius: number,
    color: ColorLike,
    lifetime: number = 0.55,
  ): void {
    this.decals.push({
      id: `sw:impact-${++this.decalCounter}`,
      pattern: 'impact-ring',
      x,
      y,
      z,
      startSize: Math.max(1.2, radius * 0.45),
      endSize: Math.max(2.2, radius * 2.0),
      color,
      emissive: 2.4,
      lifetime,
      age: 0,
    });
    if (this.decals.length > 16) this.decals.shift();
  }

  public spawnPing(x: number, y: number, z: number, kind: 'standard' | 'danger'): void {
    const color = kind === 'danger' ? ATTACK_CRIMSON : PING_CYAN;
    this.spawnImpactRing(x, y, z, 3.6, color, 1.35);
    this.pings.push({ x, z, kind, age: 0, lifetime: 1.8 });
    this.spawnFloatingText(
      x,
      y + 1.8,
      z,
      kind === 'danger' ? '⚠ 撤退 / 危险!' : '📍 战术标记',
      kind === 'danger' ? '#ff6b7a' : '#7dd3fc',
      true,
    );
  }

  public spawnFloatingText(
    x: number,
    y: number,
    z: number,
    text: string,
    color: string,
    critical: boolean = false,
  ): void {
    const slot = this.popups[this.nextPopupIdx];
    this.nextPopupIdx = (this.nextPopupIdx + 1) % MAX_POPUPS;
    if (!slot) return;
    const spread = ((this.nextPopupIdx * 31) % 9) / 8 - 0.5;
    slot.active = true;
    slot.x = x + spread * 0.35;
    slot.y = y;
    slot.z = z;
    slot.vx = spread * 24;
    slot.vy = critical ? -54 : -42;
    slot.age = 0;
    slot.lifetime = critical ? 1.15 : 0.9;
    slot.text = text;
    slot.color = color;
    slot.critical = critical;
  }

  public update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.elapsed += safeDt;

    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      if (!d) continue;
      d.age += safeDt;
      if (d.age >= d.lifetime) this.decals.splice(i, 1);
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      if (!p) continue;
      p.age += safeDt;
      if (p.age >= p.lifetime) this.pings.splice(i, 1);
    }
    for (let i = 0; i < MAX_POPUPS; i++) {
      const p = this.popups[i];
      if (!p || !p.active) continue;
      p.age += safeDt;
      if (p.age >= p.lifetime) p.active = false;
    }
  }

  public getActiveMinimapPings(): MinimapPingMarker[] {
    return this.pings.map((p) => ({
      x: p.x,
      z: p.z,
      kind: p.kind,
      progress: clamp(p.age / p.lifetime, 0, 1),
    }));
  }

  public buildDecals(
    hero: HeroOverlayInfo,
    targeting: AbilityTargetingState | null,
    attackMoveArmed: boolean,
    cursorWorld: Vec3Like | null,
    selectedEntity: TargetableEntity | null,
  ): readonly DecalDesc[] {
    const out = this.mergedDecals;
    out.length = 0;

    // 1. Hero tactical feet ring (+ shield / recall glow)
    out.push({
      id: 'sw:hero-ring',
      position: { x: hero.x, y: hero.y + 0.06, z: hero.z },
      size: {
        x: hero.shieldRemaining > 0 ? 2.45 : 1.9,
        y: 2.2,
        z: hero.shieldRemaining > 0 ? 2.45 : 1.9,
      },
      pattern: 'target-ring',
      color: HERO_RING,
      emissiveColor:
        hero.recallProgress > 0
          ? { r: 0.32, g: 0.72, b: 1.0, a: 1 }
          : hero.shieldRemaining > 0
            ? { r: 0.45, g: 0.96, b: 0.78, a: 1 }
            : { r: 0.24, g: 0.88, b: 1.0, a: 1 },
      emissiveIntensity: hero.recallProgress > 0 ? 2.4 : hero.shieldRemaining > 0 ? 2.1 : 1.3,
      opacity: 0.78,
      angleFade: 0.14,
      phase: this.elapsed * (hero.recallProgress > 0 ? 2.4 : 0.6),
      layerOrder: 18,
    });

    // 2. Selected / hovered target ring
    if (selectedEntity && selectedEntity.alive) {
      const diam = Math.max(2.2, selectedEntity.radius * 2.4);
      out.push({
        id: 'sw:selected-target',
        position: { x: selectedEntity.x, y: selectedEntity.y + 0.06, z: selectedEntity.z },
        size: { x: diam, y: 2.8, z: diam },
        pattern: 'target-ring',
        color: SELECT_RING,
        emissiveColor: ATTACK_CRIMSON,
        emissiveIntensity: 2.0,
        opacity: 0.9,
        angleFade: 0.14,
        phase: -this.elapsed * 1.4,
        layerOrder: 19,
      });
    }

    // 3. Animated ground click chevrons & AoE impact rings
    for (let i = 0; i < this.decals.length; i++) {
      const fd = this.decals[i];
      if (!fd) continue;
      const t = clamp(fd.age / Math.max(0.05, fd.lifetime), 0, 1);
      const ease = 1 - Math.pow(1 - t, 2.4);
      const sz = fd.startSize + (fd.endSize - fd.startSize) * ease;
      out.push({
        id: fd.id,
        position: { x: fd.x, y: fd.y + 0.08, z: fd.z },
        size: { x: sz, y: 3.4, z: sz },
        pattern: fd.pattern,
        color: fd.color,
        emissiveColor: fd.color,
        emissiveIntensity: fd.emissive,
        opacity: fd.pattern === 'move-click' ? 0.95 : 0.85 * (1 - t),
        angleFade: 0.12,
        phase: t,
        layerOrder: 22,
      });
    }

    // 4. Armed Attack-Move or Ability targeting indicators
    const spanY = 0.6;
    const spanH = 5.4;
    if (attackMoveArmed) {
      const rDiam = 23; // 11.5m attack range * 2
      out.push({
        id: 'sw:amove-range',
        position: { x: hero.x, y: spanY, z: hero.z },
        size: { x: rDiam, y: spanH, z: rDiam },
        pattern: 'target-ring',
        color: { r: 1.0, g: 0.25, b: 0.32, a: 0.04 },
        emissiveColor: ATTACK_CRIMSON,
        emissiveIntensity: 0.95,
        opacity: 0.56,
        angleFade: 0.12,
        phase: this.elapsed * 0.6,
        layerOrder: 20,
      });
    } else if (targeting) {
      const isLine = targeting.abilityId === 'arcane-bolt';
      const accent: ColorLike =
        targeting.abilityId === 'astral-tempest'
          ? { r: 0.78, g: 0.44, b: 1.0, a: 1 }
          : targeting.abilityId === 'flash'
            ? { r: 1.0, g: 0.82, b: 0.28, a: 1 }
            : { r: 0.24, g: 0.84, b: 1.0, a: 1 };

      out.push({
        id: 'sw:ability-range',
        position: { x: hero.x, y: spanY, z: hero.z },
        size: { x: targeting.range * 2, y: spanH, z: targeting.range * 2 },
        pattern: 'target-ring',
        color: { r: accent.r, g: accent.g, b: accent.b, a: 0.03 },
        emissiveColor: accent,
        emissiveIntensity: 0.72,
        opacity: 0.48,
        angleFade: 0.12,
        phase: this.elapsed * 0.4,
        layerOrder: 20,
      });

      if (cursorWorld) {
        const dx = cursorWorld.x - hero.x;
        const dz = cursorWorld.z - hero.z;
        const dist = Math.hypot(dx, dz);
        const yaw = dist > 1e-4 ? Math.atan2(dx, dz) : 0;
        const clampedDist = Math.min(dist, targeting.range);
        const tx = hero.x + (dist > 1e-4 ? (dx / dist) * clampedDist : 0);
        const tz = hero.z + (dist > 1e-4 ? (dz / dist) * clampedDist : 0);

        if (isLine) {
          const midX = hero.x + Math.sin(yaw) * (targeting.range * 0.5 + 0.5);
          const midZ = hero.z + Math.cos(yaw) * (targeting.range * 0.5 + 0.5);
          this.lineQuat.fromAxisAngle(Vector3.UP, yaw);
          out.push({
            id: 'sw:ability-line',
            position: { x: midX, y: spanY, z: midZ },
            rotation: this.lineQuat,
            size: { x: 1.6, y: spanH, z: targeting.range },
            pattern: 'skillshot-line',
            color: accent,
            emissiveColor: accent,
            emissiveIntensity: 1.25,
            opacity: 0.84,
            angleFade: 0.12,
            phase: this.elapsed,
            layerOrder: 23,
          });
        } else {
          const diam = Math.max(2.4, targeting.radius * 2);
          out.push({
            id: 'sw:ability-aoe',
            position: { x: tx, y: spanY, z: tz },
            size: { x: diam, y: spanH, z: diam },
            pattern: 'target-ring',
            color: { r: accent.r, g: accent.g, b: accent.b, a: 0.14 },
            emissiveColor: accent,
            emissiveIntensity: 1.35,
            opacity: 0.86,
            angleFade: 0.12,
            phase: this.elapsed * 1.3,
            layerOrder: 23,
          });
        }
      }
    }

    return out;
  }

  public renderWorldHud(
    camera: PerspectiveCamera,
    viewport: ViewportMetrics,
    hero: HeroOverlayInfo,
    targets: readonly TargetableEntity[],
    selectedId: string | null,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const dpr = Math.max(1, viewport.effectiveDpr);
    const pw = Math.max(1, Math.round(viewport.logicalWidth * dpr));
    const ph = Math.max(1, Math.round(viewport.logicalHeight * dpr));
    if (this.hudCanvas.width !== pw || this.hudCanvas.height !== ph) {
      this.hudCanvas.width = pw;
      this.hudCanvas.height = ph;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.logicalWidth, viewport.logicalHeight);

    // 1. Unit & structure overhead HP bars (Blue minions in sky-blue, Red minions/towers in crimson)
    for (const t of targets) {
      if (!t.alive || t.kind === 'hero') continue;
      const isSiege = t.radius >= 1.8 && t.kind === 'unit';
      const yOff = t.kind === 'structure' ? 7.6 : isSiege ? 3.1 : 2.35;
      if (!this.project(camera, viewport, t.x, t.y + yOff, t.z)) continue;
      const isSel = selectedId === t.id;
      const barW = t.kind === 'structure' ? 86 : isSiege ? 72 : isSel ? 62 : 48;
      const isBlue = t.team === 'blue';
      this.drawBar(
        ctx,
        this.scratchScreen.x,
        this.scratchScreen.y,
        barW,
        t.hp / Math.max(1, t.maxHp),
        null,
        isBlue ? '#60a5fa' : '#ff5266',
        isBlue ? '#1d4ed8' : '#b91c1c',
        isSel ? t.id : '',
        isBlue ? '#bfdbfe' : '#fecdd3',
        null,
      );
    }

    // 2. Hero overhead HP + Mana + Level + Status
    if (this.project(camera, viewport, hero.x, hero.y + 3.1, hero.z)) {
      this.drawBar(
        ctx,
        this.scratchScreen.x,
        this.scratchScreen.y,
        88,
        hero.hp / Math.max(1, hero.maxHp),
        hero.mana / Math.max(1, hero.maxMana),
        '#4ade80',
        '#15803d',
        hero.recallProgress > 0
          ? `回城引导 ${Math.round(hero.recallProgress * 100)}%`
          : hero.statusTag,
        hero.recallProgress > 0 ? '#7dd3fc' : '#e0f2fe',
        hero.level,
      );
    }

    // 3. Floating combat / ping popups
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < MAX_POPUPS; i++) {
      const p = this.popups[i];
      if (!p || !p.active) continue;
      if (!this.project(camera, viewport, p.x, p.y, p.z)) continue;
      const t = clamp(p.age / p.lifetime, 0, 1);
      const easeOut = 1 - Math.pow(1 - t, 2.4);
      const sx = this.scratchScreen.x + p.vx * easeOut;
      const sy = this.scratchScreen.y + p.vy * easeOut + 14 * t * t;
      const alpha = t < 0.14 ? t / 0.14 : t > 0.68 ? 1 - (t - 0.68) / 0.32 : 1;
      const fontSize = p.critical ? 15 : 13;
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `800 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(5, 9, 18, 0.92)';
      ctx.strokeText(p.text, sx, sy);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, sx, sy);
      ctx.restore();
    }
  }

  private project(
    camera: PerspectiveCamera,
    viewport: ViewportMetrics,
    x: number,
    y: number,
    z: number,
  ): boolean {
    this.scratchWorld.set(x, y, z);
    camera.worldToScreen(this.scratchWorld, viewport, this.scratchScreen);
    return (
      this.scratchScreen.z >= (camera.clipDepth === 'zero-to-one' ? 0 : -1) &&
      this.scratchScreen.z <= 1 &&
      this.scratchScreen.x >= -120 &&
      this.scratchScreen.x <= viewport.logicalWidth + 120 &&
      this.scratchScreen.y >= -60 &&
      this.scratchScreen.y <= viewport.logicalHeight + 60
    );
  }

  private drawBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    w: number,
    hpFrac: number,
    manaFrac: number | null,
    topColor: string,
    botColor: string,
    label: string,
    labelColor: string,
    level: number | null,
  ): void {
    const hpH = 7;
    const manaH = manaFrac !== null ? 3 : 0;
    const totalH = hpH + (manaH > 0 ? manaH + 1 : 0);
    const x0 = Math.round(cx - w * 0.5);
    const y0 = Math.round(cy - totalH);

    ctx.fillStyle = 'rgba(6, 10, 18, 0.88)';
    ctx.fillRect(x0 - 2, y0 - 2, w + 4, totalH + 4);

    const grad = ctx.createLinearGradient(0, y0, 0, y0 + hpH);
    grad.addColorStop(0, topColor);
    grad.addColorStop(1, botColor);
    ctx.fillStyle = grad;
    ctx.fillRect(x0, y0, w * clamp(hpFrac, 0, 1), hpH);

    if (manaFrac !== null) {
      const my = y0 + hpH + 1;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(x0, my, w, manaH);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(x0, my, w * clamp(manaFrac, 0, 1), manaH);
    }

    if (level !== null) {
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
      ctx.fillText(String(level), bx + bw * 0.5, by + bh * 0.5 + 0.5);
    }

    if (label) {
      ctx.font = '700 10px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.92)';
      ctx.strokeText(label, cx, y0 - 4);
      ctx.fillStyle = labelColor;
      ctx.fillText(label, cx, y0 - 4);
    }
  }
}
