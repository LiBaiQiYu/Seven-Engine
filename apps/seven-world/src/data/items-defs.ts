import type { AbilityDef, ModifierDef, StatModifierEntry, UnitArchetypeDef } from './combat-defs';
import { SLOW_BOLT_DEBUFF } from './combat-defs';
import type { StructureKind } from './map-blueprint';

/** Declarative M2 items (4-slot, max-2 active), minion archetypes, and structure combat stats. */

export interface ItemDef {
  readonly id: string;
  readonly label: string;
  readonly tier: 1 | 2;
  readonly cost: number;
  readonly description: string;
  readonly stats: readonly StatModifierEntry[];
  readonly bonusVsShieldMultiplier?: number | undefined;
  readonly damageCooldownSec?: number | undefined;
  readonly applyGrievousOnHit?: boolean | undefined;
  readonly active?: AbilityDef | undefined;
}

export interface StructureCombatStats {
  readonly maxHp: number;
  readonly armor: number;
  readonly attackDamage: number;
  readonly attackCooldownSec: number;
  readonly projectileSpeed: number;
  readonly goldBounty: number;
}

export const MAX_INVENTORY_SLOTS = 4;
export const MAX_ACTIVE_ITEM_SLOTS = 2;
export const SELL_REFUND_RATIO = 0.7;
export const GRIEVOUS_HEAL_MULTIPLIER = 0.6;

export const STASIS_HOURGLASS_BUFF: ModifierDef = {
  id: 'buff_stasis_hourglass',
  label: '金身凝滞',
  polarity: 'buff',
  dispelTier: 'undispellable',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 2.0,
  statusFlags: ['stasis', 'invulnerable', 'untargetable'],
};

export const GRIEVOUS_WOUNDS_DEBUFF: ModifierDef = {
  id: 'debuff_grievous_wounds',
  label: '重伤',
  polarity: 'debuff',
  dispelTier: 'basic',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 3.0,
  statusFlags: ['grievous'],
};

export const COMBAT_EXPOSURE_MAX_RANGE = 28.0;

export const ATTACK_EXPOSURE_DEBUFF: ModifierDef = {
  id: 'debuff_attack_exposure',
  label: '开火暴露',
  polarity: 'debuff',
  dispelTier: 'undispellable',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 2.0,
  statusFlags: ['revealed'],
};

export const TIDAL_BLESSING_BUFF: ModifierDef = {
  id: 'buff_tidal_blessing',
  label: '潮汐赐福',
  polarity: 'buff',
  dispelTier: 'undispellable',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 20.0,
  statMods: [
    { stat: 'moveSpeed', op: 'mul', value: 0.22 },
    { stat: 'attackDamage', op: 'add', value: 20 },
    { stat: 'abilityPower', op: 'add', value: 26 },
    { stat: 'cooldownHaste', op: 'add', value: 15 },
  ],
};

export const M2_ITEMS: readonly ItemDef[] = [
  // Tier 1 core components
  {
    id: 'item_longsword',
    label: '长剑',
    tier: 1,
    cost: 350,
    description: '+14 攻击力',
    stats: [{ stat: 'attackDamage', op: 'add', value: 14 }],
  },
  {
    id: 'item_cloth_armor',
    label: '布甲',
    tier: 1,
    cost: 300,
    description: '+18 护甲',
    stats: [{ stat: 'armor', op: 'add', value: 18 }],
  },
  {
    id: 'item_null_mantle',
    label: '抗魔斗篷',
    tier: 1,
    cost: 300,
    description: '+18 魔抗',
    stats: [{ stat: 'magicResist', op: 'add', value: 18 }],
  },
  {
    id: 'item_ruby_crystal',
    label: '红水晶',
    tier: 1,
    cost: 400,
    description: '+180 生命',
    stats: [{ stat: 'maxHp', op: 'add', value: 180 }],
  },

  // Tier 2 tactical items (active items reuse AbilityDef primitives)
  {
    id: 'item_force_staff',
    label: '推推杖',
    tier: 2,
    cost: 1100,
    description: '+12 急速 +150 生命 · 主动：短距冲刺 (16s)',
    stats: [
      { stat: 'cooldownHaste', op: 'add', value: 12 },
      { stat: 'maxHp', op: 'add', value: 150 },
    ],
    active: {
      id: 'active_force_staff',
      slot: 'r',
      label: '推推杖',
      castType: 'instant',
      windupSec: 0,
      cooldownSec: 16.0,
      range: 6.5,
      mechanicTags: ['dash'],
      primitives: [{ kind: 'dash', maxDistance: 6.5, speed: 30, canCrossCliff: false }],
    },
  },
  {
    id: 'item_shieldbreaker',
    label: '破盾重刃',
    tier: 2,
    cost: 1200,
    description: '+32 攻击力 · 被动：对护盾造成 200% 伤害',
    stats: [{ stat: 'attackDamage', op: 'add', value: 32 }],
    bonusVsShieldMultiplier: 2.0,
  },
  {
    id: 'item_purifier_locket',
    label: '净世挂坠',
    tier: 2,
    cost: 1150,
    description: '+20 魔抗 +200 生命 · 主动：强驱散+220护盾 (22s)',
    stats: [
      { stat: 'magicResist', op: 'add', value: 20 },
      { stat: 'maxHp', op: 'add', value: 200 },
    ],
    active: {
      id: 'active_purifier_locket',
      slot: 'd',
      label: '净世挂坠',
      castType: 'instant',
      windupSec: 0,
      cooldownSec: 22.0,
      range: 0,
      mechanicTags: ['dispel:strong', 'shield'],
      primitives: [
        { kind: 'dispel', tier: 'strong' },
        { kind: 'shield', id: 'shield_purifier_locket', amount: 220, durationSec: 3.5 },
      ],
    },
  },
  {
    id: 'item_rift_gauntlet',
    label: '裂隙护手',
    tier: 2,
    cost: 1250,
    description: '+300 生命 +26 护甲 +14 攻击力 · 主动：范围震荡减速 (16s)',
    stats: [
      { stat: 'maxHp', op: 'add', value: 300 },
      { stat: 'armor', op: 'add', value: 26 },
      { stat: 'attackDamage', op: 'add', value: 14 },
    ],
    active: {
      id: 'active_rift_gauntlet',
      slot: 'e',
      label: '裂隙护手',
      castType: 'instant',
      windupSec: 0,
      cooldownSec: 16.0,
      range: 0,
      mechanicTags: ['aoe', 'cc:slow'],
      primitives: [
        {
          kind: 'delayed-aoe',
          radius: 4.5,
          delaySec: 0.15,
          damage: 125,
          damageType: 'magical',
          onHitModifier: SLOW_BOLT_DEBUFF,
        },
      ],
    },
  },
  {
    id: 'item_stride_boots',
    label: '疾行靴',
    tier: 2,
    cost: 750,
    description: '+1.15 移速 +15 急速',
    stats: [
      { stat: 'moveSpeed', op: 'add', value: 1.15 },
      { stat: 'cooldownHaste', op: 'add', value: 15 },
    ],
  },
  {
    id: 'item_amplifying_tome',
    label: '增幅典籍',
    tier: 1,
    cost: 400,
    description: '+26 法强',
    stats: [{ stat: 'abilityPower', op: 'add', value: 26 }],
  },
  {
    id: 'item_blink_dagger',
    label: '闪烁短匕',
    tier: 2,
    cost: 1250,
    description: '+0.35 移速 +10 急速 · 主动：跨崖闪烁 (15s · 受击锁 3s)',
    stats: [
      { stat: 'moveSpeed', op: 'add', value: 0.35 },
      { stat: 'cooldownHaste', op: 'add', value: 10 },
    ],
    damageCooldownSec: 3.0,
    active: {
      id: 'active_blink_dagger',
      slot: 'd',
      label: '闪烁短匕',
      castType: 'instant',
      windupSec: 0,
      cooldownSec: 15.0,
      range: 11.0,
      mechanicTags: ['blink'],
      primitives: [{ kind: 'blink', maxDistance: 11.0, canCrossCliff: true }],
    },
  },
  {
    id: 'item_stasis_hourglass',
    label: '金身沙漏',
    tier: 2,
    cost: 1300,
    description: '+42 法强 +22 护甲 +12 急速 · 主动：2s 金身无敌凝滞 (28s)',
    stats: [
      { stat: 'abilityPower', op: 'add', value: 42 },
      { stat: 'armor', op: 'add', value: 22 },
      { stat: 'cooldownHaste', op: 'add', value: 12 },
    ],
    active: {
      id: 'active_stasis_hourglass',
      slot: 'd',
      label: '金身沙漏',
      castType: 'instant',
      windupSec: 0,
      cooldownSec: 28.0,
      range: 0,
      mechanicTags: ['shield'],
      primitives: [{ kind: 'apply-self-modifier', modifier: STASIS_HOURGLASS_BUFF }],
    },
  },
  {
    id: 'item_starlight_scanner',
    label: '星光侦测仪',
    tier: 2,
    cost: 950,
    description: '+180 生命 +15 急速 · 主动：显形照亮草丛与高地 (20s)',
    stats: [
      { stat: 'maxHp', op: 'add', value: 180 },
      { stat: 'cooldownHaste', op: 'add', value: 15 },
    ],
    active: {
      id: 'active_starlight_scanner',
      slot: 'e',
      label: '星光侦测仪',
      castType: 'instant',
      windupSec: 0,
      cooldownSec: 20.0,
      range: 24.0,
      mechanicTags: ['reveal'],
      primitives: [{ kind: 'reveal', radius: 13.0, durationSec: 5.0 }],
    },
  },
  {
    id: 'item_mortal_fang',
    label: '重伤毒牙',
    tier: 2,
    cost: 1150,
    description: '+26 攻击力 +18% 攻速 · 被动：命中施加 3s 重伤 (-40% 治疗)',
    stats: [
      { stat: 'attackDamage', op: 'add', value: 26 },
      { stat: 'attackSpeed', op: 'mul', value: 0.18 },
    ],
    applyGrievousOnHit: true,
  },
];

export const ITEMS_BY_ID: ReadonlyMap<string, ItemDef> = new Map(
  M2_ITEMS.map((item) => [item.id, item]),
);

export type MinionKind = 'melee' | 'ranged' | 'siege' | 'super';

export const MINION_ARCHETYPES: Readonly<Record<MinionKind, UnitArchetypeDef>> = {
  melee: {
    id: 'minion_melee',
    label: '近战兵',
    radius: 0.56,
    attackWindupSec: 0.25,
    attackBackswingSec: 0.25,
    projectileSpeed: 0,
    baseStats: {
      maxHp: 340,
      attackDamage: 20,
      abilityPower: 0,
      armor: 12,
      magicResist: 8,
      moveSpeed: 3.9,
      attackSpeed: 0.85,
      attackRange: 1.85,
      cooldownHaste: 0,
      tenacity: 0,
    },
  },
  ranged: {
    id: 'minion_ranged',
    label: '远程兵',
    radius: 0.5,
    attackWindupSec: 0.28,
    attackBackswingSec: 0.28,
    projectileSpeed: 18,
    baseStats: {
      maxHp: 210,
      attackDamage: 28,
      abilityPower: 0,
      armor: 6,
      magicResist: 6,
      moveSpeed: 3.9,
      attackSpeed: 0.78,
      attackRange: 6.2,
      cooldownHaste: 0,
      tenacity: 0,
    },
  },
  siege: {
    id: 'minion_siege',
    label: '攻城车',
    radius: 0.72,
    attackWindupSec: 0.35,
    attackBackswingSec: 0.35,
    projectileSpeed: 20,
    baseStats: {
      maxHp: 620,
      attackDamage: 48,
      abilityPower: 0,
      armor: 22,
      magicResist: 14,
      moveSpeed: 3.7,
      attackSpeed: 0.65,
      attackRange: 7.2,
      cooldownHaste: 0,
      tenacity: 0,
    },
  },
  super: {
    id: 'minion_super',
    label: '超级兵',
    radius: 0.82,
    attackWindupSec: 0.22,
    attackBackswingSec: 0.24,
    projectileSpeed: 0,
    baseStats: {
      maxHp: 1150,
      attackDamage: 78,
      abilityPower: 0,
      armor: 38,
      magicResist: 22,
      moveSpeed: 4.15,
      attackSpeed: 0.95,
      attackRange: 2.2,
      cooldownHaste: 0,
      tenacity: 0.2,
    },
  },
};

export type SummonKind = 'eidolon';

export const SUMMON_ARCHETYPES: Readonly<Record<SummonKind, UnitArchetypeDef>> = {
  eidolon: {
    id: 'summon_eidolon',
    label: '虚灵',
    radius: 0.44,
    attackWindupSec: 0.2,
    attackBackswingSec: 0.22,
    projectileSpeed: 22,
    baseStats: {
      maxHp: 210,
      attackDamage: 24,
      abilityPower: 0,
      armor: 10,
      magicResist: 14,
      moveSpeed: 4.95,
      attackSpeed: 1.05,
      attackRange: 6.2,
      cooldownHaste: 0,
      tenacity: 0,
    },
  },
};

export const STRUCTURE_COMBAT_STATS: Readonly<Record<StructureKind, StructureCombatStats>> = {
  outer: {
    maxHp: 1800,
    armor: 36,
    attackDamage: 125,
    attackCooldownSec: 1.25,
    projectileSpeed: 24,
    goldBounty: 250,
  },
  tier2: {
    maxHp: 2100,
    armor: 42,
    attackDamage: 140,
    attackCooldownSec: 1.25,
    projectileSpeed: 24,
    goldBounty: 250,
  },
  inner: {
    maxHp: 2300,
    armor: 46,
    attackDamage: 155,
    attackCooldownSec: 1.2,
    projectileSpeed: 24,
    goldBounty: 250,
  },
  crystal: {
    maxHp: 1600,
    armor: 24,
    attackDamage: 0,
    attackCooldownSec: 0,
    projectileSpeed: 0,
    goldBounty: 250,
  },
  base: {
    maxHp: 2200,
    armor: 44,
    attackDamage: 150,
    attackCooldownSec: 1.2,
    projectileSpeed: 24,
    goldBounty: 250,
  },
  nexus: {
    maxHp: 2800,
    armor: 30,
    attackDamage: 0,
    attackCooldownSec: 0,
    projectileSpeed: 0,
    goldBounty: 0,
  },
};
