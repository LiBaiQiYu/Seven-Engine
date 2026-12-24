import type { AbilitySlot } from '../data/combat-defs';
import { AUGMENTS_BY_ID } from '../data/augments-defs';
import { HEROES_BY_ID } from '../data/heroes-defs';
import type { SimWorldSnapshot } from '../sim/sim-types';

export interface DotaHudCallbacks {
  onCastAbility(slot: AbilitySlot): void;
  onResetDummies(): void;
  onUseActiveItem(activeIndex: number): void;
  onSellItem(slotIndex: number): void;
  onToggleShop(): void;
  onToggleMute(): boolean;
}

interface AbilitySlotEls {
  btn: HTMLButtonElement;
  nameEl: HTMLElement;
  cdMask: HTMLElement;
  cdText: HTMLElement;
}

const SLOT_ORDER: readonly AbilitySlot[] = ['q', 'w', 'e', 'r', 'd'];

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Dota 2-inspired tactical HUD:
 * - Top-center team hero scoreboard + match clock, wave, Tidal Rune & airdrop status
 * - Bottom-center main console dock: Portrait/Level + Stats | Abilities + wide HP/Shield/XP bars | 2x2 Items + Gold/Shop
 */
export class DotaHud {
  private readonly topBlueEl: HTMLElement;
  private readonly topRedEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly subClockEl: HTMLElement;
  private readonly airdropEl: HTMLElement;

  private readonly portraitEl: HTMLElement;
  private readonly portraitLvEl: HTMLElement;
  private readonly portraitNameEl: HTMLElement;
  private readonly portraitRoleEl: HTMLElement;
  private readonly statVals = new Map<string, HTMLElement>();

  private readonly slotEls = new Map<AbilitySlot, AbilitySlotEls>();
  private readonly resetBtn: HTMLButtonElement;

  private readonly hpFillEl: HTMLElement;
  private readonly hpGhostEl: HTMLElement;
  private readonly shieldFillEl: HTMLElement;
  private readonly hpTicksEl: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly xpFillEl: HTMLElement;
  private readonly xpTextEl: HTMLElement;

  private readonly itemGridEl: HTMLElement;
  private readonly goldEl: HTMLElement;
  private readonly shopBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly inspectCard: HTMLElement;
  private inspectedUnitId: number | null = null;
  private lastInspectSig = '';

  private lastTopSig = '';
  private lastInvSig = '';
  private lastHeroId = '';
  private ghostHp = 0;
  private ghostHoldSec = 0;
  private lastHp = -1;

  public constructor(
    root: HTMLElement,
    private readonly callbacks: DotaHudCallbacks,
  ) {
    // ---- Top-center Dota 2 scoreboard ----
    const topWrap = document.createElement('div');
    topWrap.className = 'sw-dota-top';
    this.topBlueEl = document.createElement('div');
    this.topBlueEl.className = 'sw-dota-team sw-dota-team--blue';

    const clockWrap = document.createElement('div');
    clockWrap.className = 'sw-dota-clock-box';
    const clockTopRow = document.createElement('div');
    clockTopRow.style.display = 'flex';
    clockTopRow.style.alignItems = 'center';
    clockTopRow.style.gap = '6px';
    this.clockEl = document.createElement('div');
    this.clockEl.className = 'sw-dota-clock';
    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'sw-dota-mute';
    this.muteBtn.textContent = '♪';
    this.muteBtn.title = '切换音效开关';
    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.classList.toggle('sw-dota-mute--off', muted);
    });
    clockTopRow.append(this.clockEl, this.muteBtn);
    this.subClockEl = document.createElement('div');
    this.subClockEl.className = 'sw-dota-clock-sub';
    this.airdropEl = document.createElement('div');
    this.airdropEl.className = 'sw-dota-airdrop';
    this.airdropEl.style.display = 'none';
    clockWrap.append(clockTopRow, this.subClockEl, this.airdropEl);

    this.topRedEl = document.createElement('div');
    this.topRedEl.className = 'sw-dota-team sw-dota-team--red';
    topWrap.append(this.topBlueEl, clockWrap, this.topRedEl);

    // ---- Bottom-center Dota 2 console dock ----
    const dock = document.createElement('div');
    dock.className = 'sw-dota-dock';

    // Left wing: Hero Portrait + 2x3 Stats
    const leftWing = document.createElement('div');
    leftWing.className = 'sw-dota-left';
    this.portraitEl = document.createElement('div');
    this.portraitEl.className = 'sw-dota-portrait';
    this.portraitLvEl = document.createElement('div');
    this.portraitLvEl.className = 'sw-dota-lv';
    this.portraitNameEl = document.createElement('div');
    this.portraitNameEl.className = 'sw-dota-portrait-name';
    this.portraitRoleEl = document.createElement('div');
    this.portraitRoleEl.className = 'sw-dota-portrait-role';
    this.portraitEl.append(this.portraitNameEl, this.portraitRoleEl, this.portraitLvEl);

    const statsGrid = document.createElement('div');
    statsGrid.className = 'sw-dota-stats';
    const statDefs: readonly { key: string; label: string }[] = [
      { key: 'ad', label: '攻' },
      { key: 'ap', label: '法' },
      { key: 'ar', label: '甲' },
      { key: 'mr', label: '抗' },
      { key: 'ms', label: '速' },
      { key: 'as', label: '频' },
    ];
    for (const sd of statDefs) {
      const cell = document.createElement('div');
      cell.className = 'sw-dota-stat';
      const lbl = document.createElement('span');
      lbl.className = 'sw-dota-stat-lbl';
      lbl.textContent = sd.label;
      const val = document.createElement('span');
      val.className = 'sw-dota-stat-val';
      val.textContent = '0';
      cell.append(lbl, val);
      statsGrid.append(cell);
      this.statVals.set(sd.key, val);
    }
    leftWing.append(this.portraitEl, statsGrid);

    // Center core: Q/W/E/R/D abilities + wide HP bar + XP bar
    const center = document.createElement('div');
    center.className = 'sw-dota-center';
    const abRow = document.createElement('div');
    abRow.className = 'sw-dota-abilities';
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
      abRow.append(btn);
      this.slotEls.set(slot, { btn, nameEl, cdMask, cdText });
    }
    this.resetBtn = document.createElement('button');
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'sw-ability-reset';
    this.resetBtn.textContent = '重置靶桩';
    this.resetBtn.addEventListener('click', () => this.callbacks.onResetDummies());
    abRow.append(this.resetBtn);

    const hpTrack = document.createElement('div');
    hpTrack.className = 'sw-dota-hp-track';
    this.hpGhostEl = document.createElement('div');
    this.hpGhostEl.className = 'sw-unit-hp-ghost';
    this.hpFillEl = document.createElement('div');
    this.hpFillEl.className = 'sw-dota-hp-fill';
    this.shieldFillEl = document.createElement('div');
    this.shieldFillEl.className = 'sw-dota-shield-fill';
    this.hpTicksEl = document.createElement('div');
    this.hpTicksEl.className = 'sw-unit-ticks';
    this.hpTextEl = document.createElement('div');
    this.hpTextEl.className = 'sw-dota-hp-text';
    hpTrack.append(this.hpGhostEl, this.hpFillEl, this.shieldFillEl, this.hpTicksEl, this.hpTextEl);

    const xpTrack = document.createElement('div');
    xpTrack.className = 'sw-dota-xp-track';
    this.xpFillEl = document.createElement('div');
    this.xpFillEl.className = 'sw-dota-xp-fill';
    this.xpTextEl = document.createElement('div');
    this.xpTextEl.className = 'sw-dota-xp-text';
    xpTrack.append(this.xpFillEl, this.xpTextEl);

    center.append(abRow, hpTrack, xpTrack);

    // Right wing: 2x2 items + gold / shop
    const rightWing = document.createElement('div');
    rightWing.className = 'sw-dota-right';
    this.itemGridEl = document.createElement('div');
    this.itemGridEl.className = 'sw-dota-items';
    const shopCol = document.createElement('div');
    shopCol.className = 'sw-dota-shop-col';
    this.goldEl = document.createElement('div');
    this.goldEl.className = 'sw-dota-gold';
    this.shopBtn = document.createElement('button');
    this.shopBtn.type = 'button';
    this.shopBtn.className = 'sw-dota-shop-btn';
    this.shopBtn.textContent = '商店 (B)';
    this.shopBtn.addEventListener('click', () => this.callbacks.onToggleShop());
    shopCol.append(this.goldEl, this.shopBtn);
    rightWing.append(this.itemGridEl, shopCol);

    dock.append(leftWing, center, rightWing);

    this.inspectCard = document.createElement('div');
    this.inspectCard.className = 'sw-dota-inspect';
    this.inspectCard.style.display = 'none';

    root.append(topWrap, dock, this.inspectCard);
  }

  public setInspectedUnit(unitId: number | null): void {
    this.inspectedUnitId = unitId;
    if (unitId === null) {
      this.inspectCard.style.display = 'none';
      this.lastInspectSig = '';
    }
  }

  public update(snapshot: SimWorldSnapshot, dt: number): void {
    // 1. Top scoreboard clock & wave/rune
    this.clockEl.textContent = `${formatClock(snapshot.simTimeSec)}${snapshot.overloadActive ? ' 过载' : ''}`;
    const tr = snapshot.tidalRune;
    const runeTxt =
      tr.state === 'active'
        ? `符印:${tr.label ?? '浅滩'}`
        : tr.state === 'telegraph'
          ? `符印预告 ${Math.ceil(tr.timerSec)}s`
          : `符印 ${Math.ceil(tr.timerSec)}s`;
    this.subClockEl.textContent = `波${snapshot.waveCount} (${Math.ceil(snapshot.nextWaveSec)}s) · ${runeTxt}`;
    if (snapshot.airdropRemainingSec > 0.1) {
      this.airdropEl.style.display = 'block';
      this.airdropEl.textContent = `空投买装 ${snapshot.airdropRemainingSec.toFixed(1)}s`;
    } else {
      this.airdropEl.style.display = 'none';
    }

    const heroes = snapshot.units.filter((u) => u.isHero);
    const topSig = heroes
      .map(
        (h) =>
          `${h.id}:${h.team}:${h.alive ? Math.round((h.hp / Math.max(1, h.maxHp)) * 20) : `d${Math.ceil(h.respawnRemaining)}`}`,
      )
      .join('|');
    if (topSig !== this.lastTopSig) {
      this.lastTopSig = topSig;
      this.renderTeamChips(
        this.topBlueEl,
        heroes.filter((h) => h.team === 'blue'),
      );
      this.renderTeamChips(
        this.topRedEl,
        heroes.filter((h) => h.team === 'red'),
      );
    }

    // 2. Portrait & stats
    const player = snapshot.units.find((u) => u.isPlayer);
    const heroId = snapshot.heroDraft.selectedHeroId;
    if (heroId !== this.lastHeroId) {
      this.lastHeroId = heroId;
      const hd = HEROES_BY_ID.get(heroId);
      if (hd) {
        this.portraitEl.style.setProperty('--hero-tint', hexToCss(hd.tintHex));
        this.portraitNameEl.textContent = hd.label;
        this.portraitRoleEl.textContent = hd.roleLabel;
      } else {
        this.portraitNameEl.textContent = player?.label ?? '先锋';
        this.portraitRoleEl.textContent = '英雄';
      }
    }
    this.portraitLvEl.textContent = `${snapshot.level}`;

    const ps = snapshot.playerStats as SimWorldSnapshot['playerStats'] | undefined;
    if (ps) {
      this.setStat('ad', `${Math.round(ps.attackDamage)}`);
      this.setStat('ap', `${Math.round(ps.abilityPower)}`);
      this.setStat('ar', `${Math.round(ps.armor)}`);
      this.setStat('mr', `${Math.round(ps.magicResist)}`);
      this.setStat('ms', ps.moveSpeed.toFixed(1));
      this.setStat('as', ps.attackSpeed.toFixed(2));
    }

    // 3. Abilities
    this.resetBtn.style.display = snapshot.matchLoop ? 'none' : 'inline-flex';
    for (const ab of snapshot.abilities) {
      const els = this.slotEls.get(ab.slot);
      if (!els) continue;
      if (els.nameEl.textContent !== ab.label) els.nameEl.textContent = ab.label;
      els.btn.title = `${ab.label} (${ab.slot.toUpperCase()}) · 冷却 ${ab.cooldownTotal.toFixed(1)}s${ab.range > 0 ? ` · 射程 ${ab.range}m` : ''}`;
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

    // 4. Wide Dota 2 HP bar with white delayed damage-drain
    if (player) {
      const hp = player.alive ? player.hp : 0;
      const maxHp = Math.max(1, player.maxHp);
      if (this.lastHp < 0 || hp > this.ghostHp) {
        this.ghostHp = hp;
        this.ghostHoldSec = 0;
      } else if (hp < this.lastHp) {
        this.ghostHp = Math.max(this.ghostHp, this.lastHp);
        this.ghostHoldSec = 0.24;
      } else if (this.ghostHoldSec > 0) {
        this.ghostHoldSec = Math.max(0, this.ghostHoldSec - dt);
      } else if (this.ghostHp > hp) {
        const rate = Math.max(maxHp * 0.65, (this.ghostHp - hp) * 7.5);
        this.ghostHp = Math.max(hp, this.ghostHp - rate * dt);
      }
      this.lastHp = hp;

      const denom = Math.max(maxHp, hp + player.shield, this.ghostHp);
      this.hpFillEl.style.width = `${(hp / denom) * 100}%`;
      this.hpGhostEl.style.width = `${(this.ghostHp / denom) * 100}%`;
      this.shieldFillEl.style.left = `${(hp / denom) * 100}%`;
      this.shieldFillEl.style.width = `${(player.shield / denom) * 100}%`;

      const seg250 = Math.max(6, (250 / denom) * 100);
      const seg1000 = Math.max(18, (1000 / denom) * 100);
      this.hpTicksEl.style.setProperty('--hp-seg-250', `${seg250.toFixed(2)}%`);
      this.hpTicksEl.style.setProperty('--hp-seg-1000', `${seg1000.toFixed(2)}%`);

      this.hpTextEl.textContent = player.alive
        ? `${Math.round(hp)}${player.shield > 0 ? ` (+${Math.round(player.shield)})` : ''} / ${Math.round(maxHp)}`
        : `阵亡 · ${player.respawnRemaining.toFixed(1)}s 后复活`;
    }

    const xpPct =
      snapshot.xpToNext > 0 ? Math.min(100, (snapshot.xp / snapshot.xpToNext) * 100) : 100;
    this.xpFillEl.style.width = `${xpPct.toFixed(1)}%`;
    this.xpTextEl.textContent =
      snapshot.xpToNext > 0 ? `XP ${snapshot.xp} / ${snapshot.xpToNext}` : 'MAX LEVEL';

    // 5. Gold & 2x2 items
    this.goldEl.textContent = `${snapshot.gold}g`;
    this.shopBtn.classList.toggle('sw-dota-shop-btn--open', snapshot.canShopNow);

    const invSig = snapshot.inventory
      .map(
        (s) =>
          `${s.slotIndex}:${s.itemId}:${s.activeKey ?? ''}:${Math.ceil(s.cooldownRemaining * 10)}`,
      )
      .join('|');
    if (invSig !== this.lastInvSig) {
      this.lastInvSig = invSig;
      this.itemGridEl.replaceChildren();
      let activeIdx = 0;
      for (let i = 0; i < 4; i++) {
        const slot = snapshot.inventory[i];
        const el = document.createElement('button');
        el.type = 'button';
        el.className = slot ? 'sw-inv-slot sw-inv-slot--filled' : 'sw-inv-slot';
        if (slot) {
          const curActive = activeIdx;
          if (slot.hasActive) activeIdx++;
          el.textContent = slot.label.slice(0, 3);
          el.title = `${slot.label}${slot.activeKey ? ` (${slot.activeKey})` : ''} · 右键出售`;
          if (slot.activeKey) {
            const key = document.createElement('span');
            key.className = 'sw-inv-key';
            key.textContent = slot.activeKey;
            el.append(key);
          }
          if (slot.cooldownRemaining > 0.05) {
            const cd = document.createElement('span');
            cd.className = 'sw-inv-cd';
            cd.textContent = slot.cooldownRemaining.toFixed(0);
            el.append(cd);
          }
          el.addEventListener('click', () => {
            if (slot.hasActive) this.callbacks.onUseActiveItem(curActive);
          });
          el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.callbacks.onSellItem(slot.slotIndex);
          });
        }
        this.itemGridEl.append(el);
      }
    }

    // 6. Left-click Unit Query Card (exposes enemy stats & augments cleanly)
    this.updateInspectCard(snapshot);
  }

  private updateInspectCard(snapshot: SimWorldSnapshot): void {
    if (this.inspectedUnitId === null) return;
    const u = snapshot.units.find((x) => x.id === this.inspectedUnitId);
    if (!u || !u.alive || !u.visibleToActiveTeam || u.isPlayer) {
      this.inspectCard.style.display = 'none';
      this.lastInspectSig = '';
      return;
    }
    const sig = `${u.id}:${Math.round(u.hp)}:${Math.round(u.shield)}:${u.level}:${u.augmentIds.join(',')}`;
    if (sig === this.lastInspectSig) return;
    this.lastInspectSig = sig;
    this.inspectCard.style.display = 'flex';
    this.inspectCard.replaceChildren();

    const head = document.createElement('div');
    head.className = 'sw-dota-inspect-head';
    const name = document.createElement('span');
    name.className = 'sw-title';
    name.textContent = `${u.label} (Lv.${u.level})`;
    const teamBadge = document.createElement('span');
    teamBadge.className = u.team === 'red' ? 'sw-badge sw-badge--red' : 'sw-badge';
    teamBadge.textContent = u.team === 'red' ? '敌方' : '友方';
    head.append(name, teamBadge);

    const hpLine = document.createElement('div');
    hpLine.className = 'sw-mono';
    hpLine.textContent = `HP ${Math.round(u.hp)} / ${Math.round(u.maxHp)}${u.shield > 0 ? ` (+${Math.round(u.shield)})` : ''}`;

    const statLine = document.createElement('div');
    statLine.className = 'sw-mono';
    statLine.textContent = `攻${Math.round(u.stats.attackDamage)} 法${Math.round(u.stats.abilityPower)} 甲${Math.round(u.stats.armor)} 抗${Math.round(u.stats.magicResist)} 速${u.stats.moveSpeed.toFixed(1)}`;

    this.inspectCard.append(head, hpLine, statLine);

    if (u.augmentIds.length > 0) {
      const augRow = document.createElement('div');
      augRow.className = 'sw-dota-inspect-augs';
      for (const id of u.augmentIds) {
        const def = AUGMENTS_BY_ID.get(id);
        if (!def) continue;
        const b = document.createElement('span');
        b.className = `sw-badge ${def.tier === 3 ? 'sw-badge--amber' : def.tier === 2 ? 'sw-badge--green' : ''}`;
        b.title = def.description;
        b.textContent = `T${def.tier} ${def.label}`;
        augRow.append(b);
      }
      this.inspectCard.append(augRow);
    }
  }

  private renderTeamChips(container: HTMLElement, list: SimWorldSnapshot['units']): void {
    container.replaceChildren();
    for (const h of list) {
      const chip = document.createElement('div');
      chip.className = `sw-dota-hero-chip${h.isPlayer ? ' sw-dota-hero-chip--self' : ''}${h.alive ? '' : ' sw-dota-hero-chip--dead'}`;
      chip.style.setProperty('--hero-tint', hexToCss(h.tintHex));
      const lbl = document.createElement('div');
      lbl.className = 'sw-dota-chip-name';
      lbl.textContent = h.alive ? h.label.slice(0, 2) : `${Math.ceil(h.respawnRemaining)}s`;
      const bar = document.createElement('div');
      bar.className = 'sw-dota-chip-hp';
      const fill = document.createElement('div');
      fill.className = 'sw-dota-chip-hp-fill';
      fill.style.width = `${h.alive ? Math.round((h.hp / Math.max(1, h.maxHp)) * 100) : 0}%`;
      bar.append(fill);
      chip.append(lbl, bar);
      container.append(chip);
    }
  }

  private setStat(key: string, value: string): void {
    const el = this.statVals.get(key);
    if (el && el.textContent !== value) el.textContent = value;
  }
}
