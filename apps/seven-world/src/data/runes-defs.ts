import type { ModifierDef } from './combat-defs';

/**
 * Declarative Dota 2 river rune catalog adapted for Seven World (Layer 1: zero runtime deps).
 * Supports 0:00 dual Bounty runes, non-repeating Power Rune shuffle bag, and immediate RMB pickup.
 */

export type RuneKind =
  'bounty' | 'double_damage' | 'haste' | 'regeneration' | 'invisibility' | 'arcane' | 'shield';

export type PowerRuneKind = Exclude<RuneKind, 'bounty'>;

export const POWER_RUNE_KINDS: readonly PowerRuneKind[] = [
  'double_damage',
  'haste',
  'regeneration',
  'invisibility',
  'arcane',
  'shield',
];

export const RUNE_PICKUP_RANGE = 2.8;
export const RUNE_FIRST_SPAWN_SEC = 45.0;
export const RUNE_TELEGRAPH_SEC = 10.0;
export const RUNE_RESPAWN_SEC = 60.0;
export const RUNE_OVERLOAD_RESPAWN_SEC = 45.0;
export const RUNE_INVIS_FADE_SEC = 1.2;
export const RUNE_BOUNTY_BASE_TEAM_GOLD = 100;
export const RUNE_BOUNTY_SCALE_GOLD = 25;
export const RUNE_BOUNTY_SCALE_INTERVAL_SEC = 120;
export const RUNE_BOUNTY_PICKER_BONUS_GOLD = 60;
export const RUNE_BOUNTY_PICKER_XP = 100;
export const RUNE_REGEN_HP_PCT_PER_SEC = 0.07;
export const RUNE_ARCANE_CD_REFUND_RATIO = 0.2;
export const RUNE_SHIELD_MAX_HP_RATIO = 0.5;
export const RUNE_SHIELD_ID = 'shield_rune_shield';
export const RUNE_MAX_SPEED = 12.0;
export const TOWER_TRUE_SIGHT_RADIUS = 12.0;

export const RUNE_BUFF_ID_DD = 'buff_rune_dd';
export const RUNE_BUFF_ID_HASTE = 'buff_rune_haste';
export const RUNE_BUFF_ID_REGEN = 'buff_rune_regen';
export const RUNE_BUFF_ID_INVIS_FADE = 'buff_rune_invis_fade';
export const RUNE_BUFF_ID_INVIS = 'buff_rune_invis';
export const RUNE_BUFF_ID_ARCANE = 'buff_rune_arcane';
export const RUNE_BUFF_ID_SHIELD = 'buff_rune_shield';

export interface RuneDef {
  readonly id: RuneKind;
  readonly kind: RuneKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly colorHex: number;
  readonly accentHex: number;
  readonly durationSec: number;
  readonly isPowerRune: boolean;
  readonly modifierDef?: ModifierDef | undefined;
}

export const RUNE_INVIS_FADE_BUFF: ModifierDef = {
  id: RUNE_BUFF_ID_INVIS_FADE,
  label: '隐身渐隐',
  polarity: 'buff',
  dispelTier: 'undispellable',
  stackRule: 'refresh',
  maxStacks: 1,
  durationSec: RUNE_INVIS_FADE_SEC,
};

export const RUNE_DEFS: Readonly<Record<RuneKind, RuneDef>> = {
  bounty: {
    id: 'bounty',
    kind: 'bounty',
    label: '赏金神符',
    shortLabel: '赏金',
    description: '全队获得金币与空投窗口，拾取者额外获得金币与经验',
    colorHex: 0xfbbf24,
    accentHex: 0xfef08a,
    durationSec: 0,
    isPowerRune: false,
  },
  double_damage: {
    id: 'double_damage',
    kind: 'double_damage',
    label: '双倍伤害神符',
    shortLabel: '双倍',
    description: '攻击力 +80%，法术强度 +45% (30s)',
    colorHex: 0x2563eb,
    accentHex: 0x93c5fd,
    durationSec: 30.0,
    isPowerRune: true,
    modifierDef: {
      id: RUNE_BUFF_ID_DD,
      label: '双倍伤害',
      polarity: 'buff',
      dispelTier: 'basic',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 30.0,
      statMods: [
        { stat: 'attackDamage', op: 'mul', value: 0.8 },
        { stat: 'abilityPower', op: 'mul', value: 0.45 },
      ],
    },
  },
  haste: {
    id: 'haste',
    kind: 'haste',
    label: '极速神符',
    shortLabel: '极速',
    description: '移速提升至上限且无视河道与一切减速 (22s)',
    colorHex: 0xef4444,
    accentHex: 0xfca5a5,
    durationSec: 22.0,
    isPowerRune: true,
    modifierDef: {
      id: RUNE_BUFF_ID_HASTE,
      label: '极速',
      polarity: 'buff',
      dispelTier: 'basic',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 22.0,
      statMods: [{ stat: 'moveSpeed', op: 'mul', value: 0.55 }],
    },
  },
  regeneration: {
    id: 'regeneration',
    kind: 'regeneration',
    label: '恢复神符',
    shortLabel: '恢复',
    description: '每秒回复 7% 最大生命，满血或受英雄/塔伤打断 (20s)',
    colorHex: 0x10b981,
    accentHex: 0x6ee7b7,
    durationSec: 20.0,
    isPowerRune: true,
    modifierDef: {
      id: RUNE_BUFF_ID_REGEN,
      label: '恢复',
      polarity: 'buff',
      dispelTier: 'basic',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 20.0,
    },
  },
  invisibility: {
    id: 'invisibility',
    kind: 'invisibility',
    label: '隐身神符',
    shortLabel: '隐身',
    description: '1.2s渐隐后进入隐身并提速 12%，攻击或施法破隐 (25s)',
    colorHex: 0x38bdf8,
    accentHex: 0xe0f2fe,
    durationSec: 25.0,
    isPowerRune: true,
    modifierDef: {
      id: RUNE_BUFF_ID_INVIS,
      label: '隐身',
      polarity: 'buff',
      dispelTier: 'undispellable',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 25.0,
      statusFlags: ['stealth'],
      statMods: [{ stat: 'moveSpeed', op: 'mul', value: 0.12 }],
    },
  },
  arcane: {
    id: 'arcane',
    kind: 'arcane',
    label: '奥术神符',
    shortLabel: '奥术',
    description: '技能急速 +65、法强 +25%，并立即缩减 20% 冷却 (30s)',
    colorHex: 0xa855f7,
    accentHex: 0xe9d5ff,
    durationSec: 30.0,
    isPowerRune: true,
    modifierDef: {
      id: RUNE_BUFF_ID_ARCANE,
      label: '奥术',
      polarity: 'buff',
      dispelTier: 'basic',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 30.0,
      statMods: [
        { stat: 'cooldownHaste', op: 'add', value: 65 },
        { stat: 'abilityPower', op: 'mul', value: 0.25 },
      ],
    },
  },
  shield: {
    id: 'shield',
    kind: 'shield',
    label: '护盾神符',
    shortLabel: '护盾',
    description: '获得 50% 最大生命护盾与 +20% 韧性 (35s)',
    colorHex: 0xf59e0b,
    accentHex: 0xfde68a,
    durationSec: 35.0,
    isPowerRune: true,
    modifierDef: {
      id: RUNE_BUFF_ID_SHIELD,
      label: '护盾',
      polarity: 'buff',
      dispelTier: 'basic',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 35.0,
      statMods: [{ stat: 'tenacity', op: 'add', value: 0.2 }],
    },
  },
};

export const RUNE_MODIFIER_TO_KIND: ReadonlyMap<string, RuneKind> = new Map<string, RuneKind>([
  [RUNE_BUFF_ID_DD, 'double_damage'],
  [RUNE_BUFF_ID_HASTE, 'haste'],
  [RUNE_BUFF_ID_REGEN, 'regeneration'],
  [RUNE_BUFF_ID_INVIS_FADE, 'invisibility'],
  [RUNE_BUFF_ID_INVIS, 'invisibility'],
  [RUNE_BUFF_ID_ARCANE, 'arcane'],
  [RUNE_BUFF_ID_SHIELD, 'shield'],
]);

export function computeBountyTeamGold(simTimeSec: number): number {
  const steps = Math.max(0, Math.floor(simTimeSec / RUNE_BOUNTY_SCALE_INTERVAL_SEC));
  return RUNE_BOUNTY_BASE_TEAM_GOLD + RUNE_BOUNTY_SCALE_GOLD * steps;
}
