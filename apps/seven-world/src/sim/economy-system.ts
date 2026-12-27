import type { StatBlock } from '../data/combat-defs';
import type { GameModeConfig } from '../data/game-mode';
import {
  ITEMS_BY_ID,
  MAX_ACTIVE_ITEM_SLOTS,
  MAX_INVENTORY_SLOTS,
  SELL_REFUND_RATIO,
  type ItemDef,
} from '../data/items-defs';
import type { InventorySlotSnapshot } from './sim-types';
import { computeCooldownScale } from './stats-and-modifiers';

/** Hero economy, XP/leveling, 4-slot shop (max-2 active), and stat bonuses (Layer 2: headless). */

export interface InventoryItemState {
  readonly item: ItemDef;
  cooldownRemaining: number;
}

export class EconomySystem {
  public gold: number;
  public level: number;
  public xp = 0;
  public airdropRemainingSec = 0;
  public readonly slots: InventoryItemState[] = [];

  public constructor(private readonly mode: GameModeConfig) {
    this.gold = mode.startingGold;
    this.level = mode.startingLevel;
  }

  public reset(): void {
    this.gold = this.mode.startingGold;
    this.level = this.mode.startingLevel;
    this.xp = 0;
    this.airdropRemainingSec = 0;
    this.slots.length = 0;
  }

  public getXpToNextLevel(): number {
    return this.level >= 18 ? 0 : 120 + (this.level - 1) * 85;
  }

  public addXp(amount: number): boolean {
    if (this.level >= 18 || amount <= 0) return false;
    this.xp += amount;
    let leveled = false;
    while (this.level < 18 && this.xp >= this.getXpToNextLevel()) {
      this.xp -= this.getXpToNextLevel();
      this.level++;
      leveled = true;
    }
    if (this.level >= 18) this.xp = 0;
    return leveled;
  }

  public tick(dt: number, matchPlaying: boolean): boolean {
    if (this.airdropRemainingSec > 0) {
      this.airdropRemainingSec = Math.max(0, this.airdropRemainingSec - dt);
    }
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s && s.cooldownRemaining > 0) {
        s.cooldownRemaining = Math.max(0, s.cooldownRemaining - dt);
      }
    }
    if (!matchPlaying) return false;
    this.gold += this.mode.passiveGoldPerSec * dt;
    return this.addXp(this.mode.passiveXpPerSec * dt);
  }

  public openAirdropWindow(): void {
    this.airdropRemainingSec = Math.max(
      this.airdropRemainingSec,
      this.mode.shopRules.airdropWindowSec,
    );
  }

  public canShopNow(inShopZone: boolean, isAlive: boolean): boolean {
    if (inShopZone && this.mode.shopRules.allowAtFountain) return true;
    if (!isAlive && this.mode.shopRules.allowWhileDead) return true;
    if (this.airdropRemainingSec > 0) return true;
    return false;
  }

  public getActiveCount(): number {
    let n = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]?.item.active) n++;
    }
    return n;
  }

  public getActiveSlotIndices(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]?.item.active) out.push(i);
    }
    return out;
  }

  public buyItem(itemId: string, canShop: boolean): boolean {
    if (!canShop) return false;
    const item = ITEMS_BY_ID.get(itemId);
    if (!item) return false;
    if (this.slots.length >= MAX_INVENTORY_SLOTS) return false;
    if (
      item.active &&
      this.getActiveCount() >= Math.min(MAX_ACTIVE_ITEM_SLOTS, this.mode.maxActiveItems)
    ) {
      return false;
    }
    if (this.gold < item.cost) return false;
    this.gold -= item.cost;
    this.slots.push({ item, cooldownRemaining: 0 });
    return true;
  }

  public sellItem(slotIndex: number, canShop: boolean): boolean {
    if (!canShop) return false;
    const entry = this.slots[slotIndex];
    if (!entry) return false;
    this.gold += Math.round(entry.item.cost * SELL_REFUND_RATIO);
    this.slots.splice(slotIndex, 1);
    return true;
  }

  public getBonusVsShieldMultiplier(): number {
    let best = 1.0;
    for (let i = 0; i < this.slots.length; i++) {
      const m = this.slots[i]?.item.bonusVsShieldMultiplier;
      if (m && m > best) best = m;
    }
    return best;
  }

  public hasGrievousOnHit(): boolean {
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]?.item.applyGrievousOnHit) return true;
    }
    return false;
  }

  public notifyHeroDamageTaken(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      const dmgCd = s?.item.damageCooldownSec;
      if (s && dmgCd && dmgCd > 0) {
        s.cooldownRemaining = Math.max(s.cooldownRemaining, dmgCd);
      }
    }
  }

  public buildEffectiveBaseStats(archetypeBase: StatBlock): StatBlock {
    const lvlBonus = Math.max(0, this.level - this.mode.startingLevel);
    const out: StatBlock = {
      maxHp: archetypeBase.maxHp + lvlBonus * 92,
      attackDamage: archetypeBase.attackDamage + lvlBonus * 4.5,
      abilityPower: archetypeBase.abilityPower + lvlBonus * 2.0,
      armor: archetypeBase.armor + lvlBonus * 3.8,
      magicResist: archetypeBase.magicResist + lvlBonus * 1.6,
      moveSpeed: archetypeBase.moveSpeed,
      attackSpeed: archetypeBase.attackSpeed + lvlBonus * 0.028,
      attackRange: archetypeBase.attackRange,
      cooldownHaste: archetypeBase.cooldownHaste,
      tenacity: archetypeBase.tenacity,
    };

    for (let i = 0; i < this.slots.length; i++) {
      const entry = this.slots[i];
      if (!entry) continue;
      for (const sm of entry.item.stats) {
        if (sm.op === 'add') {
          out[sm.stat] += sm.value;
        } else {
          out[sm.stat] *= 1 + sm.value;
        }
      }
    }
    return out;
  }

  public getSnapshots(cooldownHaste: number): InventorySlotSnapshot[] {
    const scale = computeCooldownScale(cooldownHaste);
    const activeKeys: readonly string[] = ['C', 'F'];
    let activeSeen = 0;
    return this.slots.map((entry, idx) => {
      const hasActive = Boolean(entry.item.active);
      const activeKey = hasActive ? (activeKeys[activeSeen++] ?? null) : null;
      return {
        slotIndex: idx,
        itemId: entry.item.id,
        label: entry.item.label,
        tier: entry.item.tier,
        hasActive,
        activeKey,
        cooldownRemaining: entry.cooldownRemaining,
        cooldownTotal: entry.item.active ? entry.item.active.cooldownSec * scale : 0,
      };
    });
  }
}
