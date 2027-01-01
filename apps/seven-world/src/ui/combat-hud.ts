import { RUNE_DEFS } from '../data/runes-defs';
import type { ArenaRenderer } from '../render/arena-renderer';
import type { RuneSlotSnapshot } from '../sim/objective-system';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { getRoleSvg } from './hud-icons';

interface UnitBarEls {
  root: HTMLElement;
  ghostFill: HTMLElement;
  hpFill: HTMLElement;
  shieldFill: HTMLElement;
  subTrack: HTMLElement;
  subFill: HTMLElement;
  ticksEl: HTMLElement;
  label: HTMLElement;
  roleEl: HTMLElement;
  lvEl: HTMLElement;
  ccBadge: HTMLElement;
  castBar: HTMLElement;
  castName: HTMLElement;
  castTime: HTMLElement;
  castFill: HTMLElement;
  lastCastSig: string;
  lastLabel: string;
  lastRole: string;
  lastHpPct: number;
  lastGhostPct: number;
  lastShieldPct: number;
  lastSubPct: number;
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
  offsetX: number;
  velX: number;
  elapsed: number;
  duration: number;
  riseSpeed: number;
  peakScale: number;
}

interface FeedItem {
  el: HTMLElement;
  remaining: number;
}

const GHOST_HOLD_SEC = 0.22;
const MAX_FEED_ITEMS = 3;

/**
 * World-space combat HUD overlay for Seven World:
 * - Dota 2-style overhead HP bars with delayed white damage-drain trail & 250/1000 HP ticks
 * - Shield fill, hero level badge, and color-coded CC status pills
 * - Parabolic pop-scale floating combat text with lateral scatter & crit callouts
 * - Player hit vignette flash & compact tactical kill/objective feed
 */
export class CombatHud {
  private readonly overlayRoot: HTMLElement;
  private readonly floatRoot: HTMLElement;
  private readonly vignetteEl: HTMLElement;
  private readonly feedRoot: HTMLElement;
  private readonly runeHoverEl: HTMLElement;
  private readonly runeHoverTitleEl: HTMLElement;
  private readonly runeHoverDescEl: HTMLElement;
  private hoveredRune: RuneSlotSnapshot | null = null;
  private readonly unitBars = new Map<number, UnitBarEls>();
  private readonly structBars = new Map<string, UnitBarEls>();
  private readonly floats: FloatingText[] = [];
  private readonly feedItems: FeedItem[] = [];
  private lastEventTick = -1;
  private vignetteStrength = 0;
  private floatSeq = 0;

  public constructor(root: HTMLElement) {
    this.overlayRoot = document.createElement('div');
    this.overlayRoot.className = 'sw-unit-overlay';
    this.floatRoot = document.createElement('div');
    this.floatRoot.className = 'sw-float-layer';
    this.vignetteEl = document.createElement('div');
    this.vignetteEl.className = 'sw-hit-vignette';
    this.feedRoot = document.createElement('div');
    this.feedRoot.className = 'sw-kill-feed';
    this.runeHoverEl = document.createElement('div');
    this.runeHoverEl.className = 'sw-rune-hover-tip';
    this.runeHoverTitleEl = document.createElement('div');
    this.runeHoverTitleEl.className = 'sw-rune-hover-title';
    this.runeHoverDescEl = document.createElement('div');
    this.runeHoverDescEl.className = 'sw-rune-hover-desc';
    this.runeHoverEl.append(this.runeHoverTitleEl, this.runeHoverDescEl);
    root.append(this.overlayRoot, this.floatRoot, this.vignetteEl, this.feedRoot, this.runeHoverEl);
  }

  public setHoveredRune(rune: RuneSlotSnapshot | null): void {
    this.hoveredRune = rune;
  }

  public update(snapshot: SimWorldSnapshot, renderer: ArenaRenderer, dt: number, alpha = 1): void {
    // 1. Sync screen-space HP / Damage-Drain / Shield / CC bars.
    const seen = new Set<number>();
    const visibleUnitIds = new Set<number>();
    const unitNameById = new Map<
      number,
      { label: string; team: 'blue' | 'red'; isHero: boolean }
    >();
    for (const u of snapshot.units) {
      unitNameById.set(u.id, { label: u.label, team: u.team, isHero: u.isHero });
      if (u.visibleToActiveTeam) visibleUnitIds.add(u.id);
      seen.add(u.id);
      let bar = this.unitBars.get(u.id);
      if (!bar) {
        bar = this.createUnitBar(u.isPlayer, u.isHero);
        this.unitBars.set(u.id, bar);
        this.overlayRoot.append(bar.root);
      }
      if (!u.alive || !u.visibleToActiveTeam) {
        bar.root.style.display = 'none';
        bar.castBar.style.display = 'none';
        bar.lastCastSig = '';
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
        bar.castBar.style.display = 'none';
        bar.lastCastSig = '';
        continue;
      }
      bar.root.style.display = 'flex';
      bar.root.style.transform = `translate3d(${Math.round(proj.x)}px, ${Math.round(proj.y)}px, 0) translate(-50%, -100%)`;
      bar.root.classList.toggle('sw-unit-bar--blue', u.team === 'blue');
      bar.root.classList.toggle('sw-unit-bar--red', u.team === 'red');

      // Guided/sustained cast bar: channels always, or long windups (>=0.45s); brief auto-cast
      // windups stay clean and rely on the cheap ability-slot flash instead of cluttering the lane.
      const showCast =
        u.castRemainingSec > 0.001 &&
        (u.castPhase === 'channel' || (u.castPhase === 'windup' && u.castDurationSec >= 0.45));
      if (showCast) {
        bar.castBar.style.display = 'flex';
        bar.castBar.classList.toggle('sw-unit-cast--channel', u.castPhase === 'channel');
        const pctHalf = Math.round(Math.max(0, Math.min(1, u.castProgress)) * 200) / 2;
        const remain = Math.max(0, u.castRemainingSec);
        const castSig = `${u.castPhase}|${u.castAbilityId ?? ''}|${u.castLabel ?? ''}|${pctHalf}|${remain.toFixed(1)}`;
        if (castSig !== bar.lastCastSig) {
          bar.lastCastSig = castSig;
          bar.castName.textContent = u.castLabel ?? '施法';
          bar.castTime.textContent = `${u.castPhase === 'channel' ? '引导 ' : ''}${remain.toFixed(1)}s`;
          bar.castFill.style.width = `${pctHalf}%`;
        }
      } else if (bar.lastCastSig !== '' || bar.castBar.style.display !== 'none') {
        bar.castBar.style.display = 'none';
        bar.lastCastSig = '';
      }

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
        const roleKey = u.role ?? 'vanguard';
        if (roleKey !== bar.lastRole) {
          bar.lastRole = roleKey;
          bar.roleEl.innerHTML = getRoleSvg(roleKey, 'sw-unit-role-svg');
        }
        if (u.level !== bar.lastLv) {
          bar.lastLv = u.level;
          bar.lvEl.textContent = `${u.level}`;
        }
        const nextLabel = u.isPlayer
          ? `${u.label} · ${Math.round(u.hp)}${u.shield > 0 ? `+${Math.round(u.shield)}` : ''}`
          : `${u.label}`;
        if (nextLabel !== bar.lastLabel) {
          bar.lastLabel = nextLabel;
          bar.label.textContent = nextLabel;
        }
        if (u.isPlayer && snapshot.abilities.length > 0) {
          let readySum = 0;
          for (const ab of snapshot.abilities) {
            readySum +=
              ab.cooldownRemaining <= 0.05
                ? 1
                : 1 - Math.min(1, ab.cooldownRemaining / Math.max(0.1, ab.cooldownTotal));
          }
          const subPct = Math.round((readySum / snapshot.abilities.length) * 100);
          bar.subTrack.style.display = 'block';
          if (subPct !== bar.lastSubPct) {
            bar.lastSubPct = subPct;
            bar.subFill.style.width = `${subPct}%`;
          }
        } else {
          bar.subTrack.style.display = 'none';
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

      if (u.channeling) {
        // Dedicated cast bar above the HP bar shows ability, progress and remaining time.
        bar.ccBadge.style.display = 'none';
      } else if (u.stunned) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--stun';
        bar.ccBadge.textContent = '晕眩';
      } else if (u.debuffFlags.includes('silence')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--silence';
        bar.ccBadge.textContent = '沉默';
      } else if (u.debuffFlags.includes('root')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--root';
        bar.ccBadge.textContent = '禁锢';
      } else if (u.debuffFlags.includes('disarm')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--disarm';
        bar.ccBadge.textContent = '缴械';
      } else if (u.debuffFlags.includes('slow')) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--slow';
        bar.ccBadge.textContent = '减速';
      } else if (u.revealedInFog) {
        bar.ccBadge.style.display = 'inline-block';
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--revealed';
        bar.ccBadge.textContent = '暴露';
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
        bar.ccBadge.className = 'sw-cc-badge sw-cc-badge--stun';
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

    // 3. Emit floating combat text, vignette pulses & tactical kill feed once per sim tick.
    if (snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
      this.lastEventTick = snapshot.tick;
      const isTargetHidden = (targetId: number): boolean =>
        unitNameById.has(targetId) && !visibleUnitIds.has(targetId);
      for (const ev of snapshot.combatEvents) {
        if (ev.kind === 'damage') {
          if (isTargetHidden(ev.targetId)) continue;
          const isCrit = ev.amount >= 145;
          const text =
            ev.amount > 0 ? (isCrit ? `✦-${ev.amount}` : `-${ev.amount}`) : `吸收 ${ev.absorbed}`;
          const cls = isCrit
            ? 'sw-float--crit'
            : ev.damageType === 'magical'
              ? 'sw-float--magic'
              : ev.damageType === 'true'
                ? 'sw-float--true'
                : 'sw-float--phys';
          this.spawnFloat(
            text,
            ev.x,
            ev.y + 2.5,
            ev.z,
            cls,
            isCrit ? 1.05 : 0.86,
            isCrit ? 2.6 : 2.1,
            isCrit ? 1.72 : 1.4,
          );
          if (ev.targetId === 1 && ev.amount >= 75) {
            this.vignetteStrength = Math.min(
              1,
              this.vignetteStrength + Math.min(0.85, ev.amount / 180),
            );
          }
        } else if (ev.kind === 'miss') {
          if (isTargetHidden(ev.targetId)) continue;
          this.spawnFloat('MISS', ev.x, ev.y + 2.6, ev.z, 'sw-float--miss', 0.9, 1.8, 1.2);
        } else if (ev.kind === 'heal' && ev.amount > 0) {
          if (isTargetHidden(ev.targetId)) continue;
          this.spawnFloat(
            `+${ev.amount}`,
            ev.x,
            ev.y + 2.5,
            ev.z,
            'sw-float--heal',
            0.85,
            1.9,
            1.3,
          );
        } else if (ev.kind === 'wallSlam') {
          if (isTargetHidden(ev.targetId)) {
            const tgt = unitNameById.get(ev.targetId);
            if (tgt?.isHero) {
              this.pushFeed(`${tgt.label} 遭遇壁撞晕眩`, tgt.team === 'blue' ? 'red' : 'blue');
            }
            continue;
          }
          this.spawnFloat('壁撞!', ev.x, ev.y + 3.0, ev.z, 'sw-float--slam', 1.2, 2.7, 1.8);
          if (ev.targetId === 1) {
            this.vignetteStrength = Math.min(1, this.vignetteStrength + 0.72);
          }
          const tgt = unitNameById.get(ev.targetId);
          if (tgt?.isHero) {
            this.pushFeed(`${tgt.label} 遭遇壁撞晕眩`, tgt.team === 'blue' ? 'red' : 'blue');
          }
        } else if (ev.kind === 'shieldBreak') {
          if (isTargetHidden(ev.targetId)) continue;
          this.spawnFloat('破盾!', ev.x, ev.y + 2.9, ev.z, 'sw-float--shield', 1.05, 2.3, 1.55);
        } else if (ev.kind === 'dispel' && ev.removedCount > 0) {
          if (isTargetHidden(ev.targetId)) continue;
          this.spawnFloat('净化', ev.x, ev.y + 2.8, ev.z, 'sw-float--heal', 0.95, 2.0, 1.35);
        } else if (ev.kind === 'ccApplied' && ev.targetId === 1 && ev.durationSec >= 0.6) {
          this.vignetteStrength = Math.min(1, this.vignetteStrength + 0.42);
        } else if (ev.kind === 'death') {
          const victim = unitNameById.get(ev.victimId);
          if (victim?.isHero) {
            const killer = unitNameById.get(ev.killerId);
            const kName = killer ? killer.label : '防御塔';
            this.pushFeed(`${kName} 击杀 ${victim.label}`, victim.team === 'blue' ? 'red' : 'blue');
          }
        } else if (ev.kind === 'structureHit' && ev.damage > 0) {
          this.spawnFloat(
            ev.backdoorActive ? `-${ev.damage} 减伤` : `-${ev.damage}`,
            ev.x,
            ev.y + 1.2,
            ev.z,
            ev.backdoorActive ? 'sw-float--miss' : 'sw-float--phys',
            0.78,
            1.7,
            ev.damage >= 55 ? 1.28 : 1.05,
          );
        } else if (ev.kind === 'structureDestroyed') {
          const sideLabel = ev.team === 'blue' ? '蓝方' : '红方';
          const kindLabel = ev.isNexus
            ? '主水晶'
            : ev.structureId.endsWith('_crystal')
              ? '召唤水晶（超级兵已出动）'
              : '防御塔';
          this.pushFeed(`${sideLabel}${kindLabel}已被摧毁`, ev.team === 'blue' ? 'red' : 'blue');
        } else if (ev.kind === 'runeCaptured') {
          const teamLabel = ev.team === 'blue' ? '蓝方' : '红方';
          const picker = ev.pickerUnitId !== undefined ? unitNameById.get(ev.pickerUnitId) : null;
          const rDef = ev.runeKind ? RUNE_DEFS[ev.runeKind] : null;
          const rLabel = ev.runeLabel ?? rDef?.label ?? '神符';
          this.pushFeed(
            picker
              ? `${teamLabel}·${picker.label} 拾取了 ${rLabel}`
              : `${teamLabel}拾取了 ${rLabel}`,
            ev.team,
          );
          const floatTxt = rDef ? `${rDef.shortLabel}!` : '神符!';
          this.spawnFloat(floatTxt, ev.x, ev.y + 2.4, ev.z, 'sw-float--shield', 1.25, 2.2, 1.55);
        }
      }
    }

    // 4. Decay player hit vignette flash.
    if (this.vignetteStrength > 0.005) {
      this.vignetteStrength = Math.max(0, this.vignetteStrength - dt * 3.4);
      this.vignetteEl.style.opacity = `${(this.vignetteStrength * 0.68).toFixed(3)}`;
    } else if (this.vignetteStrength !== 0) {
      this.vignetteStrength = 0;
      this.vignetteEl.style.opacity = '0';
    }

    // 5. Advance parabolic pop-scale floating combat text.
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      if (!f) continue;
      f.elapsed += dt;
      if (f.elapsed >= f.duration) {
        f.el.remove();
        this.floats.splice(i, 1);
        continue;
      }
      const p = f.elapsed / f.duration;
      const lift = f.riseSpeed * f.elapsed * (1 - 0.35 * p);
      const proj = renderer.projectToScreen(f.worldX, f.worldY + lift, f.worldZ);
      if (!proj.visible) {
        f.el.style.display = 'none';
        continue;
      }
      const popT = Math.min(1, f.elapsed / 0.12);
      const scale = f.peakScale + (1 - f.peakScale) * (1 - (1 - popT) * (1 - popT));
      const sx = Math.round(proj.x + f.offsetX + f.velX * f.elapsed);
      const sy = Math.round(proj.y);
      f.el.style.display = 'block';
      f.el.style.opacity = `${Math.max(0, 1 - Math.max(0, p - 0.45) / 0.55).toFixed(2)}`;
      f.el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%) scale(${scale.toFixed(2)})`;
    }

    // 6. Decay tactical kill/objective feed items.
    for (let i = this.feedItems.length - 1; i >= 0; i--) {
      const item = this.feedItems[i];
      if (!item) continue;
      item.remaining -= dt;
      if (item.remaining <= 0) {
        item.el.remove();
        this.feedItems.splice(i, 1);
      } else if (item.remaining < 0.55) {
        item.el.style.opacity = `${Math.max(0, item.remaining / 0.55).toFixed(2)}`;
      }
    }

    // 7. World-projected Dota 2 river rune hover tooltip
    const hovered = this.hoveredRune;
    const runeKind = hovered?.runeKind;
    if (hovered && hovered.state === 'active' && runeKind) {
      const proj = renderer.projectToScreen(hovered.x, 0.9, hovered.z);
      if (proj.visible) {
        const def = RUNE_DEFS[runeKind];
        const col = `#${def.colorHex.toString(16).padStart(6, '0')}`;
        this.runeHoverEl.style.display = 'block';
        this.runeHoverEl.style.setProperty('--rune-col', col);
        this.runeHoverEl.style.left = `${Math.round(proj.x)}px`;
        this.runeHoverEl.style.top = `${Math.round(proj.y)}px`;
        this.runeHoverTitleEl.textContent = `${def.label} · 右键立即拾取`;
        this.runeHoverDescEl.textContent = def.description;
      } else {
        this.runeHoverEl.style.display = 'none';
      }
    } else {
      this.runeHoverEl.style.display = 'none';
    }
  }

  private pushFeed(text: string, accentTeam: 'blue' | 'red'): void {
    const el = document.createElement('div');
    el.className = `sw-feed-item sw-feed-item--${accentTeam}`;
    el.textContent = text;
    this.feedRoot.prepend(el);
    this.feedItems.unshift({ el, remaining: 3.6 });
    while (this.feedItems.length > MAX_FEED_ITEMS) {
      const oldest = this.feedItems.pop();
      oldest?.el.remove();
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
    const castBar = document.createElement('div');
    castBar.className = 'sw-unit-cast';
    castBar.style.display = 'none';
    const castHead = document.createElement('div');
    castHead.className = 'sw-unit-cast-head';
    const castName = document.createElement('span');
    castName.className = 'sw-unit-cast-name';
    const castTime = document.createElement('span');
    castTime.className = 'sw-unit-cast-time';
    castHead.append(castName, castTime);
    const castTrack = document.createElement('div');
    castTrack.className = 'sw-unit-cast-track';
    const castFill = document.createElement('div');
    castFill.className = 'sw-unit-cast-fill';
    castTrack.append(castFill);
    castBar.append(castHead, castTrack);
    const label = document.createElement('span');
    label.className = 'sw-unit-hp-label';

    const row = document.createElement('div');
    row.className = 'sw-unit-row';
    const roleEl = document.createElement('span');
    roleEl.className = 'sw-unit-role';
    roleEl.style.display = isHero ? 'inline-flex' : 'none';
    const lvEl = document.createElement('span');
    lvEl.className = 'sw-unit-lv';
    lvEl.style.display = isHero ? 'inline-flex' : 'none';

    const trackCol = document.createElement('div');
    trackCol.className = 'sw-unit-track-col';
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

    const subTrack = document.createElement('div');
    subTrack.className = 'sw-unit-sub-track';
    subTrack.style.display = 'none';
    const subFill = document.createElement('div');
    subFill.className = 'sw-unit-sub-fill';
    subTrack.append(subFill);
    trackCol.append(track, subTrack);

    row.append(roleEl, trackCol, lvEl);
    root.append(castBar, ccBadge, label, row);
    return {
      root,
      ghostFill,
      hpFill,
      shieldFill,
      subTrack,
      subFill,
      ticksEl,
      label,
      roleEl,
      lvEl,
      ccBadge,
      castBar,
      castName,
      castTime,
      castFill,
      lastCastSig: '',
      lastLabel: '',
      lastRole: '',
      lastHpPct: -1,
      lastGhostPct: -1,
      lastShieldPct: -1,
      lastSubPct: -1,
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
    peakScale: number,
  ): void {
    this.floatSeq++;
    const side = this.floatSeq % 2 === 0 ? 1 : -1;
    const spread = ((this.floatSeq * 17) % 14) + 6;
    const el = document.createElement('span');
    el.className = `sw-float-text ${className}`;
    el.textContent = text;
    this.floatRoot.append(el);
    this.floats.push({
      el,
      worldX: x,
      worldY: y,
      worldZ: z,
      offsetX: side * spread * 0.5,
      velX: side * (16 + spread),
      elapsed: 0,
      duration,
      riseSpeed,
      peakScale,
    });
  }
}
