/** Pure declarative combat, stat, modifier, ability, and unit contracts (Layer 1: zero runtime deps). */

export type StatusFlag =
  | 'slow'
  | 'root'
  | 'silence'
  | 'disarm'
  | 'stun'
  | 'airborne'
  | 'stasis'
  | 'unstoppable'
  | 'untargetable'
  | 'invulnerable'
  | 'stealth'
  | 'revealed'
  | 'grievous';

export type StatKey =
  | 'maxHp'
  | 'attackDamage'
  | 'abilityPower'
  | 'armor'
  | 'magicResist'
  | 'moveSpeed'
  | 'attackSpeed'
  | 'attackRange'
  | 'cooldownHaste'
  | 'tenacity';

export interface StatBlock {
  maxHp: number;
  attackDamage: number;
  abilityPower: number;
  armor: number;
  magicResist: number;
  moveSpeed: number;
  attackSpeed: number;
  attackRange: number;
  cooldownHaste: number;
  tenacity: number;
}

export interface StatModifierEntry {
  readonly stat: StatKey;
  readonly op: 'add' | 'mul';
  readonly value: number;
}

export type DamageType = 'physical' | 'magical' | 'true';

export type DispelTier = 'basic' | 'strong' | 'undispellable';

export type ModifierStackRule = 'refresh' | 'stack-independent' | 'highest-only';

export interface ModifierDef {
  readonly id: string;
  readonly label: string;
  readonly polarity: 'buff' | 'debuff';
  readonly dispelTier: DispelTier;
  readonly stackRule: ModifierStackRule;
  readonly maxStacks: number;
  readonly durationSec: number;
  readonly statusFlags?: readonly StatusFlag[];
  readonly statMods?: readonly StatModifierEntry[];
  readonly isChannelAura?: boolean | undefined;
}

export type MechanicTag =
  | 'projectile'
  | 'aoe'
  | 'zone'
  | 'dash'
  | 'blink'
  | 'knockback'
  | 'pull'
  | 'cc:slow'
  | 'cc:root'
  | 'cc:silence'
  | 'cc:disarm'
  | 'cc:stun'
  | 'shield'
  | 'heal'
  | 'dispel:basic'
  | 'dispel:strong'
  | 'reveal'
  | 'dot'
  | 'wall-slam'
  | 'summon'
  | 'vortex'
  | 'channel';

export type HeroRole =
  'vanguard' | 'bruiser' | 'controller' | 'marksman' | 'assassin' | 'enchanter';

export type AbilitySlot = 'q' | 'w' | 'e' | 'r' | 'd';

export type AbilityPrimitiveDef =
  | {
      readonly kind: 'projectile';
      readonly speed: number;
      readonly range: number;
      readonly radius: number;
      readonly projectileHeight: 'ground' | 'air';
      readonly damage: number;
      readonly damageType: DamageType;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
      readonly onHitModifier?: ModifierDef;
      readonly bonusVsShieldMultiplier?: number;
    }
  | {
      readonly kind: 'knockback';
      readonly range: number;
      readonly width: number;
      readonly pushDistance: number;
      readonly pushSpeed: number;
      readonly damage: number;
      readonly damageType: DamageType;
      readonly wallSlamDamage: number;
      readonly wallSlamStunSec: number;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
      readonly wallSlamBonusAdRatio?: number;
    }
  | {
      readonly kind: 'delayed-aoe';
      readonly radius: number;
      readonly delaySec: number;
      readonly damage: number;
      readonly damageType: DamageType;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
      readonly onHitModifier?: ModifierDef;
    }
  | {
      readonly kind: 'dash';
      readonly maxDistance: number;
      readonly speed: number;
      readonly canCrossCliff: boolean;
    }
  | {
      readonly kind: 'shield';
      readonly id: string;
      readonly amount: number;
      readonly durationSec: number;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
    }
  | {
      readonly kind: 'heal';
      readonly amount: number;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
    }
  | {
      readonly kind: 'dispel';
      readonly tier: 'basic' | 'strong';
    }
  | {
      readonly kind: 'apply-self-modifier';
      readonly modifier: ModifierDef;
    }
  | {
      readonly kind: 'zone';
      readonly radius: number;
      readonly durationSec: number;
      readonly tickIntervalSec: number;
      readonly damagePerTick: number;
      readonly damageType: DamageType;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
      readonly onTickModifier?: ModifierDef;
      readonly healPerTick?: number;
      readonly healApRatio?: number;
      readonly maxHpPctPerTick?: number | undefined;
      readonly maxHpNonHeroCap?: number | undefined;
      readonly visualStyle?: 'default' | 'heal' | 'void' | undefined;
    }
  | {
      readonly kind: 'periodic-pulse';
      readonly range: number;
      readonly lockRadius: number;
      readonly pulses: number;
      readonly intervalSec: number;
      readonly damagePerPulse: number;
      readonly damageType: DamageType;
      readonly apRatio?: number | undefined;
      readonly bonusAdRatio?: number | undefined;
      readonly pulseModifier?: ModifierDef | undefined;
      readonly debuffId: string;
      readonly debuffLabel: string;
      readonly dispelTier: DispelTier;
    }
  | {
      readonly kind: 'summon';
      readonly archetypeId: 'summon_eidolon';
      readonly count: number;
      readonly maxActivePerCaster: number;
      readonly durationSec: number;
      readonly selfHpCostRatio?: number | undefined;
      readonly hpApRatio?: number | undefined;
      readonly adApRatio?: number | undefined;
      readonly splitAfterAttacks?: number | undefined;
      readonly maxSplitGenerations?: number | undefined;
    }
  | {
      readonly kind: 'vortex';
      readonly outerPullRadius: number;
      readonly controlRadius: number;
      readonly durationSec: number;
      readonly tickIntervalSec: number;
      readonly damagePerTick: number;
      readonly damageType: DamageType;
      readonly apRatio?: number | undefined;
      readonly bonusAdRatio?: number | undefined;
      readonly channeled: boolean;
      readonly visionRadius?: number | undefined;
    }
  | {
      readonly kind: 'pull';
      readonly range: number;
      readonly width: number;
      readonly pullDistance: number;
      readonly pullSpeed: number;
      readonly damage: number;
      readonly damageType: DamageType;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
      readonly onHitModifier?: ModifierDef;
    }
  | {
      readonly kind: 'blink';
      readonly maxDistance: number;
      readonly canCrossCliff: boolean;
    }
  | {
      readonly kind: 'reveal';
      readonly radius: number;
      readonly durationSec: number;
    }
  | {
      readonly kind: 'ally-shield';
      readonly range: number;
      readonly id: string;
      readonly amount: number;
      readonly durationSec: number;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
    }
  | {
      readonly kind: 'ally-heal';
      readonly range: number;
      readonly amount: number;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
    }
  | {
      readonly kind: 'cone';
      readonly range: number;
      readonly halfAngleRad: number;
      readonly damage: number;
      readonly damageType: DamageType;
      readonly apRatio?: number;
      readonly bonusAdRatio?: number;
      readonly onHitModifier?: ModifierDef;
    };

export interface AbilityDef {
  readonly id: string;
  readonly slot: AbilitySlot;
  readonly label: string;
  readonly castType: 'instant' | 'cast-point' | 'channel';
  readonly windupSec: number;
  readonly cooldownSec: number;
  readonly range: number;
  readonly mechanicTags: readonly MechanicTag[];
  readonly primitives: readonly AbilityPrimitiveDef[];
}

export interface UnitArchetypeDef {
  readonly id: string;
  readonly label: string;
  readonly radius: number;
  readonly baseStats: StatBlock;
  readonly attackWindupSec: number;
  readonly attackBackswingSec: number;
  readonly projectileSpeed: number;
  readonly dayVisionRadius?: number | undefined;
  readonly nightVisionRadius?: number | undefined;
  readonly role?: HeroRole;
  readonly tintHex?: number;
  readonly scale?: { readonly x: number; readonly y: number };
  readonly mechanicTags?: readonly MechanicTag[];
  readonly abilities?: readonly AbilityDef[];
}

export const SLOW_BOLT_DEBUFF: ModifierDef = {
  id: 'debuff_rift_slow',
  label: '裂隙减速',
  polarity: 'debuff',
  dispelTier: 'basic',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 1.5,
  statusFlags: ['slow'],
  statMods: [{ stat: 'moveSpeed', op: 'mul', value: -0.3 }],
};

export const STUN_STARFALL_DEBUFF: ModifierDef = {
  id: 'debuff_starfall_stun',
  label: '星落晕眩',
  polarity: 'debuff',
  dispelTier: 'strong',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 1.2,
  statusFlags: ['stun'],
};

export const WALL_SLAM_STUN_DEBUFF: ModifierDef = {
  id: 'debuff_wall_slam_stun',
  label: '壁撞晕眩',
  polarity: 'debuff',
  dispelTier: 'strong',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 0.85,
  statusFlags: ['stun'],
};

export const BLACK_HOLE_CAPTURE_DEBUFF: ModifierDef = {
  id: 'debuff_blackhole_capture',
  label: '黑洞牵引',
  polarity: 'debuff',
  dispelTier: 'undispellable',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 0.25,
  statusFlags: ['stun'],
  isChannelAura: true,
};

export const DASH_HASTE_BUFF: ModifierDef = {
  id: 'buff_warp_haste',
  label: '折跃疾行',
  polarity: 'buff',
  dispelTier: 'basic',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: 2.0,
  statMods: [{ stat: 'moveSpeed', op: 'mul', value: 0.25 }],
};

export const TEST_SANDBOX_ABILITIES: readonly AbilityDef[] = [
  {
    id: 'test_q_bolt',
    slot: 'q',
    label: '裂隙飞刃',
    castType: 'cast-point',
    windupSec: 0.12,
    cooldownSec: 3.5,
    range: 20,
    mechanicTags: ['projectile', 'cc:slow'],
    primitives: [
      {
        kind: 'projectile',
        speed: 28,
        range: 20,
        radius: 0.75,
        projectileHeight: 'ground',
        damage: 110,
        damageType: 'physical',
        onHitModifier: SLOW_BOLT_DEBUFF,
      },
    ],
  },
  {
    id: 'test_w_slam',
    slot: 'w',
    label: '震荡推击',
    castType: 'cast-point',
    windupSec: 0.12,
    cooldownSec: 5.5,
    range: 10,
    mechanicTags: ['knockback', 'wall-slam', 'cc:stun'],
    primitives: [
      {
        kind: 'knockback',
        range: 10,
        width: 2.8,
        pushDistance: 9.5,
        pushSpeed: 28,
        damage: 75,
        damageType: 'physical',
        wallSlamDamage: 120,
        wallSlamStunSec: 0.85,
      },
    ],
  },
  {
    id: 'test_e_aoe',
    slot: 'e',
    label: '星落法阵',
    castType: 'cast-point',
    windupSec: 0.15,
    cooldownSec: 7.0,
    range: 18,
    mechanicTags: ['aoe', 'cc:stun'],
    primitives: [
      {
        kind: 'delayed-aoe',
        radius: 4.0,
        delaySec: 0.75,
        damage: 145,
        damageType: 'magical',
        onHitModifier: STUN_STARFALL_DEBUFF,
      },
    ],
  },
  {
    id: 'test_r_dash',
    slot: 'r',
    label: '折跃护盾',
    castType: 'instant',
    windupSec: 0,
    cooldownSec: 8.0,
    range: 11,
    mechanicTags: ['dash', 'shield', 'dispel:basic'],
    primitives: [
      { kind: 'dash', maxDistance: 11, speed: 34, canCrossCliff: true },
      { kind: 'shield', id: 'shield_warp_barrier', amount: 180, durationSec: 3.5 },
      { kind: 'dispel', tier: 'basic' },
      { kind: 'apply-self-modifier', modifier: DASH_HASTE_BUFF },
    ],
  },
  {
    id: 'test_d_cleanse',
    slot: 'd',
    label: '强效净化',
    castType: 'instant',
    windupSec: 0,
    cooldownSec: 9.0,
    range: 0,
    mechanicTags: ['dispel:strong', 'heal'],
    primitives: [
      { kind: 'dispel', tier: 'strong' },
      { kind: 'heal', amount: 140 },
    ],
  },
];

export const TEST_VANGUARD_ARCHETYPE: UnitArchetypeDef = {
  id: 'hero_test_vanguard',
  label: '白模测试先锋',
  radius: 0.72,
  attackWindupSec: 0.18,
  attackBackswingSec: 0.25,
  projectileSpeed: 26,
  baseStats: {
    maxHp: 1100,
    attackDamage: 68,
    abilityPower: 40,
    armor: 38,
    magicResist: 32,
    moveSpeed: 5.8,
    attackSpeed: 1.1,
    attackRange: 6.5,
    cooldownHaste: 10,
    tenacity: 0.15,
  },
};

export const TEST_DUMMY_ARCHETYPE: UnitArchetypeDef = {
  id: 'dummy_sandbox',
  label: '训练靶桩',
  radius: 0.78,
  attackWindupSec: 0.25,
  attackBackswingSec: 0.3,
  projectileSpeed: 0,
  baseStats: {
    maxHp: 1400,
    attackDamage: 0,
    abilityPower: 0,
    armor: 30,
    magicResist: 25,
    moveSpeed: 4.8,
    attackSpeed: 0.8,
    attackRange: 0,
    cooldownHaste: 0,
    tenacity: 0,
  },
};
