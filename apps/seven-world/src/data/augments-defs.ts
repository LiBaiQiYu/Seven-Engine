import type { DamageType, MechanicTag, StatModifierEntry } from './combat-defs';

/** 24 tag-driven Augments across Tiers I (Spark), II (Catalyst), and III (Apex) (Layer 1). */

export type AugmentTier = 1 | 2 | 3;

export type AugmentHookTrigger =
  | 'onDamageDealt'
  | 'onCcApplied'
  | 'onWallSlam'
  | 'onDashOrBlink'
  | 'onShieldOrHeal'
  | 'onKillOrAssist'
  | 'onTakeDamage';

export interface AugmentHookDef {
  readonly trigger: AugmentHookTrigger;
  readonly derivedDamage?: {
    readonly amount: number;
    readonly damageType: DamageType;
    readonly bonusIfTargetLowHpRatio?: number;
    readonly bonusMultiplier?: number;
  };
  readonly selfShield?: {
    readonly id: string;
    readonly amount: number;
    readonly durationSec: number;
  };
  readonly selfHeal?: number;
  readonly cooldownRefundSec?: number;
}

export interface AugmentDef {
  readonly id: string;
  readonly label: string;
  readonly tier: AugmentTier;
  readonly description: string;
  readonly matchTags: readonly MechanicTag[];
  readonly internalCooldownSec: number;
  readonly statMods: readonly StatModifierEntry[];
  readonly hook?: AugmentHookDef;
}

export const AUGMENT_TIER_LABELS: Readonly<Record<AugmentTier, string>> = {
  1: 'I阶·火花 (Spark)',
  2: 'II阶·催化 (Catalyst)',
  3: 'III阶·巅峰 (Apex)',
};

export const AUGMENTS_CATALOG: readonly AugmentDef[] = [
  // ---- Tier I (Spark) — 8 augments ----
  {
    id: 'aug_t1_keen_edge',
    label: '锐锋印记',
    tier: 1,
    description: '+12 攻击力 · 命中附带 24 点物理追击 (ICD 2.5s)',
    matchTags: ['projectile', 'dash'],
    internalCooldownSec: 2.5,
    statMods: [{ stat: 'attackDamage', op: 'add', value: 12 }],
    hook: { trigger: 'onDamageDealt', derivedDamage: { amount: 24, damageType: 'physical' } },
  },
  {
    id: 'aug_t1_arcane_spark',
    label: '奥术微光',
    tier: 1,
    description: '+18 法强 +8 急速 · 命中附带 28 点魔法追击 (ICD 2.5s)',
    matchTags: ['aoe', 'zone', 'dot'],
    internalCooldownSec: 2.5,
    statMods: [
      { stat: 'abilityPower', op: 'add', value: 18 },
      { stat: 'cooldownHaste', op: 'add', value: 8 },
    ],
    hook: { trigger: 'onDamageDealt', derivedDamage: { amount: 28, damageType: 'magical' } },
  },
  {
    id: 'aug_t1_kinetic_step',
    label: '动能折跃',
    tier: 1,
    description: '+0.35 移速 · 位移时获得 95 护盾 (ICD 4s)',
    matchTags: ['dash', 'blink'],
    internalCooldownSec: 4.0,
    statMods: [{ stat: 'moveSpeed', op: 'add', value: 0.35 }],
    hook: {
      trigger: 'onDashOrBlink',
      selfShield: { id: 'aug_shield_kinetic', amount: 95, durationSec: 2.5 },
    },
  },
  {
    id: 'aug_t1_stone_brace',
    label: '磐石壁垒',
    tier: 1,
    description: '+140 生命 +14 护甲',
    matchTags: ['knockback', 'wall-slam', 'shield'],
    internalCooldownSec: 0,
    statMods: [
      { stat: 'maxHp', op: 'add', value: 140 },
      { stat: 'armor', op: 'add', value: 14 },
    ],
  },
  {
    id: 'aug_t1_frost_echo',
    label: '霜语回响',
    tier: 1,
    description: '+10 急速 · 施加控制时造成 36 魔法伤害 (ICD 3s)',
    matchTags: ['cc:slow', 'cc:root', 'cc:stun', 'cc:silence'],
    internalCooldownSec: 3.0,
    statMods: [{ stat: 'cooldownHaste', op: 'add', value: 10 }],
    hook: { trigger: 'onCcApplied', derivedDamage: { amount: 36, damageType: 'magical' } },
  },
  {
    id: 'aug_t1_mending_dew',
    label: '晨露滋养',
    tier: 1,
    description: '+12 魔抗 · 护盾或治疗后回复 55 生命 (ICD 4s)',
    matchTags: ['heal', 'shield', 'dispel:basic', 'dispel:strong'],
    internalCooldownSec: 4.0,
    statMods: [{ stat: 'magicResist', op: 'add', value: 12 }],
    hook: { trigger: 'onShieldOrHeal', selfHeal: 55 },
  },
  {
    id: 'aug_t1_eagle_eye',
    label: '鹰眼洞察',
    tier: 1,
    description: '+0.6 射程 +10% 攻速',
    matchTags: ['projectile', 'reveal'],
    internalCooldownSec: 0,
    statMods: [
      { stat: 'attackRange', op: 'add', value: 0.6 },
      { stat: 'attackSpeed', op: 'mul', value: 0.1 },
    ],
  },
  {
    id: 'aug_t1_brawl_resolve',
    label: '斗志昂扬',
    tier: 1,
    description: '+100 生命 +10% 韧性 · 击杀回复 120 生命',
    matchTags: ['pull', 'knockback', 'cc:disarm'],
    internalCooldownSec: 1.0,
    statMods: [
      { stat: 'maxHp', op: 'add', value: 100 },
      { stat: 'tenacity', op: 'add', value: 0.1 },
    ],
    hook: { trigger: 'onKillOrAssist', selfHeal: 120 },
  },

  // ---- Tier II (Catalyst) — 8 augments ----
  {
    id: 'aug_t2_wall_breaker',
    label: '碎壁震响',
    tier: 2,
    description: '+18 攻击力 · 壁撞额外造成 95 真实伤害并缩短冷却 1.5s',
    matchTags: ['knockback', 'wall-slam', 'pull'],
    internalCooldownSec: 2.0,
    statMods: [{ stat: 'attackDamage', op: 'add', value: 18 }],
    hook: {
      trigger: 'onWallSlam',
      derivedDamage: { amount: 95, damageType: 'true' },
      cooldownRefundSec: 1.5,
    },
  },
  {
    id: 'aug_t2_phase_aegis',
    label: '相位护甲',
    tier: 2,
    description: '+16 急速 · 位移后获得 190 护盾 (ICD 4.5s)',
    matchTags: ['dash', 'blink'],
    internalCooldownSec: 4.5,
    statMods: [{ stat: 'cooldownHaste', op: 'add', value: 16 }],
    hook: {
      trigger: 'onDashOrBlink',
      selfShield: { id: 'aug_shield_phase', amount: 190, durationSec: 3.0 },
    },
  },
  {
    id: 'aug_t2_overcharge_orb',
    label: '超载秘法',
    tier: 2,
    description: '+32 法强 · 技能命中附带 52 魔法震爆 (ICD 2.2s)',
    matchTags: ['projectile', 'aoe', 'zone'],
    internalCooldownSec: 2.2,
    statMods: [{ stat: 'abilityPower', op: 'add', value: 32 }],
    hook: { trigger: 'onDamageDealt', derivedDamage: { amount: 52, damageType: 'magical' } },
  },
  {
    id: 'aug_t2_chain_bind',
    label: '连环禁制',
    tier: 2,
    description: '+18 急速 +15% 韧性 · 控制命中附带 68 真实伤害 (ICD 3s)',
    matchTags: ['cc:stun', 'cc:root', 'cc:silence', 'cc:disarm'],
    internalCooldownSec: 3.0,
    statMods: [
      { stat: 'cooldownHaste', op: 'add', value: 18 },
      { stat: 'tenacity', op: 'add', value: 0.15 },
    ],
    hook: { trigger: 'onCcApplied', derivedDamage: { amount: 68, damageType: 'true' } },
  },
  {
    id: 'aug_t2_sanctuary_pulse',
    label: '圣愈脉冲',
    tier: 2,
    description: '+240 生命 +20 魔抗 · 护盾或治疗后额外回复 110 生命 (ICD 4s)',
    matchTags: ['heal', 'shield', 'dispel:strong'],
    internalCooldownSec: 4.0,
    statMods: [
      { stat: 'maxHp', op: 'add', value: 240 },
      { stat: 'magicResist', op: 'add', value: 20 },
    ],
    hook: { trigger: 'onShieldOrHeal', selfHeal: 110 },
  },
  {
    id: 'aug_t2_swift_barrage',
    label: '疾风箭簇',
    tier: 2,
    description: '+22% 攻速 +0.4 移速 · 命中附带 34 物理伤害 (ICD 1.8s)',
    matchTags: ['projectile', 'dot', 'reveal'],
    internalCooldownSec: 1.8,
    statMods: [
      { stat: 'attackSpeed', op: 'mul', value: 0.22 },
      { stat: 'moveSpeed', op: 'add', value: 0.4 },
    ],
    hook: { trigger: 'onDamageDealt', derivedDamage: { amount: 34, damageType: 'physical' } },
  },
  {
    id: 'aug_t2_thorns_shell',
    label: '荆棘重壳',
    tier: 2,
    description: '+26 护甲 +200 生命 · 受损时反震 38 魔法伤害 (ICD 2.5s)',
    matchTags: ['shield', 'knockback', 'wall-slam'],
    internalCooldownSec: 2.5,
    statMods: [
      { stat: 'armor', op: 'add', value: 26 },
      { stat: 'maxHp', op: 'add', value: 200 },
    ],
    hook: { trigger: 'onTakeDamage', derivedDamage: { amount: 38, damageType: 'magical' } },
  },
  {
    id: 'aug_t2_predator_hunt',
    label: '猎食本能',
    tier: 2,
    description: '+20 攻击力 +0.35 移速 · 击杀时获得 180 护盾并减 CD 2s',
    matchTags: ['blink', 'dash', 'cc:silence', 'dot'],
    internalCooldownSec: 1.5,
    statMods: [
      { stat: 'attackDamage', op: 'add', value: 20 },
      { stat: 'moveSpeed', op: 'add', value: 0.35 },
    ],
    hook: {
      trigger: 'onKillOrAssist',
      selfShield: { id: 'aug_shield_predator', amount: 180, durationSec: 3.0 },
      cooldownRefundSec: 2.0,
    },
  },

  // ---- Tier III (Apex) — 8 augments ----
  {
    id: 'aug_t3_cull_blade',
    label: '裁决之刃',
    tier: 3,
    description: '+28 攻击力 · 对低于 35% 生命目标追加 140 真实斩杀 (ICD 3s)',
    matchTags: ['projectile', 'blink', 'dash'],
    internalCooldownSec: 3.0,
    statMods: [{ stat: 'attackDamage', op: 'add', value: 28 }],
    hook: {
      trigger: 'onDamageDealt',
      derivedDamage: {
        amount: 65,
        damageType: 'true',
        bonusIfTargetLowHpRatio: 0.35,
        bonusMultiplier: 2.15,
      },
    },
  },
  {
    id: 'aug_t3_cataclysm',
    label: '天灾共鸣',
    tier: 3,
    description: '+48 法强 +22 急速 · 控制命中引爆 115 真实冲击 (ICD 2.8s)',
    matchTags: ['aoe', 'zone', 'cc:stun', 'cc:root'],
    internalCooldownSec: 2.8,
    statMods: [
      { stat: 'abilityPower', op: 'add', value: 48 },
      { stat: 'cooldownHaste', op: 'add', value: 22 },
    ],
    hook: { trigger: 'onCcApplied', derivedDamage: { amount: 115, damageType: 'true' } },
  },
  {
    id: 'aug_t3_titan_slam',
    label: '泰坦陨击',
    tier: 3,
    description: '+380 生命 +28 护甲 · 壁撞触发 180 真实伤害与 2.5s 返还冷却',
    matchTags: ['knockback', 'wall-slam', 'pull'],
    internalCooldownSec: 2.0,
    statMods: [
      { stat: 'maxHp', op: 'add', value: 380 },
      { stat: 'armor', op: 'add', value: 28 },
    ],
    hook: {
      trigger: 'onWallSlam',
      derivedDamage: { amount: 180, damageType: 'true' },
      cooldownRefundSec: 2.5,
    },
  },
  {
    id: 'aug_t3_blink_nova',
    label: '瞬闪星环',
    tier: 3,
    description: '+0.65 移速 +25 急速 · 位移获得 300 护盾并缩减冷却 1.2s',
    matchTags: ['dash', 'blink'],
    internalCooldownSec: 4.5,
    statMods: [
      { stat: 'moveSpeed', op: 'add', value: 0.65 },
      { stat: 'cooldownHaste', op: 'add', value: 25 },
    ],
    hook: {
      trigger: 'onDashOrBlink',
      selfShield: { id: 'aug_shield_nova', amount: 300, durationSec: 3.5 },
      cooldownRefundSec: 1.2,
    },
  },
  {
    id: 'aug_t3_immortal_choir',
    label: '不朽圣咏',
    tier: 3,
    description: '+320 生命 +28 魔抗 +20 急速 · 护盾或治疗后回复 185 生命 (ICD 4s)',
    matchTags: ['heal', 'shield', 'dispel:strong', 'reveal'],
    internalCooldownSec: 4.0,
    statMods: [
      { stat: 'maxHp', op: 'add', value: 320 },
      { stat: 'magicResist', op: 'add', value: 28 },
      { stat: 'cooldownHaste', op: 'add', value: 20 },
    ],
    hook: { trigger: 'onShieldOrHeal', selfHeal: 185 },
  },
  {
    id: 'aug_t3_storm_tempo',
    label: '风暴节拍',
    tier: 3,
    description: '+32% 攻速 +1.0 射程 · 命中附带 58 魔法连锁 (ICD 1.4s)',
    matchTags: ['projectile', 'dot', 'reveal'],
    internalCooldownSec: 1.4,
    statMods: [
      { stat: 'attackSpeed', op: 'mul', value: 0.32 },
      { stat: 'attackRange', op: 'add', value: 1.0 },
    ],
    hook: { trigger: 'onDamageDealt', derivedDamage: { amount: 58, damageType: 'magical' } },
  },
  {
    id: 'aug_t3_unstoppable_will',
    label: '不屈意志',
    tier: 3,
    description: '+25% 韧性 +320 生命 · 受损时反震 70 真实伤害 (ICD 2.5s)',
    matchTags: ['cc:disarm', 'cc:silence', 'shield', 'dispel:basic'],
    internalCooldownSec: 2.5,
    statMods: [
      { stat: 'tenacity', op: 'add', value: 0.25 },
      { stat: 'maxHp', op: 'add', value: 320 },
    ],
    hook: { trigger: 'onTakeDamage', derivedDamage: { amount: 70, damageType: 'true' } },
  },
  {
    id: 'aug_t3_apex_reset',
    label: '巅峰收割',
    tier: 3,
    description: '+26 攻击力 +26 法强 · 击杀回复 280 生命并返还 3.5s 冷却',
    matchTags: ['zone', 'aoe', 'dot', 'blink'],
    internalCooldownSec: 1.0,
    statMods: [
      { stat: 'attackDamage', op: 'add', value: 26 },
      { stat: 'abilityPower', op: 'add', value: 26 },
    ],
    hook: {
      trigger: 'onKillOrAssist',
      selfHeal: 280,
      cooldownRefundSec: 3.5,
    },
  },
];

export const AUGMENTS_BY_ID: ReadonlyMap<string, AugmentDef> = new Map(
  AUGMENTS_CATALOG.map((a) => [a.id, a]),
);
