import type { AbilitySlot } from '../data/combat-defs';
import {
  type AbilitySpatialPreview,
  type AbilityTargetingSpec,
  evaluateAbilityPreview,
} from '../sim/ability-spatial';
import type { CompiledMap } from '../sim/map-compiler';
import type { AbilitySlotSnapshot, SimUnitSnapshot, SimWorldSnapshot } from '../sim/sim-types';
import type { SimWorld } from '../sim/sim-world';
import type { ArenaRenderer, ScenePickResult } from '../render/arena-renderer';

/**
 * Clean MOBA input controller (Layer 5: browser adapter).
 * Centralizes cast modes (indicator / normal / quick), single-ray scene picking,
 * RMB command prioritization & drag thresholding, LMB unit/structure inspection,
 * and UI/modal hotkey gating so inputs never fight each other or leak stale orders.
 */

export type CastMode = 'quick-cast-indicator' | 'normal-cast' | 'quick-cast';

const CAST_MODE_ORDER: readonly CastMode[] = ['quick-cast-indicator', 'normal-cast', 'quick-cast'];

export const CAST_MODE_LABELS: Readonly<Record<CastMode, string>> = {
  'quick-cast-indicator': '指示器',
  'normal-cast': '常规',
  'quick-cast': '快捷',
};

const ABILITY_KEY_MAP: Readonly<Record<string, AbilitySlot>> = {
  KeyQ: 'q',
  KeyW: 'w',
  KeyE: 'e',
  KeyR: 'r',
  KeyD: 'd',
};

/** Hold-to-reveal binding for tower attack ranges; future keybinding settings can override this list. */
const TOWER_RANGE_REVEAL_CODES: ReadonlySet<string> = new Set(['AltLeft', 'AltRight']);

const DRAG_THRESHOLD_PX = 6;
const DRAG_HOLD_MS = 140;
const DRAG_REPEAT_MS = 95;
const MOVE_DEDUP_DIST = 0.55;

function toTargetingSpec(ab: AbilitySlotSnapshot): AbilityTargetingSpec {
  return {
    kind: ab.indicatorKind,
    range: ab.range,
    radius: ab.indicatorRadius,
    width: ab.indicatorWidth,
    halfAngleRad: ab.indicatorHalfAngleRad,
    secondaryRadius: ab.secondaryRadius,
    selfCentered: ab.selfCentered,
    targetFilter: ab.targetFilter,
    blocksOnWall: ab.blocksOnWall,
    canCrossCliff: ab.canCrossCliff,
    castType: ab.castType,
    windupSec: ab.windupSec,
  };
}

function isEditableTarget(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (el as HTMLElement).isContentEditable
  );
}

export interface InputControllerDeps {
  readonly canvas: HTMLCanvasElement;
  readonly world: SimWorld;
  readonly renderer: ArenaRenderer;
  readonly map: CompiledMap;
  readonly isModalBlocking: () => boolean;
  readonly onUnlockAudio: () => void;
  readonly onInspectUnit: (unitId: number | null) => void;
  readonly onInspectStructure: (structureId: string | null) => void;
  readonly onArmedSlotChange: (slot: AbilitySlot | null) => void;
  readonly onSlotPulse: (slot: AbilitySlot) => void;
  readonly onCastModeChange: (mode: CastMode) => void;
  readonly onToggleShop: () => void;
  readonly onCycleDayNight: () => void;
  readonly onToggleTowerRanges: () => void;
  /** Hold-to-reveal while Alt (or future configured binding) is pressed; false restores pinned state. */
  readonly onTowerRangeHold: (held: boolean) => void;
  readonly onToggleCameraPreset: () => void;
  readonly onToggleFollow: () => void;
  readonly onSetOverlay: (mode: 'vision' | 'elevation' | 'navgrid' | 'brush' | 'none') => void;
  readonly onPanZoomDelta: (panX: number, panY: number, zoom: number) => void;
  readonly onDisableFollowForPan: () => void;
}

export class MobaInputController {
  public readonly pressedKeys = new Set<string>();
  public cursorClientX = 0;
  public cursorClientY = 0;

  private castMode: CastMode = 'quick-cast-indicator';
  private armedSlot: AbilitySlot | null = null;
  private armedTrigger: 'hold-indicator' | 'normal-cast' | null = null;
  private towerRangeHeld = false;
  private hudHoverAbility: AbilitySlotSnapshot | null = null;
  private attackTargetMode = false;

  private middleDragging = false;
  private rightDragging = false;
  private rightDragAllowed = false;
  private rightDownX = 0;
  private rightDownY = 0;
  private rightDownAt = 0;
  private lastMoveIssuedAt = 0;
  private lastMoveDestX = NaN;
  private lastMoveDestZ = NaN;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private latestPick: ScenePickResult | null = null;
  private lastPreview: AbilitySpatialPreview | null = null;
  private pointerDirty = true;
  private lastSnapshot: SimWorldSnapshot | null = null;
  private lastAlpha = 1;

  public constructor(private readonly deps: InputControllerDeps) {
    this.cursorClientX = window.innerWidth * 0.5;
    this.cursorClientY = window.innerHeight * 0.5;
    this.bindEvents();
  }

  public getCastMode(): CastMode {
    return this.castMode;
  }

  public cycleCastMode(): CastMode {
    const idx = CAST_MODE_ORDER.indexOf(this.castMode);
    this.castMode = CAST_MODE_ORDER[(idx + 1) % CAST_MODE_ORDER.length] ?? 'quick-cast-indicator';
    this.clearArming();
    this.deps.onCastModeChange(this.castMode);
    return this.castMode;
  }

  public setHudHoveredAbility(ab: AbilitySlotSnapshot | null): void {
    this.hudHoverAbility = ab;
  }

  public handleHudAbilityClick(slot: AbilitySlot): void {
    const snap = this.lastSnapshot ?? this.deps.world.getSnapshot();
    const ab = snap.abilities.find((a) => a.slot === slot);
    if (!ab) return;
    if (ab.targetFilter === 'none' && ab.indicatorKind === 'none') {
      this.enqueueCastSelfOrInstant(slot);
      return;
    }
    this.setAttackMode(false);
    this.setArmed(slot, 'normal-cast');
  }

  public cancelActiveModes(): void {
    if (this.armedSlot !== null) this.clearArming();
    if (this.attackTargetMode) this.setAttackMode(false);
  }

  private setAttackMode(active: boolean): void {
    this.attackTargetMode = active;
    this.deps.renderer.setAttackTargetMode(active);
  }

  private setArmed(slot: AbilitySlot, trigger: 'hold-indicator' | 'normal-cast'): void {
    this.armedSlot = slot;
    this.armedTrigger = trigger;
    this.deps.onArmedSlotChange(slot);
  }

  private clearArming(): void {
    this.armedSlot = null;
    this.armedTrigger = null;
    this.lastPreview = null;
    this.deps.renderer.setAbilityPreview(null);
    this.deps.onArmedSlotChange(null);
  }

  private resetDragState(): void {
    this.middleDragging = false;
    this.rightDragging = false;
    this.rightDragAllowed = false;
    this.pressedKeys.clear();
    this.releaseTowerRangeHold();
  }

  private releaseTowerRangeHold(): void {
    if (!this.towerRangeHeld) return;
    this.towerRangeHeld = false;
    this.deps.onTowerRangeHold(false);
  }

  private bindEvents(): void {
    const canvas = this.deps.canvas;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault();
    });

    canvas.addEventListener('mousedown', (e) => {
      this.deps.onUnlockAudio();
      this.cursorClientX = e.clientX;
      this.cursorClientY = e.clientY;
      this.pointerDirty = true;

      const snap = this.lastSnapshot ?? this.deps.world.getSnapshot();
      if (this.deps.isModalBlocking() || snap.matchState !== 'playing') return;

      if (e.button === 1) {
        e.preventDefault();
        this.middleDragging = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.deps.onDisableFollowForPan();
        return;
      }

      const pick = this.deps.renderer.pickSceneAt(e.clientX, e.clientY, snap, this.lastAlpha);
      this.latestPick = pick;
      this.pointerDirty = false;

      if (e.button === 2) {
        e.preventDefault();
        // RMB cancels armed ability or attack-target mode first (never wanders).
        if (this.armedSlot !== null || this.attackTargetMode) {
          this.cancelActiveModes();
          this.rightDragging = false;
          this.rightDragAllowed = false;
          return;
        }
        this.rightDragging = true;
        this.rightDownX = e.clientX;
        this.rightDownY = e.clientY;
        this.rightDownAt = performance.now();
        this.rightDragAllowed = this.handleRightClick(pick, snap);
        this.lastMoveIssuedAt = this.rightDownAt;
        return;
      }

      if (e.button === 0) {
        if (this.armedSlot !== null) {
          e.preventDefault();
          const committed = this.tryConfirmCast(this.armedSlot, pick, snap);
          if (committed) this.clearArming();
          return;
        }
        if (this.attackTargetMode) {
          e.preventDefault();
          this.issueSmartAttack(pick, snap);
          this.setAttackMode(false);
          return;
        }
        // Normal LMB selection/inspection (units of any team or any alive structure).
        if (pick.unit && !pick.unit.isPlayer) {
          this.deps.onInspectStructure(null);
          this.deps.onInspectUnit(pick.unit.id);
        } else if (pick.structure) {
          this.deps.onInspectUnit(null);
          this.deps.onInspectStructure(pick.structure.def.id);
        } else {
          this.deps.onInspectUnit(null);
          this.deps.onInspectStructure(null);
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      this.cursorClientX = e.clientX;
      this.cursorClientY = e.clientY;
      this.pointerDirty = true;
      if (this.middleDragging && (e.buttons & 4) === 0) this.middleDragging = false;
      if (this.rightDragging && (e.buttons & 2) === 0) {
        this.rightDragging = false;
        this.rightDragAllowed = false;
      }
      if (this.middleDragging) {
        this.deps.onPanZoomDelta(
          e.clientX - this.lastPointerX,
          -(e.clientY - this.lastPointerY),
          0,
        );
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
      if (this.rightDragging && this.rightDragAllowed && !this.middleDragging) {
        const now = performance.now();
        const movedPx = Math.hypot(e.clientX - this.rightDownX, e.clientY - this.rightDownY);
        if (
          (movedPx >= DRAG_THRESHOLD_PX || now - this.rightDownAt >= DRAG_HOLD_MS) &&
          now - this.lastMoveIssuedAt >= DRAG_REPEAT_MS
        ) {
          const snap = this.lastSnapshot ?? this.deps.world.getSnapshot();
          const hit = this.deps.renderer.pickGround(e.clientX, e.clientY);
          if (hit) {
            this.issueMoveDeduped(hit.x, hit.z, false);
            this.lastMoveIssuedAt = now;
          }
          this.pointerDirty = snap.tick >= 0;
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 1 || (e.buttons & 4) === 0) this.middleDragging = false;
      if (e.button === 2 || (e.buttons & 2) === 0) {
        this.rightDragging = false;
        this.rightDragAllowed = false;
      }
    });

    window.addEventListener('blur', () => this.resetDragState());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.resetDragState();
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.deps.onPanZoomDelta(
          0,
          0,
          -Math.sign(e.deltaY) * Math.min(2.5, Math.abs(e.deltaY) / 100),
        );
      },
      { passive: false },
    );

    window.addEventListener('keydown', (e) => {
      this.deps.onUnlockAudio();
      if (isEditableTarget(document.activeElement)) return;
      const snap = this.lastSnapshot ?? this.deps.world.getSnapshot();
      if (TOWER_RANGE_REVEAL_CODES.has(e.code)) {
        e.preventDefault();
        if (!this.towerRangeHeld && !this.deps.isModalBlocking() && snap.matchState === 'playing') {
          this.towerRangeHeld = true;
          this.deps.onTowerRangeHold(true);
        }
        return;
      }
      if (e.code === 'Escape') {
        this.cancelActiveModes();
        return;
      }
      if (this.deps.isModalBlocking() || snap.matchState !== 'playing') return;

      if (e.repeat) return;
      this.pressedKeys.add(e.code);

      const slot = ABILITY_KEY_MAP[e.code];
      if (slot) {
        this.handleAbilityKeyDown(slot, snap);
        return;
      }
      if (e.code === 'KeyB') {
        this.deps.onToggleShop();
      } else if (e.code === 'KeyC') {
        this.useActiveItemAtCursor(0);
      } else if (e.code === 'KeyF') {
        this.useActiveItemAtCursor(1);
      } else if (e.code === 'KeyA') {
        this.clearArming();
        if (this.attackTargetMode) {
          const pick = this.refreshPick(snap);
          this.issueSmartAttack(pick, snap);
          this.setAttackMode(false);
        } else {
          this.setAttackMode(true);
        }
      } else if (e.code === 'KeyS') {
        this.cancelActiveModes();
        this.deps.world.enqueueCommand({
          tick: this.deps.world.tick,
          actorId: 0,
          kind: 'stop',
          payload: {},
        });
      } else if (e.code === 'KeyT') {
        this.deps.onToggleTowerRanges();
      } else if (e.code === 'KeyG') {
        this.deps.world.enqueueCommand({
          tick: this.deps.world.tick,
          actorId: 0,
          kind: 'useGate',
          payload: {},
        });
      } else if (e.code === 'KeyN') {
        this.deps.onCycleDayNight();
      } else if (e.code === 'KeyV') {
        this.deps.onToggleCameraPreset();
      } else if (e.code === 'Space') {
        e.preventDefault();
        this.deps.onToggleFollow();
      } else if (e.code === 'Digit1') {
        this.deps.onSetOverlay('vision');
      } else if (e.code === 'Digit2') {
        this.deps.onSetOverlay('elevation');
      } else if (e.code === 'Digit3') {
        this.deps.onSetOverlay('navgrid');
      } else if (e.code === 'Digit4') {
        this.deps.onSetOverlay('brush');
      } else if (e.code === 'Digit5') {
        this.deps.onSetOverlay('none');
      }
    });

    window.addEventListener('keyup', (e) => {
      if (TOWER_RANGE_REVEAL_CODES.has(e.code)) {
        e.preventDefault();
        this.releaseTowerRangeHold();
        return;
      }
      this.pressedKeys.delete(e.code);
      const slot = ABILITY_KEY_MAP[e.code];
      if (slot && this.armedSlot === slot && this.armedTrigger === 'hold-indicator') {
        const snap = this.lastSnapshot ?? this.deps.world.getSnapshot();
        const pick = this.refreshPick(snap);
        this.tryConfirmCast(slot, pick, snap);
        this.clearArming();
      }
    });
  }

  /** Run once per rendered frame: single unified pick -> hover highlights -> indicator -> cursor. */
  public updateFrame(snapshot: SimWorldSnapshot, alpha: number): void {
    this.lastSnapshot = snapshot;
    this.lastAlpha = alpha;

    const pick = this.deps.renderer.pickSceneAt(
      this.cursorClientX,
      this.cursorClientY,
      snapshot,
      alpha,
    );
    this.latestPick = pick;
    this.pointerDirty = false;

    const activeSlot = this.armedSlot;
    const activeAb = activeSlot
      ? (snapshot.abilities.find((a) => a.slot === activeSlot) ?? null)
      : this.hudHoverAbility;

    const player = snapshot.units.find((u) => u.isPlayer);
    let preview: AbilitySpatialPreview | null = null;
    if (activeAb && player && pick.ground) {
      const spec = toTargetingSpec(activeAb);
      const hovered =
        spec.targetFilter === 'ally-hero'
          ? pick.allyUnit
          : spec.targetFilter === 'enemy-unit'
            ? pick.enemyUnit
            : pick.unit;
      const isStrongCleanse = activeAb.mechanicTags.includes('dispel:strong');
      const ccBlocked =
        !isStrongCleanse &&
        (player.stunned || player.debuffFlags.includes('silence') || player.inStasis);
      preview = evaluateAbilityPreview(
        this.deps.map,
        { x: player.x, z: player.z, yaw: player.yaw, team: player.team },
        spec,
        activeAb.cooldownRemaining,
        ccBlocked,
        pick.ground.x,
        pick.ground.z,
        hovered
          ? {
              id: hovered.id,
              team: hovered.team,
              isHero: hovered.isHero,
              alive: hovered.alive,
              x: hovered.x,
              z: hovered.z,
              radius: hovered.radius,
              inStasis: hovered.inStasis,
            }
          : null,
      );
    }
    this.lastPreview = preview;
    this.deps.renderer.setAbilityPreview(preview);

    const enemyHoverId = pick.enemyUnit?.id ?? null;
    const structHoverId = pick.enemyUnit ? null : (pick.structure?.def.id ?? null);
    const allyHoverId = preview?.spec.targetFilter === 'ally-hero' ? preview.targetUnitId : null;
    this.deps.renderer.setHoveredTarget(enemyHoverId, structHoverId, allyHoverId);

    // Restrained accurate cursor feedback.
    const canvas = this.deps.canvas;
    const isCastInvalid =
      preview !== null &&
      this.armedSlot !== null &&
      (preview.validity === 'invalid-target' ||
        preview.validity === 'on-cooldown' ||
        preview.validity === 'cc-blocked');
    const isAllyCast = preview !== null && preview.spec.targetFilter === 'ally-hero';
    canvas.classList.toggle('sw-cursor--invalid', isCastInvalid);
    canvas.classList.toggle(
      'sw-cursor--ally',
      !isCastInvalid && isAllyCast && this.armedSlot !== null,
    );
    canvas.classList.toggle(
      'sw-cursor--cast',
      !isCastInvalid && !isAllyCast && this.armedSlot !== null,
    );
    canvas.classList.toggle(
      'sw-cursor--attack',
      this.armedSlot === null &&
        (this.attackTargetMode ||
          enemyHoverId !== null ||
          (pick.structure !== null &&
            pick.structure.def.team !== snapshot.activeTeam &&
            pick.structure.vulnerable)),
    );
  }

  private refreshPick(snap: SimWorldSnapshot): ScenePickResult {
    if (!this.pointerDirty && this.latestPick) return this.latestPick;
    const p = this.deps.renderer.pickSceneAt(
      this.cursorClientX,
      this.cursorClientY,
      snap,
      this.lastAlpha,
    );
    this.latestPick = p;
    this.pointerDirty = false;
    return p;
  }

  private handleAbilityKeyDown(slot: AbilitySlot, snap: SimWorldSnapshot): void {
    const ab = snap.abilities.find((a) => a.slot === slot);
    if (!ab) return;

    // Instant no-target self abilities always cast immediately in all modes.
    if (ab.targetFilter === 'none' && ab.indicatorKind === 'none') {
      this.clearArming();
      this.enqueueCastSelfOrInstant(slot);
      return;
    }

    this.setAttackMode(false);
    if (this.castMode === 'quick-cast') {
      const pick = this.refreshPick(snap);
      this.tryConfirmCast(slot, pick, snap);
      return;
    }
    if (this.castMode === 'normal-cast') {
      if (this.armedSlot === slot) this.clearArming();
      else this.setArmed(slot, 'normal-cast');
      return;
    }
    // quick-cast-indicator: hold to aim, release to cast.
    this.setArmed(slot, 'hold-indicator');
  }

  private enqueueCastSelfOrInstant(slot: AbilitySlot): void {
    this.deps.onSlotPulse(slot);
    this.deps.world.enqueueCommand({
      tick: this.deps.world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot },
    });
  }

  private tryConfirmCast(
    slot: AbilitySlot,
    pick: ScenePickResult,
    snap: SimWorldSnapshot,
  ): boolean {
    const ab = snap.abilities.find((a) => a.slot === slot);
    const player = snap.units.find((u) => u.isPlayer);
    if (!ab || !player) return false;
    if (!pick.ground && ab.targetFilter !== 'none') return false;

    const spec = toTargetingSpec(ab);
    const targetCandidate =
      spec.targetFilter === 'ally-hero'
        ? pick.allyUnit
        : spec.targetFilter === 'enemy-unit'
          ? pick.enemyUnit
          : pick.unit;
    const isStrongCleanse = ab.mechanicTags.includes('dispel:strong');
    const ccBlocked =
      !isStrongCleanse &&
      (player.stunned || player.debuffFlags.includes('silence') || player.inStasis);
    const preview =
      pick.ground !== null
        ? evaluateAbilityPreview(
            this.deps.map,
            { x: player.x, z: player.z, yaw: player.yaw, team: player.team },
            spec,
            ab.cooldownRemaining,
            ccBlocked,
            pick.ground.x,
            pick.ground.z,
            targetCandidate
              ? {
                  id: targetCandidate.id,
                  team: targetCandidate.team,
                  isHero: targetCandidate.isHero,
                  alive: targetCandidate.alive,
                  x: targetCandidate.x,
                  z: targetCandidate.z,
                  radius: targetCandidate.radius,
                  inStasis: targetCandidate.inStasis,
                }
              : null,
          )
        : this.lastPreview;

    if (
      preview &&
      (spec.targetFilter === 'ally-hero' || spec.targetFilter === 'enemy-unit') &&
      preview.targetUnitId === null
    ) {
      if (pick.ground) this.deps.renderer.spawnOrderPing(pick.ground.x, pick.ground.z, 'invalid');
      return false;
    }

    this.deps.onSlotPulse(slot);
    const tx = preview ? preview.aim.clampedX : pick.ground?.x;
    const tz = preview ? preview.aim.clampedZ : pick.ground?.z;
    const tid = preview?.targetUnitId ?? targetCandidate?.id ?? null;
    this.deps.world.enqueueCommand({
      tick: this.deps.world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: {
        slot,
        ...(tx !== undefined ? { targetX: tx } : {}),
        ...(tz !== undefined ? { targetZ: tz } : {}),
        ...(tid !== null ? { targetId: tid } : {}),
      },
    });
    return true;
  }

  private useActiveItemAtCursor(activeIndex: number): void {
    const snap = this.lastSnapshot ?? this.deps.world.getSnapshot();
    const hit = this.refreshPick(snap).ground;
    this.deps.world.enqueueCommand({
      tick: this.deps.world.tick,
      actorId: 0,
      kind: 'useItem',
      payload: {
        activeIndex,
        ...(hit ? { targetX: hit.x, targetZ: hit.z } : {}),
      },
    });
  }

  /** Returns `true` only when the initial RMB was a ground move (enabling hold-drag). */
  private handleRightClick(pick: ScenePickResult, snap: SimWorldSnapshot): boolean {
    if (pick.enemyUnit) {
      if (snap.playerAttackTargetId !== pick.enemyUnit.id) {
        this.deps.world.enqueueCommand({
          tick: this.deps.world.tick,
          actorId: 0,
          kind: 'attackUnit',
          payload: { targetId: pick.enemyUnit.id },
        });
      }
      this.deps.renderer.spawnOrderPing(pick.enemyUnit.x, pick.enemyUnit.z, 'attack');
      return false;
    }
    if (pick.structure && pick.structure.def.team !== snap.activeTeam) {
      if (pick.structure.vulnerable) {
        if (snap.playerAttackStructureId !== pick.structure.def.id) {
          this.deps.world.enqueueCommand({
            tick: this.deps.world.tick,
            actorId: 0,
            kind: 'attackStructure',
            payload: { structureId: pick.structure.def.id },
          });
        }
        this.deps.renderer.spawnOrderPing(pick.structure.def.x, pick.structure.def.z, 'attack');
      } else {
        // Invulnerable enemy structure: give crisp invalid feedback instead of walking into range.
        this.deps.renderer.spawnOrderPing(pick.structure.def.x, pick.structure.def.z, 'invalid');
      }
      return false;
    }
    if (pick.gate) {
      this.deps.world.enqueueCommand({
        tick: this.deps.world.tick,
        actorId: 0,
        kind: 'useGate',
        payload: { gateId: pick.gate.def.id },
      });
      this.deps.renderer.spawnOrderPing(pick.gate.def.x, pick.gate.def.z, 'move');
      return false;
    }
    if (pick.ground) {
      this.issueMoveDeduped(pick.ground.x, pick.ground.z, true);
      return true;
    }
    return false;
  }

  private issueSmartAttack(pick: ScenePickResult, snap: SimWorldSnapshot): void {
    if (pick.enemyUnit) {
      this.deps.world.enqueueCommand({
        tick: this.deps.world.tick,
        actorId: 0,
        kind: 'attackUnit',
        payload: { targetId: pick.enemyUnit.id },
      });
      this.deps.renderer.spawnOrderPing(pick.enemyUnit.x, pick.enemyUnit.z, 'attack');
      return;
    }
    if (pick.structure && pick.structure.def.team !== snap.activeTeam) {
      if (pick.structure.vulnerable) {
        this.deps.world.enqueueCommand({
          tick: this.deps.world.tick,
          actorId: 0,
          kind: 'attackStructure',
          payload: { structureId: pick.structure.def.id },
        });
        this.deps.renderer.spawnOrderPing(pick.structure.def.x, pick.structure.def.z, 'attack');
      } else {
        this.deps.renderer.spawnOrderPing(pick.structure.def.x, pick.structure.def.z, 'invalid');
      }
      return;
    }
    if (pick.ground) {
      this.deps.world.enqueueCommand({
        tick: this.deps.world.tick,
        actorId: 0,
        kind: 'attackMove',
        payload: { x: pick.ground.x, z: pick.ground.z },
      });
      this.deps.renderer.spawnOrderPing(pick.ground.x, pick.ground.z, 'attackMove');
    }
  }

  private issueMoveDeduped(x: number, z: number, alwaysPing: boolean): void {
    const movedEnough =
      Number.isNaN(this.lastMoveDestX) ||
      Math.hypot(x - this.lastMoveDestX, z - this.lastMoveDestZ) >= MOVE_DEDUP_DIST;
    if (alwaysPing || movedEnough) {
      this.lastMoveDestX = x;
      this.lastMoveDestZ = z;
      this.deps.world.enqueueCommand({
        tick: this.deps.world.tick,
        actorId: 0,
        kind: 'move',
        payload: { x, z },
      });
    }
    if (alwaysPing) this.deps.renderer.spawnOrderPing(x, z, 'move');
  }
}

export type { SimUnitSnapshot };
