import type { SeededRandom } from '@ure/math';
import { TEST_VANGUARD_ARCHETYPE } from '../data/combat-defs';
import type { GameModeConfig, TeamId } from '../data/game-mode';
import { HEROES_BY_ID } from '../data/heroes-defs';
import { RUNE_DEFS, RUNE_MODIFIER_TO_KIND } from '../data/runes-defs';
import type { FastTravelDestDef, FastTravelGateDef } from '../data/map-blueprint';
import type { AugmentSystem } from './augment-system';
import type { CombatEvent } from './combat-resolver';
import type { EconomySystem } from './economy-system';
import type { HeroTravelPhase, M0GateState } from './m0-sandbox';
import type { CompiledMap } from './map-compiler';
import type { MinionWaveSystem } from './minion-wave-system';
import type { ObjectiveSystem } from './objective-system';
import { Fnv1aHasher } from './sim-geometry';
import { type AbilityDef, type AbilitySlot } from '../data/combat-defs';
import { scaleAbilityAmount } from './ability-executor';
import { deriveAbilityTargetingSpec, resolveAbilityAim } from './ability-spatial';
import {
  BRUSH_REVEAL_PROXIMITY,
  getEffectiveAttackTimings,
  isUnitStealthConcealedFromTeam,
  isUnitVisibleToTeam,
} from './attack-targeting';
import type {
  AbilitySlotSnapshot,
  ActiveRuneBuffSnapshot,
  AugmentDraftSnapshot,
  HeroDraftSnapshot,
  M2StructureState,
  MatchState,
  SimDelayedAoe,
  SimDelayedAoeSnapshot,
  SimPeriodicPulse,
  SimPeriodicPulseSnapshot,
  SimProjectile,
  SimProjectileSnapshot,
  SimUnit,
  SimUnitSnapshot,
  SimVisionZone,
  SimVisionZoneSnapshot,
  SimVortex,
  SimVortexSnapshot,
  SimWorldSnapshot,
  SimZone,
  SimZoneSnapshot,
} from './sim-types';
import { computeCooldownScale } from './stats-and-modifiers';
import type { StructureSystem } from './structure-system';

/** Extracted visibility evaluator, deterministic state hasher, and snapshot builder (Layer 2). */

export { isUnitVisibleToTeam };

const abilitySpecCache = new WeakMap<AbilityDef, ReturnType<typeof deriveAbilityTargetingSpec>>();
const abilitySummaryCache = new WeakMap<
  AbilityDef,
  { ap: number; bonusAd: number; text: string }
>();

function getCachedAbilitySpec(ab: AbilityDef): ReturnType<typeof deriveAbilityTargetingSpec> {
  let spec = abilitySpecCache.get(ab);
  if (!spec) {
    spec = deriveAbilityTargetingSpec(ab);
    abilitySpecCache.set(ab, spec);
  }
  return spec;
}

function getCachedAbilitySummary(ab: AbilityDef, caster: SimUnit): string {
  const ap = Math.round(caster.stats.abilityPower * 100);
  const bonusAd = Math.round(
    (caster.stats.attackDamage - caster.archetype.baseStats.attackDamage) * 100,
  );
  const cached = abilitySummaryCache.get(ab);
  if (cached && cached.ap === ap && cached.bonusAd === bonusAd) {
    return cached.text;
  }
  const text = summarizeAbility(ab, caster);
  if (cached) {
    cached.ap = ap;
    cached.bonusAd = bonusAd;
    cached.text = text;
  } else {
    abilitySummaryCache.set(ab, { ap, bonusAd, text });
  }
  return text;
}

function summarizeAbility(ab: AbilityDef, caster: SimUnit): string {
  const parts: string[] = [];
  for (const p of ab.primitives) {
    if (p.kind === 'projectile') {
      const d = Math.round(scaleAbilityAmount(p.damage, caster, p.apRatio, p.bonusAdRatio));
      parts.push(
        `弹道 ${d}${p.damageType === 'magical' ? '法' : p.damageType === 'true' ? '真' : '物'}伤`,
      );
    } else if (p.kind === 'knockback') {
      const d = Math.round(scaleAbilityAmount(p.damage, caster, p.apRatio, p.bonusAdRatio));
      const s = Math.round(
        scaleAbilityAmount(p.wallSlamDamage, caster, undefined, p.wallSlamBonusAdRatio),
      );
      parts.push(`击退 ${d} / 壁撞 ${s}`);
    } else if (p.kind === 'pull') {
      const d = Math.round(scaleAbilityAmount(p.damage, caster, p.apRatio, p.bonusAdRatio));
      parts.push(`钩索 ${d} 牵引`);
    } else if (p.kind === 'cone') {
      const d = Math.round(scaleAbilityAmount(p.damage, caster, p.apRatio, p.bonusAdRatio));
      const deg = Math.round((p.halfAngleRad * 360) / Math.PI);
      parts.push(`锥形 ${d} (${deg}°)`);
    } else if (p.kind === 'delayed-aoe') {
      const d = Math.round(scaleAbilityAmount(p.damage, caster, p.apRatio, p.bonusAdRatio));
      parts.push(`范围 ${d} (${p.delaySec.toFixed(1)}s)`);
    } else if (p.kind === 'zone') {
      const d = Math.round(scaleAbilityAmount(p.damagePerTick, caster, p.apRatio, p.bonusAdRatio));
      const h = Math.round(scaleAbilityAmount(p.healPerTick ?? 0, caster, p.healApRatio));
      const pct = p.maxHpPctPerTick ? `+${Math.round(p.maxHpPctPerTick * 1000) / 10}%最大生命` : '';
      parts.push(h > 0 ? `领域 ${d}/跳 · 疗 ${h}/跳` : `领域 ${d}${pct}/跳`);
    } else if (p.kind === 'periodic-pulse') {
      const d = Math.round(scaleAbilityAmount(p.damagePerPulse, caster, p.apRatio, p.bonusAdRatio));
      parts.push(`${p.debuffLabel} ${p.pulses}×${d} 晕眩`);
    } else if (p.kind === 'summon') {
      parts.push(`召唤 ${p.count} 虚灵 (${p.splitAfterAttacks ?? 6}攻分裂)`);
    } else if (p.kind === 'vortex') {
      const d = Math.round(scaleAbilityAmount(p.damagePerTick, caster, p.apRatio, p.bonusAdRatio));
      parts.push(
        `引导${p.durationSec.toFixed(1)}s 黑洞牵引 ${d}${p.damageType === 'true' ? '真' : '法'}伤/跳`,
      );
    } else if (p.kind === 'shield' || p.kind === 'ally-shield') {
      const a = Math.round(scaleAbilityAmount(p.amount, caster, p.apRatio, p.bonusAdRatio));
      parts.push(`${p.kind === 'ally-shield' ? '友方' : ''}护盾 ${a}`);
    } else if (p.kind === 'heal' || p.kind === 'ally-heal') {
      const a = Math.round(scaleAbilityAmount(p.amount, caster, p.apRatio, p.bonusAdRatio));
      parts.push(`${p.kind === 'ally-heal' ? '友方' : ''}治疗 ${a}`);
    } else if (p.kind === 'dash') {
      parts.push(`突进 ${p.maxDistance}m${p.canCrossCliff ? '(跨崖)' : ''}`);
    } else if (p.kind === 'blink') {
      parts.push(`闪烁 ${p.maxDistance}m${p.canCrossCliff ? '(跨崖)' : ''}`);
    } else if (p.kind === 'dispel') {
      parts.push(p.tier === 'strong' ? '强驱散' : '基础驱散');
    } else if (p.kind === 'reveal') {
      parts.push(`显形 ${p.radius}m`);
    }
  }
  return parts.join(' · ') || ab.label;
}

export function computeSimWorldHash(params: {
  tickCount: number;
  rng: SeededRandom;
  economy: EconomySystem;
  minions: MinionWaveSystem;
  units: readonly SimUnit[];
  structures: StructureSystem;
  projectiles: readonly SimProjectile[];
  delayedAoes: readonly SimDelayedAoe[];
  zones: readonly SimZone[];
  vortices: readonly SimVortex[];
  periodicPulses: readonly SimPeriodicPulse[];
  visionZones: readonly SimVisionZone[];
  objectives?: ObjectiveSystem | undefined;
}): number {
  const h = new Fnv1aHasher();
  h.pushInt(params.tickCount);
  h.pushInt(params.rng.getState());
  h.pushFloat(params.economy.gold, 10);
  h.pushInt(params.economy.level);
  h.pushInt(params.minions.currentWaveCount);
  for (const u of params.units) {
    h.pushInt(u.id);
    h.pushInt(u.alive ? 1 : 0);
    h.pushFloat(u.x);
    h.pushFloat(u.y);
    h.pushFloat(u.z);
    h.pushFloat(u.hp, 10);
    h.pushFloat(u.modifiers.getShieldTotal(), 10);
    h.pushInt(u.modifiers.modifiers.length);
    if (u.isSummon) h.pushInt(u.manualOrderKind.length);
  }
  for (const st of params.structures.getAllStates()) {
    h.pushInt(st.alive ? 1 : 0);
    h.pushFloat(st.hp, 10);
  }
  for (const p of params.projectiles) {
    h.pushInt(p.id);
    h.pushFloat(p.x);
    h.pushFloat(p.z);
  }
  for (const a of params.delayedAoes) {
    h.pushInt(a.id);
    h.pushFloat(a.remainingSec);
  }
  for (const z of params.zones) {
    h.pushInt(z.id);
    h.pushFloat(z.remainingSec);
  }
  for (const v of params.vortices) {
    h.pushInt(v.id);
    h.pushFloat(v.remainingSec);
  }
  for (const pp of params.periodicPulses) {
    h.pushInt(pp.id);
    h.pushInt(pp.remainingPulses);
    h.pushFloat(pp.timerSec);
  }
  for (const vz of params.visionZones) {
    h.pushInt(vz.id);
    h.pushFloat(vz.remainingSec);
  }
  if (params.objectives) {
    for (const rs of params.objectives.getSlotsSnapshot()) {
      h.pushInt(rs.state === 'active' ? 2 : rs.state === 'telegraph' ? 1 : 0);
      h.pushInt(rs.runeKind ? rs.runeKind.length : 0);
    }
  }
  return h.digest();
}

export interface BuildSnapshotParams {
  readonly tickCount: number;
  readonly simTimeSec: number;
  readonly matchLoop: boolean;
  readonly matchState: MatchState;
  readonly blueKills: number;
  readonly redKills: number;
  readonly mode: GameModeConfig;
  readonly activeTeam: TeamId;
  readonly map: CompiledMap;
  readonly hero: SimUnit;
  readonly economy: EconomySystem;
  readonly structures: StructureSystem;
  readonly minions: MinionWaveSystem;
  readonly objectives: ObjectiveSystem;
  readonly augments: AugmentSystem;
  readonly enableAugments: boolean;
  readonly minionsEnabled: boolean;
  readonly visionVersion: number;
  readonly units: readonly SimUnit[];
  readonly projectiles: readonly SimProjectile[];
  readonly delayedAoes: readonly SimDelayedAoe[];
  readonly zones: readonly SimZone[];
  readonly vortices: readonly SimVortex[];
  readonly periodicPulses?: readonly SimPeriodicPulse[] | undefined;
  readonly visionZones: readonly SimVisionZone[];
  readonly heroVisionRadius: number;
  readonly isNightVision: boolean;
  readonly pendingEvents: readonly CombatEvent[];
  readonly heroDraftOptions: readonly string[];
  readonly heroDraftRerolls: number;
  readonly travelPhase: HeroTravelPhase;
  readonly travelGate: FastTravelGateDef | null;
  readonly travelDest: FastTravelDestDef | null;
  readonly travelTimer: number;
  readonly inShopZone: boolean;
  readonly resolveGateDestination: (gate: FastTravelGateDef) => FastTravelDestDef | null;
}

export function buildSimWorldSnapshot(p: BuildSnapshotParams): SimWorldSnapshot {
  const sample = p.map.sampleAt(p.hero.x, p.hero.z);
  const brush = p.map.getBrushAt(p.hero.x, p.hero.z);

  const structures: M2StructureState[] = p.structures.getAllStates().map((st) => ({
    def: st.def,
    alive: st.alive,
    vulnerable: st.vulnerable,
    hp: st.hp,
    maxHp: st.maxHp,
    targetUnitId: st.targetUnitId,
    backdoorActive: st.backdoorActive,
    attackChargeProgress:
      st.targetUnitId !== null && st.attackCooldownSec > 0
        ? Math.max(0, Math.min(1, 1 - st.attackTimer / st.attackCooldownSec))
        : 0,
    heatStacks: st.heatStacks,
  }));

  const gates: M0GateState[] = p.map.blueprint.fastTravelGates.map((def) => {
    const activeDest = p.resolveGateDestination(def);
    return { def, activeDest, available: activeDest !== null };
  });

  const travelProgress =
    p.travelPhase === 'channeling' && p.travelGate
      ? Math.min(1, p.travelTimer / p.travelGate.channelSec)
      : p.travelPhase === 'flying' && p.travelGate
        ? Math.min(1, p.travelTimer / p.travelGate.flightSec)
        : 0;

  // Precompute active-team alive units & occupied brush IDs once in O(N) instead of O(N^2) brush lookups.
  const activeAllies: SimUnit[] = [];
  const activeAllyBrushIds = new Set<string>();
  for (let i = 0; i < p.units.length; i++) {
    const ally = p.units[i];
    if (!ally || !ally.alive || ally.team !== p.activeTeam) continue;
    activeAllies.push(ally);
    const allyBrush = p.map.getBrushAt(ally.x, ally.z);
    if (allyBrush) activeAllyBrushIds.add(allyBrush.id);
  }

  const unitSnaps: SimUnitSnapshot[] = p.units.map((u) => {
    const heroDef = u.heroId ? HEROES_BY_ID.get(u.heroId) : undefined;
    const timings = getEffectiveAttackTimings(u);
    const uBrush = p.map.getBrushAt(u.x, u.z);
    const revealed = u.modifiers.hasFlag('revealed');
    const hasStealth = u.modifiers.hasFlag('stealth');
    let visibleNormally = true;
    if (u.team !== p.activeTeam && !u.isDummy) {
      if (isUnitStealthConcealedFromTeam(u, p.activeTeam, p.structures)) {
        visibleNormally = false;
      } else if (!p.map.viewshed.isVisible(u.x, u.z, 0.25)) {
        visibleNormally = false;
      } else if (uBrush && !activeAllyBrushIds.has(uBrush.id)) {
        let revealedByProximity = false;
        for (let a = 0; a < activeAllies.length; a++) {
          const ally = activeAllies[a];
          if (ally && Math.hypot(ally.x - u.x, ally.z - u.z) <= BRUSH_REVEAL_PROXIMITY) {
            revealedByProximity = true;
            break;
          }
        }
        visibleNormally = revealedByProximity;
      }
    }
    const activeRuneBuffs: ActiveRuneBuffSnapshot[] = [];
    if (u.isHero) {
      for (let mIdx = 0; mIdx < u.modifiers.modifiers.length; mIdx++) {
        const mod = u.modifiers.modifiers[mIdx];
        if (!mod) continue;
        const rk = RUNE_MODIFIER_TO_KIND.get(mod.def.id);
        if (!rk) continue;
        const rDef = RUNE_DEFS[rk];
        activeRuneBuffs.push({
          kind: rk,
          label: mod.def.label || rDef.shortLabel,
          colorHex: rDef.colorHex,
          remainingSec: Math.max(0, mod.remainingSec),
          durationSec: Math.max(0.1, mod.durationSec),
        });
      }
    }
    const visibleToActiveTeam = visibleNormally || revealed;
    const revealedInFog = u.team !== p.activeTeam && !u.isDummy && !visibleNormally && revealed;
    const ch = u.channelState;
    const cs = u.castState;
    let castPhase: 'none' | 'windup' | 'channel' = 'none';
    let castAbilityId: string | null = null;
    let castLabel: string | null = null;
    let castSlot: AbilitySlot | null = null;
    let castRemainingSec = 0;
    let castDurationSec = 0;
    if (ch) {
      castPhase = 'channel';
      castAbilityId = ch.abilityId;
      castSlot = ch.slot;
      castLabel = u.abilities.get(ch.slot)?.label ?? ch.abilityId;
      castDurationSec = Math.max(0.01, ch.durationSec);
      castRemainingSec = Math.max(0, Math.min(castDurationSec, ch.remainingSec));
    } else if (cs) {
      castPhase = 'windup';
      castAbilityId = cs.ability.id;
      castSlot = cs.ability.slot;
      castLabel = cs.ability.label;
      castDurationSec = Math.max(0.01, cs.ability.windupSec);
      castRemainingSec = Math.max(0, Math.min(castDurationSec, cs.remainingSec));
    }
    const castProgress =
      castPhase === 'none'
        ? 0
        : Math.max(0, Math.min(1, 1 - castRemainingSec / Math.max(0.01, castDurationSec)));
    return {
      id: u.id,
      archetypeId: u.archetype.id,
      label: u.archetype.label,
      team: u.team,
      isPlayer: u.isPlayer,
      isHero: u.isHero,
      isAi: u.isAi,
      isDummy: u.isDummy,
      isSummon: u.isSummon,
      ownerUnitId: u.ownerUnitId,
      summonRemainingSec: u.summonRemainingSec,
      summonDurationSec: u.summonDurationSec,
      summonAttackCount: u.summonAttackCount,
      summonSplitAfter: u.summonSplitAfter,
      primaryShieldId: u.modifiers.shields[0]?.id ?? null,
      manualOrderKind: u.manualOrderKind,
      ...(u.isPlayer || (u.isSummon && u.ownerUnitId === 1)
        ? {
            waypoints: u.waypoints,
            waypointIndex: u.waypointIndex,
            targetX: u.targetX,
            targetZ: u.targetZ,
          }
        : {}),
      channeling: ch !== null,
      channelProgress: ch ? castProgress : 0,
      castPhase,
      castAbilityId,
      castLabel,
      castSlot,
      castRemainingSec,
      castDurationSec,
      castProgress,
      heroId: u.heroId,
      role: heroDef?.role ?? u.archetype.role ?? null,
      tintHex: heroDef?.tintHex ?? u.archetype.tintHex ?? (u.team === 'blue' ? 0x3b82f6 : 0xef4444),
      augmentIds: u.isHero && p.enableAugments ? [...p.augments.getSelectedIds(u.id)] : [],
      level: u.economy?.level ?? p.mode.startingLevel,
      alive: u.alive,
      x: u.x,
      y: u.y,
      z: u.z,
      prevX: u.prevX,
      prevY: u.prevY,
      prevZ: u.prevZ,
      yaw: u.yaw,
      prevYaw: u.prevYaw,
      radius: u.radius,
      hp: u.hp,
      maxHp: u.stats.maxHp,
      shield: u.modifiers.getShieldTotal(),
      moveSpeed: u.stats.moveSpeed,
      attackPhase: u.attackPhase,
      behaviorState: u.behaviorState,
      attackWindupSec: timings.windupSec,
      attackBackswingSec: timings.backswingSec,
      debuffFlags: u.modifiers.getActiveDebuffFlags(),
      stunned: u.modifiers.hasFlag('stun') || u.modifiers.hasFlag('airborne'),
      inStasis: u.modifiers.hasFlag('stasis'),
      inBrushStealth: (uBrush !== null || hasStealth) && !revealed,
      activeRuneBuffs,
      visibleToActiveTeam,
      revealedInFog,
      stats: { ...u.stats },
      respawnRemaining: Math.max(0, u.respawnTimer),
    };
  });

  const projSnaps: SimProjectileSnapshot[] = p.projectiles.map((pr) => ({
    id: pr.id,
    sourceId: pr.sourceId,
    team: pr.team,
    abilityId: pr.abilityId,
    x: pr.x,
    y: pr.y,
    z: pr.z,
    prevX: pr.prevX,
    prevZ: pr.prevZ,
    radius: pr.radius,
    heightLayer: pr.heightLayer,
    damageType: pr.damageType,
    isAutoAttack: pr.isAutoAttack,
    targetStructureId: pr.targetStructureId,
    kind: pr.projectileKind,
  }));

  const aoeSnaps: SimDelayedAoeSnapshot[] = p.delayedAoes.map((a) => ({
    id: a.id,
    sourceId: a.sourceId,
    team: a.team,
    abilityId: a.abilityId,
    x: a.x,
    y: a.y,
    z: a.z,
    radius: a.radius,
    remainingSec: a.remainingSec,
    delaySec: a.delaySec,
  }));

  const zoneSnaps: SimZoneSnapshot[] = p.zones.map((z) => ({
    id: z.id,
    sourceId: z.sourceId,
    team: z.team,
    abilityId: z.abilityId,
    x: z.x,
    y: z.y,
    z: z.z,
    radius: z.radius,
    remainingSec: z.remainingSec,
    durationSec: z.durationSec,
    isHealZone: z.healPerTick > 0,
    visualStyle: z.visualStyle,
  }));

  const vortexSnaps: SimVortexSnapshot[] = p.vortices.map((v) => ({
    id: v.id,
    sourceId: v.sourceId,
    team: v.team,
    abilityId: v.abilityId,
    x: v.x,
    y: v.y,
    z: v.z,
    outerPullRadius: v.outerPullRadius,
    controlRadius: v.controlRadius,
    durationSec: v.durationSec,
    remainingSec: v.remainingSec,
    elapsedSec: Math.max(0, v.durationSec - v.remainingSec),
    channeled: v.channeled,
    visionRadius: v.visionRadius,
  }));

  const periodicPulseSnaps: SimPeriodicPulseSnapshot[] = (p.periodicPulses ?? []).map((pp) => ({
    id: pp.id,
    abilityId: pp.abilityId,
    sourceId: pp.sourceId,
    targetId: pp.targetId,
    pulsesRemaining: pp.remainingPulses,
    totalPulses: pp.totalPulses,
    nextPulseInSec: Math.max(0, pp.timerSec),
    intervalSec: pp.intervalSec,
  }));

  const visionZoneSnaps: SimVisionZoneSnapshot[] = p.visionZones.map((vz) => ({
    id: vz.id,
    team: vz.team,
    x: vz.x,
    z: vz.z,
    radius: vz.radius,
    remainingSec: vz.remainingSec,
    durationSec: vz.durationSec,
    flying: vz.flying,
  }));

  const abilitySnaps: AbilitySlotSnapshot[] = [...p.hero.abilities.values()].map((ab) => {
    const spec = getCachedAbilitySpec(ab);
    const heroChannel = p.hero.channelState;
    const heroCast = p.hero.castState;
    let castingPhase: 'none' | 'windup' | 'channel' = 'none';
    let castRemainingSec = 0;
    let castDurationSec = 0;
    if (heroChannel && heroChannel.slot === ab.slot) {
      castingPhase = 'channel';
      castDurationSec = Math.max(0.01, heroChannel.durationSec);
      castRemainingSec = Math.max(0, Math.min(castDurationSec, heroChannel.remainingSec));
    } else if (heroCast && heroCast.ability.slot === ab.slot) {
      castingPhase = 'windup';
      castDurationSec = Math.max(0.01, ab.windupSec);
      castRemainingSec = Math.max(0, Math.min(castDurationSec, heroCast.remainingSec));
    }
    const castProgress =
      castingPhase === 'none'
        ? 0
        : Math.max(0, Math.min(1, 1 - castRemainingSec / Math.max(0.01, castDurationSec)));
    return {
      slot: ab.slot,
      id: ab.id,
      label: ab.label,
      cooldownRemaining: p.hero.abilityCooldowns.get(ab.slot) ?? 0,
      cooldownTotal: ab.cooldownSec * computeCooldownScale(p.hero.stats.cooldownHaste),
      range: spec.range,
      casting: castingPhase !== 'none',
      castingPhase,
      castRemainingSec,
      castDurationSec,
      castProgress,
      indicatorKind: spec.kind,
      indicatorRadius: spec.radius,
      indicatorWidth: spec.width,
      indicatorHalfAngleRad: spec.halfAngleRad,
      secondaryRadius: spec.secondaryRadius,
      selfCentered: spec.selfCentered,
      targetFilter: spec.targetFilter,
      blocksOnWall: spec.blocksOnWall,
      canCrossCliff: spec.canCrossCliff,
      castType: spec.castType,
      windupSec: spec.windupSec,
      mechanicTags: [...ab.mechanicTags],
      summary: getCachedAbilitySummary(ab, p.hero),
    };
  });

  const cs = p.hero.castState;
  const castSpec = cs ? getCachedAbilitySpec(cs.ability) : null;
  const castAim =
    cs && castSpec && castSpec.kind !== 'none'
      ? resolveAbilityAim(p.map, p.hero.x, p.hero.z, p.hero.yaw, castSpec, cs.targetX, cs.targetZ)
      : null;
  const castPreview =
    cs && castSpec && castAim && castSpec.kind !== 'none'
      ? {
          slot: cs.ability.slot,
          indicatorKind: castSpec.kind,
          radius: castSpec.radius,
          width: castSpec.width,
          halfAngleRad: castSpec.halfAngleRad,
          secondaryRadius: castSpec.secondaryRadius,
          targetX: castAim.aoeCenterX,
          targetZ: castAim.aoeCenterZ,
          endX: castAim.endX,
          endZ: castAim.endZ,
          hitWall: castAim.hitWall,
          targetUnitId: cs.targetId,
        }
      : null;

  const heroDraft: HeroDraftSnapshot = {
    options: [...p.heroDraftOptions],
    rerollsRemaining: p.heroDraftRerolls,
    selectedHeroId: p.hero.heroId ?? TEST_VANGUARD_ARCHETYPE.id,
  };

  const playerAugState = p.enableAugments ? p.augments.getState(p.hero.id) : null;
  const augmentDraft: AugmentDraftSnapshot | null = playerAugState?.pendingOffer
    ? {
        tier: playerAugState.pendingOffer.tier,
        options: playerAugState.pendingOffer.options,
        matchedIds: playerAugState.pendingOffer.matchedIds,
        rerollsRemaining: playerAugState.pendingOffer.rerollsRemaining,
      }
    : null;

  return {
    tick: p.tickCount,
    simTimeSec: p.simTimeSec,
    matchLoop: p.matchLoop,
    matchState: p.matchState,
    blueKills: p.blueKills,
    redKills: p.redKills,
    teamSize: p.mode.teamSize,
    overloadActive: p.simTimeSec >= p.mode.overloadStartSec,
    gold: Math.floor(p.economy.gold),
    level: p.economy.level,
    xp: Math.floor(p.economy.xp),
    xpToNext: p.economy.getXpToNextLevel(),
    playerStats: { ...p.hero.stats },
    airdropRemainingSec: p.economy.airdropRemainingSec,
    canShopNow: p.economy.canShopNow(p.inShopZone, p.hero.alive),
    inventory: p.economy.getSnapshots(p.hero.stats.cooldownHaste),
    activeTeam: p.activeTeam,
    hero: {
      team: p.hero.team,
      x: p.hero.x,
      y: p.hero.y,
      z: p.hero.z,
      prevX: p.hero.prevX,
      prevY: p.hero.prevY,
      prevZ: p.hero.prevZ,
      yaw: p.hero.yaw,
      prevYaw: p.hero.prevYaw,
      speed: p.hero.stats.moveSpeed,
      moving:
        p.hero.waypointIndex < p.hero.waypoints.length ||
        p.travelPhase === 'flying' ||
        p.hero.dashState !== null,
      zone: sample.zone,
      brushId: brush?.id ?? null,
      brushLabel: brush?.label ?? null,
      waypoints: p.hero.waypoints,
      waypointIndex: p.hero.waypointIndex,
      targetX: p.hero.targetX,
      targetZ: p.hero.targetZ,
      travelPhase: p.travelPhase,
      travelProgress,
      travelDestLabel: p.travelDest?.label ?? null,
      inShopZone: p.inShopZone,
    },
    structures,
    gates,
    tidalRune: p.objectives.getSnapshot(),
    runes: p.objectives.getSlotsSnapshot(),
    waveCount: p.minions.currentWaveCount,
    nextWaveSec: p.minions.getNextWaveRemaining(p.simTimeSec),
    minionsEnabled: p.minionsEnabled,
    visionVersion: p.visionVersion,
    navVersion: p.map.navGrid.version,
    units: unitSnaps,
    projectiles: projSnaps,
    delayedAoes: aoeSnaps,
    zones: zoneSnaps,
    vortices: vortexSnaps,
    periodicPulses: periodicPulseSnaps,
    visionZones: visionZoneSnaps,
    heroVisionRadius: p.heroVisionRadius,
    isNightVision: p.isNightVision,
    abilities: abilitySnaps,
    heroDraft,
    augmentDraft,
    playerAugments: p.enableAugments ? [...p.augments.getSelectedIds(p.hero.id)] : [],
    playerAttackTargetId: p.hero.attackTargetId,
    playerAttackStructureId: p.hero.attackStructureId,
    castPreview,
    allHeroAugments: p.enableAugments ? p.augments.getAllSelectedSnapshot() : {},
    combatEvents: [...p.pendingEvents],
  };
}
