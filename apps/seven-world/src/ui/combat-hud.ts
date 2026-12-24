import type { ArenaRenderer } from '../render/arena-renderer';
import type { SimWorldSnapshot } from '../sim/sim-types';

interface UnitBarEls {
  root: HTMLElement;
  ghostFill: HTMLElement;
  hpFill: HTMLElement;
  shieldFill: HTMLElement;
  ticksEl: HTMLElement;
  label: HTMLElement;
  lvEl: HTMLElement;
  ccBadge: HTMLElement;
  lastLabel: string;
  lastHpPct: number;
  lastGhostPct: number;
  lastShieldPct: number;
  lastHp: number;
  ghostHp: number;
  ghostHoldSec: number;
  lastLv: number;
}

interface FloatingText {
  el: HTMLElement;
  worldX: number;
  worldY: number;
  worldZ: number;
  elapsed: number;
  duration: number;
  riseSpeed: number;
}

const GHOST_HOLD_SEC = 0.22;

/**
 * World-space combat HUD overlay for Seven World:
 * - Dota 2-style overhead HP bars with delayed white damage-drain trail & 250/1000 HP ticks
 * - Shield fill, hero level badge, and CC status tags
 * - Floating combat text from CombatEvent[]
 */
export class CombatHud {
  private readonly overlayRoot: HTMLElement;
  private readonly floatRoot: HTMLElement;
  private readonly unitBars = new Map<number, UnitBarEls>();
  private readonly structBars = new Map<string, UnitBarEls>();
  private readonly floats: FloatingText[] = [];
  private lastEventTick = -1;

  public constructor(root: HTMLElement) {
    this.overlayRoot = document.createElement('div');
    this.overlayRoot.className = 'sw-unit-overlay';
    this.floatRoot = document.createElement('div');
    this.floatRoot.className = 'sw-float-layer';
    root.append(this.overlayRoot, this.floatRoot);
  }

  public update(snapshot: SimWorldSnapshot, renderer: ArenaRenderer, dt: number, alpha = 1): void {
    // 1. Sync screen-space HP / Damage-Drain / Shield / CC bars.
    const seen = new Set<number>();
    for (const u of snapshot.units) {
      seen.add(u.id);
      let bar = this.unitBars.get(u.id);
      if (!bar) {
        bar = this.createUnitBar(u.isPlayer, u.isHero);
        this.unitBars.set(u.id, bar);
        this.overlayRoot.append(bar.root);
      }
      if (!u.alive || !u.visibleToActiveTeam) {
        bar.root.style.display = 'none';
        bar.lastHp = -1;
        bar.ghostHp = 0;
        bar.ghostHoldSec = 0;
        continue;
      }
      const ux = u.prevX + (u.x - u.prevX) * alpha;
      const uy = u.prevY + (u.y - u.prevY) * alpha;
      const uz = u.prevZ + (u.z - u.prevZ) * alpha;
      const proj = renderer.projectToScreen(ux, uy + (u.isHero ? 2.55 : 1.9), uz);
      if (!proj.visible) {
        bar.root.style.display = 'none';
        continue;
      }
      bar.root.style.display = 'flex';
      bar.root.style.transform = `translate3d(${Math.round(proj.x)}px, ${Math.round(proj.y)}px, 0) translate(-50%, -100%)`;
      bar.root.classList.toggle('sw-unit-bar--blue', u.team === 'blue');
      bar.root.classList.toggle('sw-unit-bar--red', u.team === 'red');

      this.stepGhostHp(bar, u.hp, u.maxHp, dt);

      const denom = Math.max(u.maxHp, u.hp + u.shield, bar.ghostHp, 1);
      const hpPct = Math.round((u.hp / denom) * 1000) / 10;
      const ghostPct = Math.round((bar.ghostHp / denom) * 1000) / 10;
      const shieldPct = Math.round((u.shield / denom) * 1000) / 10;
      if (hpPct !== bar.lastHpPct) {
        bar.lastHpPct = hpPct;
        bar.hpFill.style.width = `${hpPct}%`;
        bar.shieldFill.style.left = `${hpPct}%`;
      }
      if (ghostPct !== bar.lastGhostPct) {
        bar.lastGhostPct = ghostPct;
        bar.ghostFill.style.width = `${ghostPct}%`;
      }
      if (shieldPct !== bar.lastShieldPct) {
        bar.lastShieldPct = shieldPct;
        bar.shieldFill.style.width = `${shieldPct}%`;
      }

      if (u.isHero) {
        const seg250 = Math.max(8, (250 / denom) * 100);
        const seg1000 = Math.max(24, (1000 / denom) * 100);
        bar.ticksEl.style.setProperty('--hp-seg-250', `${seg250.toFixed(2)}%`);
        bar.ticksEl.style.setProperty('--hp-seg-1000', `${seg1000.toFixed(2)}%`);
        if (u.level !== bar.lastLv) {
          bar.lastLv = u.level;
          bar.lvEl.textContent = `${u.level}`;
        }
        const nextLabel = `${Math.round(u.hp)}${u.shield > 0 ? `+${Math.round(u.shield)}` : ''}`;
        if (nextLabel !== bar.lastLabel) {
          bar.lastLabel = nextLabel;
          bar.label.textContent = nextLabel;
        }
      } else {
        const nextLabel = u.isDummy
          ? `${Math.round(u.hp)}${u.shield > 0 ? `+${Math.round(u.shield)}` : ''}`
          : '';
        if (nextLabel !== bar.lastLabel) {
          bar.lastLabel = nextLabel;
          bar.label.textContent = nextLabel;
        }
      }

      if (u.stunned) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '晕眩';
      } else if (u.debuffFlags.includes('silence')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '沉默';
      } else if (u.debuffFlags.includes('root')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '禁锢';
      } else if (u.debuffFlags.includes('disarm')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '缴械';
      } else if (u.debuffFlags.includes('slow')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '减速';
      } else {
        bar.ccBadge.style.display = 'none';
      }
    }
    for (const [id, bar] of this.unitBars) {
      if (!seen.has(id)) {
        bar.root.remove();
        this.unitBars.delete(id);
      }
    }

    // 2. Sync damaged/vulnerable structure HP bars with damage-drain.
    const seenStruct = new Set<string>();
    for (const st of snapshot.structures) {
      if (!st.alive || (!st.vulnerable && st.hp >= st.maxHp)) continue;
      seenStruct.add(st.def.id);
      let bar = this.structBars.get(st.def.id);
      if (!bar) {
        bar = this.createUnitBar(false, false);
        bar.root.classList.add('sw-unit-bar--struct');
        this.structBars.set(st.def.id, bar);
        this.overlayRoot.append(bar.root);
      }
      const sy = (Math.abs(st.def.x) >= 92 ? 2.4 : 0) + st.def.height + 1.1;
      const proj = renderer.projectToScreen(st.def.x, sy, st.def.z);
      if (!proj.visible) {
        bar.root.style.display = 'none';
        continue;
      }
      bar.root.style.display = 'flex';
      bar.root.style.transform = `translate3d(${Math.round(proj.x)}px, ${Math.round(proj.y)}px, 0) translate(-50%, -100%)`;
      bar.root.classList.toggle('sw-unit-bar--blue', st.def.team === 'blue');
      bar.root.classList.toggle('sw-unit-bar--red', st.def.team === 'red');

      this.stepGhostHp(bar, st.hp, st.maxHp, dt);
      const denom = Math.max(1, st.maxHp, bar.ghostHp);
      const hpPct = Math.round((st.hp / denom) * 1000) / 10;
      const ghostPct = Math.round((bar.ghostHp / denom) * 1000) / 10;
      if (hpPct !== bar.lastHpPct) {
        bar.lastHpPct = hpPct;
        bar.hpFill.style.width = `${hpPct}%`;
      }
      if (ghostPct !== bar.lastGhostPct) {
        bar.lastGhostPct = ghostPct;
        bar.ghostFill.style.width = `${ghostPct}%`;
      }
      if (bar.lastShieldPct !== 0) {
        bar.lastShieldPct = 0;
        bar.shieldFill.style.width = '0%';
      }
      const nextLabel = `${st.def.label} ${Math.round(st.hp)}`;
      if (nextLabel !== bar.lastLabel) {
        bar.lastLabel = nextLabel;
        bar.label.textContent = nextLabel;
      }
      if (st.backdoorActive && st.vulnerable) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '偷塔减伤';
      } else {
        bar.ccBadge.style.display = 'none';
      }
    }
    for (const [id, bar] of this.structBars) {
      if (!seenStruct.has(id)) {
        bar.root.remove();
        this.structBars.delete(id);
      }
    }

    // 3. Emit floating combat text once per sim tick.
    if (snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
      this.lastEventTick = snapshot.tick;
      for (const ev of snapshot.combatEvents) {
        if (ev.kind === 'damage') {
          const text = ev.amount > 0 ? `-${ev.amount}` : `吸收 ${ev.absorbed}`;
          const cls =
            ev.damageType === 'magical'
              ? 'sw-float--magic'
              : ev.damageType === 'true'
                ? 'sw-float--true'
                : 'sw-float--phys';
          this.spawnFloat(text, ev.x, ev.y + 2.5, ev.z, cls, 0.85, 2.0);
        } else if (ev.kind === 'miss') {
          this.spawnFloat('MISS', ev.x, ev.y + 2.6, ev.z, 'sw-float--miss', 0.9, 1.8);
        } else if (ev.kind === 'heal' && ev.amount > 0) {
          this.spawnFloat(`+${ev.amount}`, ev.x, ev.y + 2.5, ev.z, 'sw-float--heal', 0.85, 1.9);
        } else if (ev.kind === 'wallSlam') {
          this.spawnFloat('壁撞!', ev.x, ev.y + 3.0, ev.z, 'sw-float--slam', 1.15, 2.4);
        } else if (ev.kind === 'shieldBreak') {
          this.spawnFloat('破盾!', ev.x, ev.y + 2.9, ev.z, 'sw-float--shield', 1.0, 2.1);
        } else if (ev.kind === 'dispel' && ev.removedCount > 0) {
          this.spawnFloat('净化', ev.x, ev.y + 2.8, ev.z, 'sw-float--heal', 0.95, 2.0);
        }
      }
    }

    // 4. Advance floating combat text.
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      if (!f) continue;
      f.elapsed += dt;
      if (f.elapsed >= f.duration) {
        f.el.remove();
        this.floats.splice(i, 1);
        continue;
      }
      const proj = renderer.projectToScreen(f.worldX, f.worldY + f.elapsed * f.riseSpeed, f.worldZ);
      if (!proj.visible) {
        f.el.style.display = 'none';
        continue;
      }
      f.el.style.display = 'block';
      f.el.style.opacity = `${Math.max(0, 1 - f.elapsed / f.duration).toFixed(2)}`;
      f.el.style.transform = `translate3d(${Math.round(proj.x)}px, ${Math.round(proj.y)}px, 0) translate(-50%, -50%)`;
    }
  }

  private stepGhostHp(bar: UnitBarEls, hp: number, maxHp: number, dt: number): void {
    if (bar.lastHp < 0 || hp > bar.ghostHp) {
      bar.ghostHp = hp;
      bar.ghostHoldSec = 0;
    } else if (hp < bar.lastHp) {
      bar.ghostHp = Math.max(bar.ghostHp, bar.lastHp);
      bar.ghostHoldSec = GHOST_HOLD_SEC;
    } else if (bar.ghostHoldSec > 0) {
      bar.ghostHoldSec = Math.max(0, bar.ghostHoldSec - dt);
    } else if (bar.ghostHp > hp) {
      const rate = Math.max(maxHp * 0.68, (bar.ghostHp - hp) * 7.5);
      bar.ghostHp = Math.max(hp, bar.ghostHp - rate * dt);
    }
    bar.lastHp = hp;
  }

  private createUnitBar(isPlayer: boolean, isHero: boolean): UnitBarEls {
    const root = document.createElement('div');
    root.className = `sw-unit-bar${isPlayer ? ' sw-unit-bar--player' : ''}${isHero ? ' sw-unit-bar--hero' : ''}`;
    const ccBadge = document.createElement('span');
    ccBadge.className = 'sw-cc-badge';
    ccBadge.style.display = 'none';
    const label = document.createElement('span');
    label.className = 'sw-unit-hp-label';

    const row = document.createElement('div');
    row.className = 'sw-unit-row';
    const lvEl = document.createElement('span');
    lvEl.className = 'sw-unit-lv';
    lvEl.style.display = isHero ? 'inline-flex' : 'none';

    const track = document.createElement('div');
    track.className = 'sw-unit-track';
    const ghostFill = document.createElement('div');
    ghostFill.className = 'sw-unit-hp-ghost';
    const hpFill = document.createElement('div');
    hpFill.className = 'sw-unit-hp-fill';
    const shieldFill = document.createElement('div');
    shieldFill.className = 'sw-unit-shield-fill';
    const ticksEl = document.createElement('div');
    ticksEl.className = isHero ? 'sw-unit-ticks' : 'sw-unit-ticks sw-unit-ticks--hidden';
    track.append(ghostFill, hpFill, shieldFill, ticksEl);
    row.append(lvEl, track);
    root.append(ccBadge, label, row);
    return {
      root,
      ghostFill,
      hpFill,
      shieldFill,
      ticksEl,
      label,
      lvEl,
      ccBadge,
      lastLabel: '',
      lastHpPct: -1,
      lastGhostPct: -1,
      lastShieldPct: -1,
      lastHp: -1,
      ghostHp: 0,
      ghostHoldSec: 0,
      lastLv: -1,
    };
  }

  private spawnFloat(
    text: string,
    x: number,
    y: number,
    z: number,
    className: string,
    duration: number,
    riseSpeed: number,
  ): void {
    const el = document.createElement('span');
    el.className = `sw-float-text ${className}`;
    el.textContent = text;
    this.floatRoot.append(el);
    this.floats.push({
      el,
      worldX: x,
      worldY: y,
      worldZ: z,
      elapsed: 0,
      duration,
      riseSpeed,
    });
  }
}
