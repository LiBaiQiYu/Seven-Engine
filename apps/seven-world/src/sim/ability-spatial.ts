import type { AbilityDef } from '../data/combat-defs';
import type { TeamId } from '../data/game-mode';
import type { CompiledMap } from './map-compiler';
import { resolveDashEndpoint } from './sim-geometry';
import type { AbilityIndicatorKind, AbilityTargetFilter } from './sim-types';

/**
 * Single-source-of-truth spatial specification, aim resolution, hit-testing, and preview
 * evaluation shared by AbilityExecutor, SnapshotBuilder, and AbilityIndicatorLayer (Layer 2).
 */

export interface AbilityTargetingSpec {
  readonly kind: AbilityIndicatorKind;
  readonly range: number;
  readonly radius: number;
  readonly width: number;
  readonly halfAngleRad: number;
  readonly secondaryRadius: number;
  readonly selfCentered: boolean;
  readonly targetFilter: AbilityTargetFilter;
  readonly blocksOnWall: boolean;
  readonly canCrossCliff: boolean;
  readonly castType: 'instant' | 'cast-point' | 'channel';
  readonly windupSec: number;
}

export interface AbilityAimResolution {
  readonly dirX: number;
  readonly dirZ: number;
  readonly yaw: number;
  readonly cursorDist: number;
  readonly clampedX: number;
  readonly clampedZ: number;
  readonly endX: number;
  readonly endZ: number;
  readonly endDist: number;
  readonly hitWall: boolean;
  readonly aoeCenterX: number;
  readonly aoeCenterZ: number;
  readonly inRange: boolean;
}

export type AbilityCastValidity =
  'valid' | 'out-of-range' | 'invalid-target' | 'on-cooldown' | 'cc-blocked';

export interface AbilitySpatialPreview {
  readonly spec: AbilityTargetingSpec;
  readonly aim: AbilityAimResolution;
  readonly validity: AbilityCastValidity;
  readonly targetUnitId: number | null;
  readonly targetUnitX: number;
  readonly targetUnitZ: number;
  readonly targetUnitRadius: number;
}

export interface PreviewTargetCandidate {
  readonly id: number;
  readonly team: TeamId;
  readonly isHero: boolean;
  readonly alive: boolean;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly inStasis?: boolean | undefined;
}

/** Derive canonical targeting & indicator spec from an AbilityDef's primitive list. */
export function deriveAbilityTargetingSpec(ability: AbilityDef): AbilityTargetingSpec {
  const prims = ability.primitives;
  let dashPrim: { maxDistance: number; canCrossCliff: boolean } | null = null;
  let conePrim: { range: number; halfAngleRad: number } | null = null;
  let aoePrim: { radius: number } | null = null;
  let vortexPrim: { controlRadius: number; outerPullRadius: number } | null = null;
  let summonPrim = false;
  let pulsePrim = false;
  let linePrim: { range: number; width: number; blocksOnWall: boolean } | null = null;
  let revealPrim: { radius: number } | null = null;
  let allyPrim: { range: number } | null = null;

  for (let i = 0; i < prims.length; i++) {
    const p = prims[i];
    if (!p) continue;
    if (p.kind === 'dash' || p.kind === 'blink') {
      if (!dashPrim) dashPrim = { maxDistance: p.maxDistance, canCrossCliff: p.canCrossCliff };
    } else if (p.kind === 'cone') {
      if (!conePrim) conePrim = { range: p.range, halfAngleRad: p.halfAngleRad };
    } else if (p.kind === 'vortex') {
      if (!vortexPrim) {
        vortexPrim = { controlRadius: p.controlRadius, outerPullRadius: p.outerPullRadius };
      }
    } else if (p.kind === 'summon') {
      summonPrim = true;
    } else if (p.kind === 'periodic-pulse') {
      pulsePrim = true;
    } else if (p.kind === 'delayed-aoe' || p.kind === 'zone') {
      if (!aoePrim) aoePrim = { radius: p.radius };
    } else if (p.kind === 'projectile') {
      if (!linePrim) {
        linePrim = {
          range: p.range,
          width: p.radius * 2,
          blocksOnWall: p.projectileHeight === 'ground',
        };
      }
    } else if (p.kind === 'knockback' || p.kind === 'pull') {
      if (!linePrim) linePrim = { range: p.range, width: p.width, blocksOnWall: false };
    } else if (p.kind === 'reveal') {
      if (!revealPrim) revealPrim = { radius: p.radius };
    } else if (p.kind === 'ally-shield' || p.kind === 'ally-heal') {
      if (!allyPrim) allyPrim = { range: p.range };
    }
  }

  const base = {
    castType: ability.castType,
    windupSec: ability.windupSec,
  };

  if (dashPrim) {
    return {
      ...base,
      kind: 'dash',
      range: dashPrim.maxDistance,
      radius: aoePrim ? aoePrim.radius : 1.2,
      width: 1.2,
      halfAngleRad: 0,
      secondaryRadius: aoePrim ? aoePrim.radius : 0,
      selfCentered: false,
      targetFilter: 'ground',
      blocksOnWall: !dashPrim.canCrossCliff,
      canCrossCliff: dashPrim.canCrossCliff,
    };
  }
  if (conePrim) {
    return {
      ...base,
      kind: 'cone',
      range: conePrim.range,
      radius: conePrim.range,
      width: 0,
      halfAngleRad: conePrim.halfAngleRad,
      secondaryRadius: 0,
      selfCentered: true,
      targetFilter: 'ground',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  if (vortexPrim) {
    return {
      ...base,
      kind: 'circle',
      range: Math.max(0, ability.range),
      radius: vortexPrim.controlRadius,
      width: vortexPrim.controlRadius * 2,
      halfAngleRad: 0,
      secondaryRadius: vortexPrim.outerPullRadius,
      selfCentered: false,
      targetFilter: 'ground',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  if (summonPrim) {
    return {
      ...base,
      kind: 'circle',
      range: Math.max(0, ability.range),
      radius: 2.6,
      width: 5.2,
      halfAngleRad: 0,
      secondaryRadius: 0,
      selfCentered: false,
      targetFilter: 'ground',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  if (pulsePrim) {
    return {
      ...base,
      kind: 'unit-target',
      range: Math.max(0, ability.range),
      radius: 0,
      width: 0,
      halfAngleRad: 0,
      secondaryRadius: 0,
      selfCentered: false,
      targetFilter: 'enemy-unit',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  if (aoePrim) {
    const selfCentered = ability.range <= 0;
    return {
      ...base,
      kind: 'circle',
      range: Math.max(0, ability.range),
      radius: aoePrim.radius,
      width: aoePrim.radius * 2,
      halfAngleRad: 0,
      secondaryRadius: revealPrim ? revealPrim.radius : 0,
      selfCentered,
      targetFilter: selfCentered ? 'none' : 'ground',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  if (linePrim) {
    return {
      ...base,
      kind: 'line',
      range: linePrim.range,
      radius: linePrim.width * 0.5,
      width: linePrim.width,
      halfAngleRad: 0,
      secondaryRadius: 0,
      selfCentered: false,
      targetFilter: 'ground',
      blocksOnWall: linePrim.blocksOnWall,
      canCrossCliff: !linePrim.blocksOnWall,
    };
  }
  if (revealPrim) {
    const selfCentered = ability.range <= 0;
    return {
      ...base,
      kind: 'circle',
      range: Math.max(0, ability.range),
      radius: revealPrim.radius,
      width: revealPrim.radius * 2,
      halfAngleRad: 0,
      secondaryRadius: 0,
      selfCentered,
      targetFilter: selfCentered ? 'none' : 'ground',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  if (allyPrim) {
    return {
      ...base,
      kind: 'unit-target',
      range: allyPrim.range,
      radius: 1.15,
      width: 0,
      halfAngleRad: 0,
      secondaryRadius: 0,
      selfCentered: false,
      targetFilter: 'ally-hero',
      blocksOnWall: false,
      canCrossCliff: true,
    };
  }
  return {
    ...base,
    kind: 'none',
    range: Math.max(0, ability.range),
    radius: 0,
    width: 0,
    halfAngleRad: 0,
    secondaryRadius: 0,
    selfCentered: true,
    targetFilter: 'none',
    blocksOnWall: false,
    canCrossCliff: true,
  };
}

/**
 * Exact wall-march matching ground projectile collision (`!map.isWalkable` stops projectile).
 * Starts slightly forward (`0.6m`) to mirror executor spawn offset while staying safe near walls.
 */
export function raymarchGroundLine(
  map: CompiledMap,
  x0: number,
  z0: number,
  dirX: number,
  dirZ: number,
  maxRange: number,
): { endX: number; endZ: number; dist: number; hitWall: boolean } {
  const step = 0.35;
  const startOffset = Math.min(0.6, maxRange * 0.25);
  let lastX = x0;
  let lastZ = z0;
  let lastD = 0;
  for (let d = startOffset; d <= maxRange; d += step) {
    const px = x0 + dirX * d;
    const pz = z0 + dirZ * d;
    if (!map.isWalkable(px, pz)) {
      return { endX: px, endZ: pz, dist: d, hitWall: true };
    }
    lastX = px;
    lastZ = pz;
    lastD = d;
  }
  if (lastD < maxRange) {
    const px = x0 + dirX * maxRange;
    const pz = z0 + dirZ * maxRange;
    if (!map.isWalkable(px, pz)) {
      return { endX: px, endZ: pz, dist: maxRange, hitWall: true };
    }
    return { endX: px, endZ: pz, dist: maxRange, hitWall: false };
  }
  return { endX: lastX, endZ: lastZ, dist: lastD, hitWall: false };
}

/** Resolve exact aim direction, clamped endpoint, wall block, and AOE center for preview & cast. */
export function resolveAbilityAim(
  map: CompiledMap,
  originX: number,
  originZ: number,
  originYaw: number,
  spec: AbilityTargetingSpec,
  cursorX: number,
  cursorZ: number,
): AbilityAimResolution {
  let dx = cursorX - originX;
  let dz = cursorZ - originZ;
  const cursorDist = Math.hypot(dx, dz);
  if (cursorDist > 1e-4) {
    dx /= cursorDist;
    dz /= cursorDist;
  } else {
    dx = Math.sin(originYaw);
    dz = Math.cos(originYaw);
  }
  const yaw = Math.atan2(dx, dz);

  if (spec.kind === 'dash') {
    const desired = cursorDist > 0.5 ? Math.min(cursorDist, spec.range) : spec.range;
    const end = resolveDashEndpoint(map, originX, originZ, dx, dz, desired, spec.canCrossCliff);
    const hitWall = !spec.canCrossCliff && end.dist + 0.45 < desired;
    return {
      dirX: dx,
      dirZ: dz,
      yaw,
      cursorDist,
      clampedX: originX + dx * desired,
      clampedZ: originZ + dz * desired,
      endX: end.x,
      endZ: end.z,
      endDist: end.dist,
      hitWall,
      aoeCenterX: end.x,
      aoeCenterZ: end.z,
      inRange: cursorDist <= spec.range + 0.05,
    };
  }

  if (spec.kind === 'line') {
    const maxR = Math.max(0.5, spec.range);
    const clampedX = originX + dx * maxR;
    const clampedZ = originZ + dz * maxR;
    if (spec.blocksOnWall) {
      const march = raymarchGroundLine(map, originX, originZ, dx, dz, maxR);
      return {
        dirX: dx,
        dirZ: dz,
        yaw,
        cursorDist,
        clampedX,
        clampedZ,
        endX: march.endX,
        endZ: march.endZ,
        endDist: march.dist,
        hitWall: march.hitWall,
        aoeCenterX: march.endX,
        aoeCenterZ: march.endZ,
        inRange: true,
      };
    }
    return {
      dirX: dx,
      dirZ: dz,
      yaw,
      cursorDist,
      clampedX,
      clampedZ,
      endX: clampedX,
      endZ: clampedZ,
      endDist: maxR,
      hitWall: false,
      aoeCenterX: clampedX,
      aoeCenterZ: clampedZ,
      inRange: true,
    };
  }

  if (spec.kind === 'circle') {
    if (spec.selfCentered) {
      return {
        dirX: dx,
        dirZ: dz,
        yaw,
        cursorDist,
        clampedX: originX,
        clampedZ: originZ,
        endX: originX,
        endZ: originZ,
        endDist: 0,
        hitWall: false,
        aoeCenterX: originX,
        aoeCenterZ: originZ,
        inRange: true,
      };
    }
    const clampedDist = Math.min(cursorDist, spec.range);
    const cx = originX + dx * clampedDist;
    const cz = originZ + dz * clampedDist;
    return {
      dirX: dx,
      dirZ: dz,
      yaw,
      cursorDist,
      clampedX: cx,
      clampedZ: cz,
      endX: cx,
      endZ: cz,
      endDist: clampedDist,
      hitWall: false,
      aoeCenterX: cx,
      aoeCenterZ: cz,
      inRange: cursorDist <= spec.range + 0.05,
    };
  }

  if (spec.kind === 'cone') {
    const endX = originX + dx * spec.range;
    const endZ = originZ + dz * spec.range;
    return {
      dirX: dx,
      dirZ: dz,
      yaw,
      cursorDist,
      clampedX: endX,
      clampedZ: endZ,
      endX,
      endZ,
      endDist: spec.range,
      hitWall: false,
      aoeCenterX: originX,
      aoeCenterZ: originZ,
      inRange: true,
    };
  }

  const clampedDist = spec.range > 0 ? Math.min(cursorDist, spec.range) : 0;
  const cx = originX + dx * clampedDist;
  const cz = originZ + dz * clampedDist;
  return {
    dirX: dx,
    dirZ: dz,
    yaw,
    cursorDist,
    clampedX: cx,
    clampedZ: cz,
    endX: cx,
    endZ: cz,
    endDist: clampedDist,
    hitWall: false,
    aoeCenterX: cx,
    aoeCenterZ: cz,
    inRange: spec.range <= 0 || cursorDist <= spec.range + 0.05,
  };
}

/** Shared preview evaluator for UI indicator & input cast confirmation. */
export function evaluateAbilityPreview(
  map: CompiledMap,
  caster: { readonly x: number; readonly z: number; readonly yaw: number; readonly team: TeamId },
  spec: AbilityTargetingSpec,
  cooldownRemaining: number,
  ccBlocked: boolean,
  cursorX: number,
  cursorZ: number,
  hoveredUnit: PreviewTargetCandidate | null,
): AbilitySpatialPreview {
  const aim = resolveAbilityAim(map, caster.x, caster.z, caster.yaw, spec, cursorX, cursorZ);
  let validity: AbilityCastValidity = 'valid';
  let targetUnitId: number | null = null;
  let targetUnitX = aim.clampedX;
  let targetUnitZ = aim.clampedZ;
  let targetUnitRadius = spec.radius;

  if (ccBlocked) {
    validity = 'cc-blocked';
  } else if (cooldownRemaining > 0.05) {
    validity = 'on-cooldown';
  } else if (spec.targetFilter === 'ally-hero') {
    if (
      hoveredUnit &&
      hoveredUnit.alive &&
      hoveredUnit.isHero &&
      hoveredUnit.team === caster.team &&
      !hoveredUnit.inStasis
    ) {
      targetUnitId = hoveredUnit.id;
      targetUnitX = hoveredUnit.x;
      targetUnitZ = hoveredUnit.z;
      targetUnitRadius = hoveredUnit.radius;
      const dist = Math.hypot(hoveredUnit.x - caster.x, hoveredUnit.z - caster.z);
      if (dist > spec.range + hoveredUnit.radius) {
        validity = 'out-of-range';
      }
    } else {
      validity = 'invalid-target';
    }
  } else if (spec.targetFilter === 'enemy-unit') {
    if (
      hoveredUnit &&
      hoveredUnit.alive &&
      hoveredUnit.team !== caster.team &&
      !hoveredUnit.inStasis
    ) {
      targetUnitId = hoveredUnit.id;
      targetUnitX = hoveredUnit.x;
      targetUnitZ = hoveredUnit.z;
      targetUnitRadius = hoveredUnit.radius;
      const dist = Math.hypot(hoveredUnit.x - caster.x, hoveredUnit.z - caster.z);
      if (dist > spec.range + hoveredUnit.radius) {
        validity = 'out-of-range';
      }
    } else {
      validity = 'invalid-target';
    }
  } else if (spec.kind === 'circle' && !spec.selfCentered && !aim.inRange) {
    validity = 'out-of-range';
  }

  return { spec, aim, validity, targetUnitId, targetUnitX, targetUnitZ, targetUnitRadius };
}

/** Shared exact line-box hit test (matches `line` indicator width & range). */
export function isUnitHitByLine(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  range: number,
  halfWidth: number,
  minAlong: number,
  ux: number,
  uz: number,
  uRadius: number,
): boolean {
  const rx = ux - originX;
  const rz = uz - originZ;
  const projAlong = rx * dirX + rz * dirZ;
  const projPerp = Math.abs(rx * -dirZ + rz * dirX);
  return projAlong >= minAlong && projAlong <= range + uRadius && projPerp <= halfWidth + uRadius;
}

/** Shared exact cone-sector hit test (matches `cone` indicator range & halfAngleRad). */
export function isUnitHitByCone(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  range: number,
  halfAngleRad: number,
  ux: number,
  uz: number,
  uRadius: number,
): boolean {
  const rx = ux - originX;
  const rz = uz - originZ;
  const dist = Math.hypot(rx, rz);
  if (dist > range + uRadius) return false;
  if (dist <= uRadius + 0.05) return true;
  const dot = (rx * dirX + rz * dirZ) / dist;
  const cosAngle = Math.cos(halfAngleRad);
  if (dot >= cosAngle) return true;
  const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
  const radiusSlack = Math.asin(Math.min(1, uRadius / Math.max(dist, 0.01)));
  return ang <= halfAngleRad + radiusSlack;
}

/** Shared exact circle AOE hit test (matches `circle` indicator radius). */
export function isUnitHitByCircle(
  cx: number,
  cz: number,
  radius: number,
  ux: number,
  uz: number,
  uRadius: number,
): boolean {
  const dx = ux - cx;
  const dz = uz - cz;
  const r = radius + uRadius;
  return dx * dx + dz * dz <= r * r;
}
