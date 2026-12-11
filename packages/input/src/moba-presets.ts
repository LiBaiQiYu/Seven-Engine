import type {
  InputActionBindingEntry,
  InputBinding,
  InputContextConfig,
  InputPreset,
  KeyInputBinding,
  ModifierFlags,
  MouseButtonName,
  MouseInputBinding,
} from './input-context';

/**
 * Standard Semantic MOBA Action IDs & Built-In Conflict-Free Presets:
 * - **Dota 2 Style** (`createDota2InputPreset`)
 * - **League of Legends Style** (`createLolInputPreset`)
 * Plus readable key-binding formatting for HUD badges & runtime rebinding UI (ADR-0028).
 */

export const MOBA_ACTIONS = {
  // Mouse core
  mouseSelect: 'mouse.select',
  mouseContextCommand: 'mouse.contextCommand',
  cameraDrag: 'camera.drag',

  // Targeting sub-context
  targetingConfirm: 'targeting.confirm',
  targetingCancel: 'targeting.cancel',

  // Hero Abilities (variable slots; heroes bind 1..N of these)
  abilitySlot1: 'ability.slot1',
  abilitySlot2: 'ability.slot2',
  abilitySlot3: 'ability.slot3',
  abilitySlot4: 'ability.slot4',
  abilitySlot5: 'ability.slot5',
  abilityUltimate: 'ability.ultimate',

  // Item Slots
  itemSlot1: 'item.slot1',
  itemSlot2: 'item.slot2',
  itemSlot3: 'item.slot3',
  itemSlot4: 'item.slot4',
  itemSlot5: 'item.slot5',
  itemSlot6: 'item.slot6',
  itemSpecial: 'item.special',

  // Unit Commands
  unitAttackMove: 'unit.attackMove',
  unitMove: 'unit.move',
  unitStop: 'unit.stop',
  unitHoldPosition: 'unit.holdPosition',
  unitSelectHero: 'unit.selectHero',
  unitCycleSelected: 'unit.cycleSelected',
  unitRecall: 'unit.recall',

  // Control Groups 1..9 & Assign Ctrl+1..9
  controlGroup1: 'unit.controlGroup1',
  controlGroup2: 'unit.controlGroup2',
  controlGroup3: 'unit.controlGroup3',
  controlGroup4: 'unit.controlGroup4',
  controlGroup5: 'unit.controlGroup5',
  controlGroup6: 'unit.controlGroup6',
  controlGroup7: 'unit.controlGroup7',
  controlGroup8: 'unit.controlGroup8',
  controlGroup9: 'unit.controlGroup9',
  assignControlGroup1: 'unit.assignControlGroup1',
  assignControlGroup2: 'unit.assignControlGroup2',
  assignControlGroup3: 'unit.assignControlGroup3',
  assignControlGroup4: 'unit.assignControlGroup4',
  assignControlGroup5: 'unit.assignControlGroup5',
  assignControlGroup6: 'unit.assignControlGroup6',
  assignControlGroup7: 'unit.assignControlGroup7',
  assignControlGroup8: 'unit.assignControlGroup8',
  assignControlGroup9: 'unit.assignControlGroup9',

  // Camera Controls
  cameraPanUp: 'camera.panUp',
  cameraPanDown: 'camera.panDown',
  cameraPanLeft: 'camera.panLeft',
  cameraPanRight: 'camera.panRight',
  cameraToggleLock: 'camera.toggleLock',
  cameraFocusHero: 'camera.focusHero',

  // Interface & Communication
  uiScoreboard: 'ui.scoreboard',
  uiTeamChat: 'ui.teamChat',
  uiAllChat: 'ui.allChat',
  uiPingWheel: 'ui.pingWheel',
  uiDangerPing: 'ui.dangerPing',
  uiShop: 'ui.shop',
  uiMenu: 'ui.menu',
  chatSubmit: 'chat.submit',
  systemScreenshot: 'system.screenshot',
} as const;

function key(
  code: string,
  modifiers?: ModifierFlags,
  allowExtraModifiers?: boolean,
): KeyInputBinding {
  return { device: 'keyboard', code, modifiers, allowExtraModifiers };
}

function mouseBtn(
  button: MouseButtonName,
  modifiers?: ModifierFlags,
  allowExtraModifiers?: boolean,
): MouseInputBinding {
  return { device: 'mouse', button, modifiers, allowExtraModifiers };
}

function buildSharedOverlayContexts(): InputContextConfig[] {
  return [
    {
      id: 'chat',
      priority: 500,
      blocksLowerContexts: true,
      enabledByDefault: false,
      bindings: [
        { action: MOBA_ACTIONS.chatSubmit, bindings: [key('Enter')] },
        { action: MOBA_ACTIONS.uiMenu, bindings: [key('Escape')] },
      ],
    },
    {
      id: 'menu',
      priority: 450,
      blocksLowerContexts: true,
      enabledByDefault: false,
      bindings: [{ action: MOBA_ACTIONS.uiMenu, bindings: [key('Escape')] }],
    },
    {
      id: 'shop',
      priority: 400,
      blocksLowerContexts: true,
      enabledByDefault: false,
      bindings: [
        { action: MOBA_ACTIONS.uiShop, bindings: [key('KeyP')] },
        { action: MOBA_ACTIONS.uiMenu, bindings: [key('Escape')] },
      ],
    },
    {
      id: 'ui',
      priority: 300,
      blocksLowerContexts: true,
      enabledByDefault: false,
      bindings: [{ action: MOBA_ACTIONS.uiMenu, bindings: [key('Escape')] }],
    },
    {
      id: 'targeting',
      priority: 200,
      blocksLowerContexts: false,
      enabledByDefault: false,
      bindings: [
        { action: MOBA_ACTIONS.targetingConfirm, bindings: [mouseBtn('left', undefined, true)] },
        {
          action: MOBA_ACTIONS.targetingCancel,
          bindings: [mouseBtn('right', undefined, true), key('Escape')],
        },
      ],
    },
    {
      id: 'multi-select',
      priority: 150,
      blocksLowerContexts: false,
      enabledByDefault: false,
      bindings: [{ action: MOBA_ACTIONS.unitCycleSelected, bindings: [key('Tab')] }],
    },
  ];
}

function buildSpectatorContext(): InputContextConfig {
  return {
    id: 'spectator',
    priority: 50,
    blocksLowerContexts: false,
    enabledByDefault: false,
    bindings: [
      { action: MOBA_ACTIONS.cameraPanUp, bindings: [key('ArrowUp')] },
      { action: MOBA_ACTIONS.cameraPanDown, bindings: [key('ArrowDown')] },
      { action: MOBA_ACTIONS.cameraPanLeft, bindings: [key('ArrowLeft')] },
      { action: MOBA_ACTIONS.cameraPanRight, bindings: [key('ArrowRight')] },
      { action: MOBA_ACTIONS.cameraDrag, bindings: [mouseBtn('middle', undefined, true)] },
      { action: MOBA_ACTIONS.cameraToggleLock, bindings: [key('KeyY')] },
      { action: MOBA_ACTIONS.cameraFocusHero, bindings: [key('Space')] },
      { action: MOBA_ACTIONS.uiScoreboard, bindings: [key('Tab')] },
      { action: MOBA_ACTIONS.uiMenu, bindings: [key('Escape')] },
      { action: MOBA_ACTIONS.systemScreenshot, bindings: [key('F12')] },
    ],
  };
}

function buildBaseGameplayBindings(): InputActionBindingEntry[] {
  const assignGroups: InputActionBindingEntry[] = [];
  for (let i = 1; i <= 9; i++) {
    assignGroups.push({
      action: `unit.assignControlGroup${i}`,
      bindings: [key(`Digit${i}`, { ctrl: true })],
    });
  }
  return [
    { action: MOBA_ACTIONS.mouseSelect, bindings: [mouseBtn('left', undefined, true)] },
    { action: MOBA_ACTIONS.mouseContextCommand, bindings: [mouseBtn('right', undefined, true)] },
    { action: MOBA_ACTIONS.cameraDrag, bindings: [mouseBtn('middle', undefined, true)] },

    // Hero Abilities (Q W E D F R; allow Alt/Shift extra modifiers for Self-Cast & Shift-Queue)
    { action: MOBA_ACTIONS.abilitySlot1, bindings: [key('KeyQ', undefined, true)] },
    { action: MOBA_ACTIONS.abilitySlot2, bindings: [key('KeyW', undefined, true)] },
    { action: MOBA_ACTIONS.abilitySlot3, bindings: [key('KeyE', undefined, true)] },
    { action: MOBA_ACTIONS.abilitySlot4, bindings: [key('KeyD', undefined, true)] },
    { action: MOBA_ACTIONS.abilitySlot5, bindings: [key('KeyF', undefined, true)] },
    { action: MOBA_ACTIONS.abilityUltimate, bindings: [key('KeyR', undefined, true)] },

    // Core Unit Commands
    { action: MOBA_ACTIONS.unitAttackMove, bindings: [key('KeyA', undefined, true)] },
    { action: MOBA_ACTIONS.unitMove, bindings: [key('KeyM', undefined, true)] },
    { action: MOBA_ACTIONS.unitStop, bindings: [key('KeyS')] },
    { action: MOBA_ACTIONS.unitHoldPosition, bindings: [key('KeyH')] },
    { action: MOBA_ACTIONS.unitSelectHero, bindings: [key('F1')] },

    // Camera Controls
    { action: MOBA_ACTIONS.cameraPanUp, bindings: [key('ArrowUp')] },
    { action: MOBA_ACTIONS.cameraPanDown, bindings: [key('ArrowDown')] },
    { action: MOBA_ACTIONS.cameraPanLeft, bindings: [key('ArrowLeft')] },
    { action: MOBA_ACTIONS.cameraPanRight, bindings: [key('ArrowRight')] },
    { action: MOBA_ACTIONS.cameraToggleLock, bindings: [key('KeyY')] },
    { action: MOBA_ACTIONS.cameraFocusHero, bindings: [key('Space')] },

    // Interface & Communication
    { action: MOBA_ACTIONS.uiScoreboard, bindings: [key('Tab')] },
    { action: MOBA_ACTIONS.uiTeamChat, bindings: [key('Enter')] },
    { action: MOBA_ACTIONS.uiAllChat, bindings: [key('Enter', { shift: true })] },
    { action: MOBA_ACTIONS.uiPingWheel, bindings: [key('KeyG')] },
    { action: MOBA_ACTIONS.uiShop, bindings: [key('KeyP')] },
    { action: MOBA_ACTIONS.uiMenu, bindings: [key('Escape')] },
    { action: MOBA_ACTIONS.systemScreenshot, bindings: [key('F12')] },

    ...assignGroups,
  ];
}

/**
 * Dota 2 Style Preset:
 * - `Q W E D F R`: Abilities (up to 6 variable slots)
 * - `Z X C V B N` + `T`: Item Slots 1–6 + TP/Special
 * - `1–9` / `Ctrl+1–9`: Control Groups
 * - `Tab`: Cycles units when `multi-select` context is active, otherwise Scoreboard
 * - `Alt+B` Recall & `Alt+V` Danger Ping (avoids collision with `B`/`V` item slots)
 */
export function createDota2InputPreset(): InputPreset {
  const controlGroups: InputActionBindingEntry[] = [];
  for (let i = 1; i <= 9; i++) {
    controlGroups.push({ action: `unit.controlGroup${i}`, bindings: [key(`Digit${i}`)] });
  }
  const gameplay: InputContextConfig = {
    id: 'gameplay',
    priority: 100,
    blocksLowerContexts: false,
    enabledByDefault: true,
    bindings: [
      ...buildBaseGameplayBindings(),
      ...controlGroups,
      { action: MOBA_ACTIONS.itemSlot1, bindings: [key('KeyZ', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot2, bindings: [key('KeyX', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot3, bindings: [key('KeyC', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot4, bindings: [key('KeyV', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot5, bindings: [key('KeyB', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot6, bindings: [key('KeyN', undefined, true)] },
      { action: MOBA_ACTIONS.itemSpecial, bindings: [key('KeyT', undefined, true)] },
      { action: MOBA_ACTIONS.unitRecall, bindings: [key('KeyB', { alt: true })] },
      { action: MOBA_ACTIONS.uiDangerPing, bindings: [key('KeyV', { alt: true })] },
    ],
  };

  return {
    id: 'dota2',
    name: 'Dota 2 Style',
    description: 'QWEDFR 技能 · ZXCVBN+T 物品 · 1-9 编队 · A/M/S/H 单位指令 · 中键拖屏',
    contexts: [...buildSharedOverlayContexts(), gameplay, buildSpectatorContext()],
  };
}

/**
 * League of Legends Style Preset:
 * - `Q W E R`: Core Abilities, `D F`: Summoner Skills (`ability.slot4` / `ability.slot5`)
 * - `1–6` + `T`: Item Slots 1–6 + Ward/Trinket Special
 * - `B`: Recall, `V`: Danger/Retreat Ping, `G`: Ping Wheel
 * - `7–9` / `Ctrl+1–9`: Control Groups, `Space`: Focus Hero, `Tab`: Scoreboard
 */
export function createLolInputPreset(): InputPreset {
  const gameplay: InputContextConfig = {
    id: 'gameplay',
    priority: 100,
    blocksLowerContexts: false,
    enabledByDefault: true,
    bindings: [
      ...buildBaseGameplayBindings(),
      { action: MOBA_ACTIONS.itemSlot1, bindings: [key('Digit1', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot2, bindings: [key('Digit2', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot3, bindings: [key('Digit3', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot4, bindings: [key('Digit4', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot5, bindings: [key('Digit5', undefined, true)] },
      { action: MOBA_ACTIONS.itemSlot6, bindings: [key('Digit6', undefined, true)] },
      { action: MOBA_ACTIONS.itemSpecial, bindings: [key('KeyT', undefined, true)] },
      { action: MOBA_ACTIONS.controlGroup7, bindings: [key('Digit7')] },
      { action: MOBA_ACTIONS.controlGroup8, bindings: [key('Digit8')] },
      { action: MOBA_ACTIONS.controlGroup9, bindings: [key('Digit9')] },
      { action: MOBA_ACTIONS.unitRecall, bindings: [key('KeyB')] },
      { action: MOBA_ACTIONS.uiDangerPing, bindings: [key('KeyV')] },
    ],
  };

  return {
    id: 'lol',
    name: 'League of Legends Style',
    description: 'QWER 技能 · DF 召唤师技能 · 1-6 物品 · B 回城 · G/V 信号 · Space 居中英雄',
    contexts: [...buildSharedOverlayContexts(), gameplay, buildSpectatorContext()],
  };
}

/** Format an `InputBinding` into a compact human-readable keycap badge (e.g. `Ctrl+1`, `Q`, `RMB`). */
export function formatInputBinding(binding: InputBinding | undefined): string {
  if (!binding) return '—';
  const parts: string[] = [];
  if (binding.modifiers?.ctrl) parts.push('Ctrl');
  if (binding.modifiers?.shift) parts.push('Shift');
  if (binding.modifiers?.alt) parts.push('Alt');
  if (binding.modifiers?.meta) parts.push('Meta');

  if (binding.device === 'mouse') {
    const label = binding.button === 'left' ? 'LMB' : binding.button === 'right' ? 'RMB' : 'MMB';
    parts.push(label);
    return parts.join('+');
  }

  let keyLabel = binding.code;
  if (keyLabel.startsWith('Key')) keyLabel = keyLabel.slice(3);
  else if (keyLabel.startsWith('Digit')) keyLabel = keyLabel.slice(5);
  else if (keyLabel === 'Escape') keyLabel = 'Esc';
  else if (keyLabel === 'ArrowUp') keyLabel = '↑';
  else if (keyLabel === 'ArrowDown') keyLabel = '↓';
  else if (keyLabel === 'ArrowLeft') keyLabel = '←';
  else if (keyLabel === 'ArrowRight') keyLabel = '→';
  parts.push(keyLabel);
  return parts.join('+');
}
