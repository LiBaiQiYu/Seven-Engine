import type { AbilitySlot } from '../data/combat-defs';
import type { ArenaRenderer } from '../render/arena-renderer';
import type { SimWorldSnapshot } from '../sim/sim-types';

interface UnitBarEls {
  root: HTMLElement;
  hpFill: HTMLElement;
  shieldFill: HTMLElement;
  label: HTMLElement;
  ccBadge: HTMLElement;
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

interface AbilitySlotEls {
  btn: HTMLButtonElement;
  cdMask: HTMLElement;
  cdText: HTMLElement;
}

export interface CombatHudCallbacks {
  onCastAbility(slot: AbilitySlot): void;
  onResetDummies(): void;
}

const SLOT_ORDER: readonly AbilitySlot[] = ['q', 'w', 'e', 'r', 'd'];

/**
 * Lightweight combat HUD overlay for Seven World M1:
 * - Screen-space HP/Shield/CC bars above alive units
 * - Floating combat text from CombatEvent[]
 * - Bottom-center Q/W/E/R/D ability bar + reset dummies button
 */
export class CombatHud {
  private readonly overlayRoot: HTMLElement;
  private readonly floatRoot: HTMLElement;
  private readonly barRoot: HTMLElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly unitBars = new Map<number, UnitBarEls>();
  private readonly structBars = new Map<string, UnitBarEls>();
  private readonly slotEls = new Map<AbilitySlot, AbilitySlotEls>();
  private readonly floats: FloatingText[] = [];
  private lastEventTick = -1;

  public constructor(
    root: HTMLElement,
    private readonly callbacks: CombatHudCallbacks,
  ) {
    this.overlayRoot = document.createElement('div');
    this.overlayRoot.className = 'sw-unit-overlay';
    this.floatRoot = document.createElement('div');
    this.floatRoot.className = 'sw-float-layer';

    this.barRoot = document.createElement('div');
    this.barRoot.className = 'sw-ability-bar';

    for (const slot of SLOT_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sw-ability-slot';
      btn.addEventListener('click', () => this.callbacks.onCastAbility(slot));

      const keyEl = document.createElement('span');
      keyEl.className = 'sw-ability-key';
      keyEl.textContent = slot.toUpperCase();

      const nameEl = document.createElement('span');
      nameEl.className = 'sw-ability-name';
      nameEl.textContent = slot.toUpperCase();

      const cdMask = document.createElement('div');
      cdMask.className = 'sw-ability-cd-mask';
      cdMask.style.display = 'none';

      const cdText = document.createElement('span');
      cdText.className = 'sw-ability-cd-text';
      cdText.style.display = 'none';

      btn.append(keyEl, nameEl, cdMask, cdText);
      this.barRoot.append(btn);
      this.slotEls.set(slot, { btn, cdMask, cdText });
    }

    this.resetBtn = document.createElement('button');
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'sw-ability-reset';
    this.resetBtn.textContent = '重置靶桩';
    this.resetBtn.addEventListener('click', () => this.callbacks.onResetDummies());
    this.barRoot.append(this.resetBtn);

    root.append(this.overlayRoot, this.floatRoot, this.barRoot);
  }

  public update(snapshot: SimWorldSnapshot, renderer: ArenaRenderer, dt: number): void {
    // 1. Sync Q/W/E/R/D ability slots.
    this.resetBtn.style.display = snapshot.matchLoop ? 'none' : 'inline-flex';
    for (const ab of snapshot.abilities) {
      const els = this.slotEls.get(ab.slot);
      if (!els) continue;
      const nameEl = els.btn.querySelector('.sw-ability-name');
      if (nameEl && nameEl.textContent !== ab.label) {
        nameEl.textContent = ab.label;
      }
      els.btn.classList.toggle('sw-ability-slot--casting', ab.casting);
      if (ab.cooldownRemaining > 0.05) {
        const ratio = Math.min(1, ab.cooldownRemaining / Math.max(0.1, ab.cooldownTotal));
        els.cdMask.style.display = 'block';
        els.cdMask.style.height = `${Math.round(ratio * 100)}%`;
        els.cdText.style.display = 'block';
        els.cdText.textContent = ab.cooldownRemaining.toFixed(1);
        els.btn.classList.add('sw-ability-slot--cd');
      } else {
        els.cdMask.style.display = 'none';
        els.cdText.style.display = 'none';
        els.btn.classList.remove('sw-ability-slot--cd');
      }
    }

    // 2. Sync screen-space HP / Shield / CC bars.
    const seen = new Set<number>();
    for (const u of snapshot.units) {
      seen.add(u.id);
      let bar = this.unitBars.get(u.id);
      if (!bar) {
        bar = this.createUnitBar(u.isPlayer);
        this.unitBars.set(u.id, bar);
        this.overlayRoot.append(bar.root);
      }
      if (!u.alive) {
        bar.root.style.display = 'none';
        continue;
      }
      const proj = renderer.projectToScreen(u.x, u.y + 2.45, u.z);
      if (!proj.visible) {
        bar.root.style.display = 'none';
        continue;
      }
      bar.root.style.display = 'flex';
      bar.root.style.transform = `translate(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px) translate(-50%, -100%)`;
      bar.root.classList.toggle('sw-unit-bar--blue', u.team === 'blue');
      bar.root.classList.toggle('sw-unit-bar--red', u.team === 'red');
      const totalDenom = Math.max(u.maxHp, u.hp + u.shield, 1);
      bar.hpFill.style.width = `${Math.round((u.hp / totalDenom) * 100)}%`;
      bar.shieldFill.style.width = `${Math.round((u.shield / totalDenom) * 100)}%`;
      bar.label.textContent = `${Math.round(u.hp)}${u.shield > 0 ? `+${Math.round(u.shield)}` : ''}`;
      if (u.stunned) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.textContent = '晕眩';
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

    // 2b. Sync damaged/vulnerable structure HP bars.
    const seenStruct = new Set<string>();
    for (const st of snapshot.structures) {
      if (!st.alive || (!st.vulnerable && st.hp >= st.maxHp)) continue;
      seenStruct.add(st.def.id);
      let bar = this.structBars.get(st.def.id);
      if (!bar) {
        bar = this.createUnitBar(false);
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
      bar.root.style.transform = `translate(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px) translate(-50%, -100%)`;
      bar.root.classList.toggle('sw-unit-bar--blue', st.def.team === 'blue');
      bar.root.classList.toggle('sw-unit-bar--red', st.def.team === 'red');
      bar.hpFill.style.width = `${Math.round((st.hp / Math.max(1, st.maxHp)) * 100)}%`;
      bar.shieldFill.style.width = '0%';
      bar.label.textContent = `${st.def.label} ${Math.round(st.hp)}`;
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
      f.el.style.transform = `translate(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  private createUnitBar(isPlayer: boolean): UnitBarEls {
    const root = document.createElement('div');
    root.className = `sw-unit-bar${isPlayer ? ' sw-unit-bar--player' : ''}`;
    const ccBadge = document.createElement('span');
    ccBadge.className = 'sw-cc-badge';
    ccBadge.style.display = 'none';
    const label = document.createElement('span');
    label.className = 'sw-unit-hp-label';
    const track = document.createElement('div');
    track.className = 'sw-unit-track';
    const hpFill = document.createElement('div');
    hpFill.className = 'sw-unit-hp-fill';
    const shieldFill = document.createElement('div');
    shieldFill.className = 'sw-unit-shield-fill';
    track.append(hpFill, shieldFill);
    root.append(ccBadge, label, track);
    return { root, hpFill, shieldFill, label, ccBadge };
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
