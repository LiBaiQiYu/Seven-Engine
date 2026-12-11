import { describe, expect, it } from 'vitest';
import {
  AbilityInputController,
  type AbilitySlotConfig,
  type EventTargetLike,
  InputManager,
  MOBA_ACTIONS,
  MouseInteraction,
  SemanticActionRouter,
  type SurfaceTargetLike,
  TargetSelectionSystem,
  type TargetableEntity,
  UnitCommandDispatcher,
  bindDomInput,
  createDota2InputPreset,
  createLolInputPreset,
  evaluateUnitOrder,
  formatInputBinding,
  resolveRightClickContext,
} from '@ure/input';

describe('@ure/input MOBA semantic presets, modifiers, contexts, and runtime rebinding', () => {
  it('provides conflict-free Dota 2 and League of Legends presets with runtime rebinding', () => {
    const router = new SemanticActionRouter();

    router.applyPreset(createDota2InputPreset());
    expect(router.findConflicts()).toEqual([]);
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.itemSlot1))).toBe('Z');
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.controlGroup1))).toBe('1');
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.assignControlGroup1))).toBe(
      'Ctrl+1',
    );

    router.applyPreset(createLolInputPreset());
    expect(router.findConflicts()).toEqual([]);
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.itemSlot1))).toBe('1');
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.unitRecall))).toBe('B');
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.uiDangerPing))).toBe('V');

    // Runtime rebind Ultimate from R to T
    expect(
      router.rebindAction('gameplay', MOBA_ACTIONS.abilityUltimate, [
        { device: 'keyboard', code: 'KeyT', allowExtraModifiers: true },
      ]),
    ).toBe(true);
    expect(formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.abilityUltimate))).toBe('T');
  });

  it('resolves modifier specificity (Ctrl+1 vs 1, Shift+Enter vs Enter) and isolates blocking contexts', () => {
    const input = new InputManager();
    const router = new SemanticActionRouter().applyPreset(createDota2InputPreset());

    // Ctrl + 1 must fire assignControlGroup1 and NOT recall controlGroup1
    input.feedKeyDown('ControlLeft');
    input.feedKeyDown('Digit1');
    router.update(input);
    expect(router.wasActionPressed(MOBA_ACTIONS.assignControlGroup1)).toBe(true);
    expect(router.wasActionPressed(MOBA_ACTIONS.controlGroup1)).toBe(false);
    input.endFrame();

    // Release Ctrl, press Digit1 -> fires controlGroup1
    input.feedKeyUp('ControlLeft');
    input.feedKeyUp('Digit1');
    router.update(input);
    input.endFrame();

    input.feedKeyDown('Digit1');
    router.update(input);
    expect(router.wasActionPressed(MOBA_ACTIONS.controlGroup1)).toBe(true);
    expect(router.wasActionPressed(MOBA_ACTIONS.assignControlGroup1)).toBe(false);
    input.endFrame();

    // Shift + Enter -> All Chat, not Team Chat
    input.feedKeyDown('ShiftLeft');
    input.feedKeyDown('Enter');
    router.update(input);
    expect(router.wasActionPressed(MOBA_ACTIONS.uiAllChat)).toBe(true);
    expect(router.wasActionPressed(MOBA_ACTIONS.uiTeamChat)).toBe(false);
    input.endFrame();

    // Activate blocking `chat` context -> pressing Q must NOT leak into gameplay abilitySlot1
    input.feedKeyUp('ShiftLeft');
    input.feedKeyUp('Enter');
    router.setContextActive('chat', true);
    input.feedKeyDown('KeyQ');
    router.update(input);
    expect(router.wasActionPressed(MOBA_ACTIONS.abilitySlot1)).toBe(false);
    input.endFrame();

    // Multi-select context priority: Tab cycles units when multi-select active, else Scoreboard
    router.setContextActive('chat', false);
    router.setContextActive('multi-select', true);
    input.feedKeyDown('Tab');
    router.update(input);
    expect(router.wasActionPressed(MOBA_ACTIONS.unitCycleSelected)).toBe(true);
    expect(router.wasActionPressed(MOBA_ACTIONS.uiScoreboard)).toBe(false);
    input.endFrame();
  });
});

describe('@ure/input MouseInteraction, right-click context, Attack-Move, Hold, Stop & Control Groups', () => {
  it('distinguishes mouse click vs drag, UI blocking, edge scrolling, and minimap LMB/RMB', () => {
    const input = new InputManager();
    const mouse = new MouseInteraction({ dragThresholdPx: 6 });

    // Clean click (< 6px travel)
    input.feedPointerDown(1, 'mouse', 200, 200, 2); // RMB down
    mouse.update(input);
    expect(mouse.wasButtonPressed('right')).toBe(true);
    expect(mouse.getButton('right').dragging).toBe(false);
    input.endFrame();

    input.feedPointerMove(1, 'mouse', 202, 201, 2);
    input.feedPointerUp(1, 202, 201, 0);
    mouse.update(input);
    expect(mouse.wasButtonClicked('right')).toBe(true);
    input.endFrame();

    // Drag (> 6px travel) does NOT fire clicked on release
    input.feedPointerDown(1, 'mouse', 100, 100, 4); // MMB down
    mouse.update(input);
    input.endFrame();

    input.feedPointerMove(1, 'mouse', 130, 115, 4);
    mouse.update(input);
    expect(mouse.getButton('middle').dragging).toBe(true);
    expect(mouse.getButton('middle').dragDeltaX).toBe(30);
    expect(mouse.getButton('middle').dragDeltaY).toBe(15);
    input.endFrame();

    input.feedPointerUp(1, 130, 115, 0);
    mouse.update(input);
    expect(mouse.wasButtonClicked('middle')).toBe(false);
    input.endFrame();

    // Edge scrolling top-right corner
    input.feedPointerMove(1, 'mouse', 1275, 4, 0);
    mouse.update(input);
    expect(mouse.evaluateEdgeScroll(1280, 720, 18)).toEqual({ x: 1, y: 1, active: true });

    // UI blocking suppresses edge scrolling & clicks
    mouse.setUiBlocked(true);
    expect(mouse.evaluateEdgeScroll(1280, 720, 18)).toEqual({ x: 0, y: 0, active: false });
    mouse.setUiBlocked(false);

    // Minimap LMB vs RMB
    const rect = { left: 1000, top: 500, width: 200, height: 200 };
    input.feedPointerDown(1, 'mouse', 1100, 550, 1);
    mouse.update(input);
    expect(mouse.resolveMinimapInteraction(rect)).toEqual({
      kind: 'camera-nav',
      u: 0.5,
      v: 0.25,
      dragging: false,
    });
    input.endFrame();

    input.feedPointerUp(1, 1100, 550, 0);
    mouse.update(input);
    input.endFrame();

    input.feedPointerDown(1, 'mouse', 1150, 600, 2);
    mouse.update(input);
    expect(mouse.resolveMinimapInteraction(rect)).toEqual({
      kind: 'world-command',
      u: 0.75,
      v: 0.5,
      dragging: false,
    });
  });

  it('resolves right-click context and executes Attack-Move, Hold Position, Stop, and Shift Queue', () => {
    const enemy: TargetableEntity = {
      id: 'enemy-1',
      x: 10,
      y: 0,
      z: 0,
      radius: 0.8,
      team: 'red',
      kind: 'unit',
      alive: true,
      hp: 300,
      maxHp: 500,
    };
    const ally: TargetableEntity = {
      id: 'ally-1',
      x: 4,
      y: 0,
      z: 0,
      radius: 0.8,
      team: 'blue',
      kind: 'hero',
      alive: true,
      hp: 800,
      maxHp: 800,
    };
    const rune: TargetableEntity = {
      id: 'rune-1',
      x: 2,
      y: 0,
      z: 2,
      radius: 0.6,
      team: 'neutral',
      kind: 'interactable',
      alive: true,
      hp: 1,
      maxHp: 1,
    };

    expect(resolveRightClickContext(enemy, 'blue', false)).toEqual({
      kind: 'attack',
      targetId: 'enemy-1',
    });
    expect(resolveRightClickContext(ally, 'blue', false)).toEqual({
      kind: 'follow',
      targetId: 'ally-1',
    });
    expect(resolveRightClickContext(rune, 'blue', false)).toEqual({
      kind: 'interact',
      targetId: 'rune-1',
    });
    expect(resolveRightClickContext(null, 'blue', false)).toEqual({ kind: 'move', targetId: null });
    expect(resolveRightClickContext(enemy, 'blue', true)).toEqual({ kind: 'none', targetId: null });

    // Attack-Move: acquires hostile in acquisitionRange, attacks, then resumes original destination once enemy dies
    const dispatcher = new UnitCommandDispatcher();
    dispatcher.dispatch(['hero'], { type: 'attack-move', target: { x: 40, y: 0, z: 0 } });
    const state = dispatcher.getOrCreateState('hero');

    const step1 = evaluateUnitOrder(state, {
      unitPos: { x: 2, y: 0, z: 0 },
      controlledTeam: 'blue',
      attackRange: 6,
      acquisitionRange: 10,
      candidates: [enemy],
    });
    expect(step1).toEqual({ kind: 'chase-and-attack', targetId: 'enemy-1', inRange: false });

    // Enemy dies -> automatically resumes moving toward original (40, 0, 0)
    const deadEnemy: TargetableEntity = { ...enemy, alive: false, hp: 0 };
    const step2 = evaluateUnitOrder(state, {
      unitPos: { x: 4, y: 0, z: 0 },
      controlledTeam: 'blue',
      attackRange: 6,
      acquisitionRange: 10,
      candidates: [deadEnemy],
    });
    expect(step2).toEqual({ kind: 'move-to', target: { x: 40, y: 0, z: 0 } });

    // Hold Position: attacks enemy in attackRange without moving, idles when out of attackRange
    dispatcher.dispatch(['hero'], { type: 'hold-position' });
    expect(
      evaluateUnitOrder(state, {
        unitPos: { x: 5, y: 0, z: 0 },
        controlledTeam: 'blue',
        attackRange: 6,
        acquisitionRange: 12,
        candidates: [enemy],
      }),
    ).toEqual({ kind: 'attack-in-place', targetId: 'enemy-1' });
    expect(
      evaluateUnitOrder(state, {
        unitPos: { x: 0, y: 0, z: 0 },
        controlledTeam: 'blue',
        attackRange: 6,
        acquisitionRange: 12,
        candidates: [enemy],
      }),
    ).toEqual({ kind: 'idle' });

    // Shift queue & Stop
    dispatcher.dispatch(['hero'], { type: 'move', target: { x: 10, y: 0, z: 0 } }, false);
    dispatcher.dispatch(['hero'], { type: 'move', target: { x: 20, y: 0, z: 0 } }, true);
    expect(dispatcher.getQueuedCommands('hero')).toHaveLength(1);
    dispatcher.dispatch(['hero'], { type: 'stop' });
    expect(dispatcher.getActiveCommand('hero')).toBeNull();
    expect(dispatcher.getQueuedCommands('hero')).toHaveLength(0);

    // Control Groups & Tab unit cycling
    const sel = new TargetSelectionSystem();
    sel.setMainHero('hero');
    sel.selectUnits(['hero', 'summon-1', 'summon-2']);
    expect(sel.assignControlGroup(1)).toBe(true);
    expect(sel.cycleSelectedUnit()).toBe('summon-1');
    expect(sel.cycleSelectedUnit()).toBe('summon-2');
    sel.selectMainHero();
    expect(sel.getSelectedUnitIds()).toEqual(['hero']);
    expect(sel.recallControlGroup(1, new Set(['hero', 'summon-2']))).toEqual(['hero', 'summon-2']);
  });
});

describe('@ure/input AbilityInputController casting modes and variable ability counts', () => {
  const slots: AbilitySlotConfig[] = [
    {
      slotId: 'q',
      actionId: MOBA_ACTIONS.abilitySlot1,
      abilityId: 'arcane-bolt',
      targetType: 'point-target',
      range: 18,
    },
    {
      slotId: 'w',
      actionId: MOBA_ACTIONS.abilitySlot2,
      abilityId: 'void-nova',
      targetType: 'no-target',
    },
    {
      slotId: 'e',
      actionId: MOBA_ACTIONS.abilitySlot3,
      abilityId: 'aegis',
      targetType: 'unit-target',
      allowSelfCast: true,
      range: 12,
    },
  ];

  it('supports normal-cast, quick-cast, quick-cast-indicator, Alt self-cast, and cancel', () => {
    const input = new InputManager();
    const mouse = new MouseInteraction();
    const router = new SemanticActionRouter().applyPreset(createLolInputPreset());
    const ctrl = new AbilityInputController({ defaultCastMode: 'normal-cast', slots });

    const baseCtx = {
      cursorWorld: { x: 12, y: 0, z: -4 },
      hoveredUnitId: 'ally-2',
      controlledUnitId: 'hero',
      controlledUnitPos: { x: 0, y: 0, z: 0 },
    };

    // 1. No-target ability W casts immediately regardless of cast mode
    input.feedKeyDown('KeyW');
    mouse.update(input);
    router.update(input, mouse);
    const wReq = ctrl.update(router, baseCtx);
    expect(wReq).toHaveLength(1);
    expect(wReq[0]?.abilityId).toBe('void-nova');
    input.endFrame();
    input.feedKeyUp('KeyW');
    router.update(input, mouse);
    input.endFrame();

    // 2. Normal Cast Q: press arms indicator -> activate targeting context -> LMB confirms
    input.feedKeyDown('KeyQ');
    mouse.update(input);
    router.update(input, mouse);
    expect(ctrl.update(router, baseCtx)).toEqual([]);
    expect(ctrl.getTargetingState()?.abilityId).toBe('arcane-bolt');
    router.setContextActive('targeting', true);
    input.endFrame();
    input.feedKeyUp('KeyQ');
    input.feedPointerDown(1, 'mouse', 400, 300, 1);
    mouse.update(input);
    router.update(input, mouse);
    const qReq = ctrl.update(router, baseCtx);
    expect(qReq).toHaveLength(1);
    expect(qReq[0]?.castMode).toBe('normal-cast');
    expect(qReq[0]?.targetPosition).toEqual({ x: 12, y: 0, z: -4 });
    expect(ctrl.isTargeting()).toBe(false);
    router.setContextActive('targeting', false);
    input.endFrame();
    input.feedPointerUp(1, 400, 300, 0);
    mouse.update(input);
    router.update(input, mouse);
    input.endFrame();

    // 3. Alt + E Self-Cast overrides unit-target immediately onto controlled hero
    input.feedKeyDown('AltLeft');
    input.feedKeyDown('KeyE');
    mouse.update(input);
    router.update(input, mouse);
    const selfReq = ctrl.update(router, baseCtx);
    expect(selfReq).toHaveLength(1);
    expect(selfReq[0]?.selfCast).toBe(true);
    expect(selfReq[0]?.targetUnitId).toBe('hero');
    input.endFrame();
    input.feedKeyUp('AltLeft');
    input.feedKeyUp('KeyE');
    router.update(input, mouse);
    input.endFrame();

    // 4. Quick Cast fires immediately on key press
    ctrl.setDefaultCastMode('quick-cast');
    input.feedKeyDown('KeyQ');
    mouse.update(input);
    router.update(input, mouse);
    const quickReq = ctrl.update(router, baseCtx);
    expect(quickReq).toHaveLength(1);
    expect(quickReq[0]?.castMode).toBe('quick-cast');
    input.endFrame();
    input.feedKeyUp('KeyQ');
    router.update(input, mouse);
    input.endFrame();

    // 5. Quick Cast with Indicator: shows indicator while held, casts on key release (unless Esc cancels)
    ctrl.setDefaultCastMode('quick-cast-indicator');
    input.feedKeyDown('KeyQ');
    mouse.update(input);
    router.update(input, mouse);
    expect(ctrl.update(router, baseCtx)).toEqual([]);
    expect(ctrl.getTargetingState()?.mode).toBe('quick-cast-indicator');
    input.endFrame();

    input.feedKeyUp('KeyQ');
    mouse.update(input);
    router.update(input, mouse);
    const indReq = ctrl.update(router, baseCtx);
    expect(indReq).toHaveLength(1);
    expect(indReq[0]?.castMode).toBe('quick-cast-indicator');
    expect(ctrl.isTargeting()).toBe(false);
  });

  it('ignores text inputs in bindDomInput while letting checkboxes/selects pass game hotkeys', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const target: SurfaceTargetLike & EventTargetLike & { dispatch(t: string, ev: unknown): void } =
      {
        addEventListener: (t, fn) => {
          const set = listeners.get(t) ?? new Set();
          set.add(fn);
          listeners.set(t, set);
        },
        removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        dispatch: (t, ev) => {
          for (const fn of listeners.get(t) ?? []) fn(ev);
        },
      };

    const input = new InputManager();
    const unbind = bindDomInput(target, target, input, {
      ignoreEditableTargets: true,
      preventContextMenu: true,
    });

    // Text input & textarea should be ignored
    target.dispatch('keydown', { code: 'KeyQ', target: { tagName: 'INPUT', type: 'text' } });
    expect(input.isKeyDown('KeyQ')).toBe(false);
    target.dispatch('keydown', { code: 'KeyW', target: { tagName: 'TEXTAREA' } });
    expect(input.isKeyDown('KeyW')).toBe(false);

    // Checkbox & select dropdown focus should NOT swallow Escape or hotkeys
    target.dispatch('keydown', { code: 'Escape', target: { tagName: 'SELECT' } });
    expect(input.isKeyDown('Escape')).toBe(true);
    target.dispatch('keydown', { code: 'KeyP', target: { tagName: 'INPUT', type: 'checkbox' } });
    expect(input.isKeyDown('KeyP')).toBe(true);

    unbind();
  });
});
