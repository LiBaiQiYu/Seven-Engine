import {
  type AbilityCastMode,
  type AbilityInputController,
  type CameraInputController,
  type InputActionId,
  MOBA_ACTIONS,
  type SemanticActionRouter,
  createDota2InputPreset,
  createLolInputPreset,
  formatInputBinding,
} from '@ure/input';
import type { HeroAbilityRuntime, SevenWorldHeroController } from './hero-unit';

export interface MobaHudCallbacks {
  readonly onPresetChanged: (presetId: 'dota2' | 'lol') => void;
  readonly onTriggerAbilityButton: (ability: HeroAbilityRuntime) => void;
  readonly onTriggerItemButton: (slotIndex: number) => void;
  readonly onTriggerRecall: () => void;
  readonly onArmAttackMove: () => void;
  readonly onIssueStop: () => void;
  readonly onIssueHold: () => void;
  readonly onStatusMessage: (msg: string) => void;
}

export interface MobaHudController {
  readonly syncKeycapLabels: () => void;
  readonly updateVitals: (
    hero: SevenWorldHeroController,
    attackMoveArmed: boolean,
    armedAbilityId: string | null,
  ) => void;
  readonly toggleShop: (force?: boolean) => void;
  readonly toggleScoreboard: (force?: boolean) => void;
  readonly toggleMenu: (force?: boolean) => void;
  readonly openChat: (channel: 'team' | 'all') => void;
  readonly closeChat: () => void;
  readonly isChatOpen: () => boolean;
  readonly isRebinding: () => boolean;
  readonly handleEscapeClose: () => boolean;
  readonly appendChatLog: (channel: string, text: string) => void;
}

const ITEM_NAMES = ['星芒药剂', '法力源石', '闪耀护符', '疾风短靴', '侦查守卫', '秘银斗篷'];

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

export function createMobaHud(
  signal: AbortSignal,
  router: SemanticActionRouter,
  abilityCtrl: AbilityInputController,
  cameraInput: CameraInputController,
  hero: SevenWorldHeroController,
  callbacks: MobaHudCallbacks,
): MobaHudController {
  const selPreset = getEl<HTMLSelectElement>('sel-preset');
  const selCastMode = getEl<HTMLSelectElement>('sel-cast-mode');
  const chkEdgeScroll = getEl<HTMLInputElement>('chk-edge-scroll');
  const chkCamLock = getEl<HTMLInputElement>('chk-cam-lock');

  const hpFill = getEl<HTMLElement>('bar-hp-fill');
  const hpText = getEl<HTMLElement>('bar-hp-text');
  const mpFill = getEl<HTMLElement>('bar-mp-fill');
  const mpText = getEl<HTMLElement>('bar-mp-text');
  const abilityGrid = getEl<HTMLElement>('ability-grid');
  const itemGrid = getEl<HTMLElement>('item-grid');

  const modalShop = getEl<HTMLElement>('modal-shop');
  const modalScoreboard = getEl<HTMLElement>('modal-scoreboard');
  const modalMenu = getEl<HTMLElement>('modal-menu');
  const chatPanel = getEl<HTMLElement>('chat-panel');
  const chatChannelEl = getEl<HTMLElement>('chat-channel');
  const chatInput = getEl<HTMLInputElement>('chat-input');
  const chatLog = getEl<HTMLElement>('chat-log');
  const rebindBanner = getEl<HTMLElement>('rebind-banner');

  const btnAttackMove = getEl<HTMLButtonElement>('btn-cmd-amove');
  const btnStop = getEl<HTMLButtonElement>('btn-cmd-stop');
  const btnHold = getEl<HTMLButtonElement>('btn-cmd-hold');
  const btnRecall = getEl<HTMLButtonElement>('btn-cmd-recall');
  const btnRebind = getEl<HTMLButtonElement>('btn-rebind-mode');

  for (const panel of [modalShop, modalScoreboard, modalMenu, chatPanel, rebindBanner])
    panel.classList.add('hidden');
  chatLog.replaceChildren();
  let shopOpen = false;
  let scoreboardOpen = false;
  let menuOpen = false;
  let chatOpen = false;
  let chatChannel: 'team' | 'all' = 'team';
  let rebindArmed = false;
  let rebindTargetAction: InputActionId | null = null;
  let rebindTargetLabel = '';

  const abilityButtons = new Map<
    string,
    { btn: HTMLButtonElement; kbd: HTMLElement; cd: HTMLElement }
  >();
  const itemButtons: { btn: HTMLButtonElement; kbd: HTMLElement; actionId: InputActionId }[] = [];

  // Build dynamic ability buttons from hero's variable ability list
  abilityGrid.innerHTML = '';
  for (const ab of hero.abilities) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'slot-btn ability-slot';
    btn.title = `${ab.name}（点击释放，或在“改键模式”下点击重绑按键）`;
    const kbd = document.createElement('kbd');
    const icon = document.createElement('span');
    icon.className = 'slot-icon';
    icon.textContent = ab.icon;
    const label = document.createElement('span');
    label.className = 'slot-name';
    label.textContent = ab.name;
    const cd = document.createElement('span');
    cd.className = 'slot-cd';
    btn.append(kbd, icon, label, cd);
    btn.addEventListener(
      'click',
      () => {
        if (rebindArmed) {
          rebindTargetAction = ab.slot.actionId;
          rebindTargetLabel = ab.name;
          rebindBanner.textContent = `⌨ 请按下要绑定给「${ab.name}」的新按键（按 Esc 取消）…`;
          rebindBanner.classList.remove('hidden');
          router.setContextActive('ui', true);
          return;
        }
        callbacks.onTriggerAbilityButton(ab);
      },
      { signal },
    );
    abilityGrid.appendChild(btn);
    abilityButtons.set(ab.slot.abilityId, { btn, kbd, cd });
  }

  // Build 6 item buttons reflecting active Dota 2 (Z-N) or LoL (1-6) preset
  const itemActionIds: readonly InputActionId[] = [
    MOBA_ACTIONS.itemSlot1,
    MOBA_ACTIONS.itemSlot2,
    MOBA_ACTIONS.itemSlot3,
    MOBA_ACTIONS.itemSlot4,
    MOBA_ACTIONS.itemSlot5,
    MOBA_ACTIONS.itemSlot6,
  ];
  itemGrid.innerHTML = '';
  itemActionIds.forEach((actionId, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'slot-btn item-slot';
    btn.title = ITEM_NAMES[idx] ?? `物品 ${idx + 1}`;
    const kbd = document.createElement('kbd');
    const name = document.createElement('span');
    name.className = 'slot-name';
    name.textContent = `物${idx + 1}`;
    btn.append(kbd, name);
    btn.addEventListener('click', () => callbacks.onTriggerItemButton(idx + 1), { signal });
    itemGrid.appendChild(btn);
    itemButtons.push({ btn, kbd, actionId });
  });

  const syncKeycapLabels = (): void => {
    for (const ab of hero.abilities) {
      const ui = abilityButtons.get(ab.slot.abilityId);
      if (ui) ui.kbd.textContent = formatInputBinding(router.getPrimaryBinding(ab.slot.actionId));
    }
    for (const item of itemButtons) {
      item.kbd.textContent = formatInputBinding(router.getPrimaryBinding(item.actionId));
    }
    const recallKey = formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.unitRecall));
    btnRecall.innerHTML = `<kbd>${recallKey}</kbd> 回城`;
    const amoveKey = formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.unitAttackMove));
    btnAttackMove.innerHTML = `<kbd>${amoveKey}</kbd> 攻移`;
    const stopKey = formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.unitStop));
    btnStop.innerHTML = `<kbd>${stopKey}</kbd> 停止`;
    const holdKey = formatInputBinding(router.getPrimaryBinding(MOBA_ACTIONS.unitHoldPosition));
    btnHold.innerHTML = `<kbd>${holdKey}</kbd> 保持`;
  };

  const appendChatLog = (channel: string, text: string): void => {
    const row = document.createElement('div');
    row.className = 'chat-line';
    row.textContent = `[${channel}] ${text}`;
    chatLog.appendChild(row);
    while (chatLog.children.length > 6 && chatLog.firstChild) {
      chatLog.removeChild(chatLog.firstChild);
    }
    chatLog.scrollTop = chatLog.scrollHeight;
  };

  const closeChat = (): void => {
    chatOpen = false;
    chatPanel.classList.add('hidden');
    chatInput.blur();
    router.setContextActive('chat', false);
  };

  const openChat = (channel: 'team' | 'all'): void => {
    chatChannel = channel;
    chatOpen = true;
    chatChannelEl.textContent = channel === 'all' ? '全体' : '队内';
    chatPanel.classList.remove('hidden');
    router.setContextActive('chat', true);
    chatInput.value = '';
    queueMicrotask(() => {
      if (!signal.aborted && chatOpen) chatInput.focus();
    });
  };

  const toggleShop = (force?: boolean): void => {
    shopOpen = force ?? !shopOpen;
    modalShop.classList.toggle('hidden', !shopOpen);
    router.setContextActive('shop', shopOpen);
    if (shopOpen) {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      menuOpen = false;
      modalMenu.classList.add('hidden');
      router.setContextActive('menu', false);
    }
  };

  const toggleScoreboard = (force?: boolean): void => {
    scoreboardOpen = force ?? !scoreboardOpen;
    modalScoreboard.classList.toggle('hidden', !scoreboardOpen);
  };

  const toggleMenu = (force?: boolean): void => {
    menuOpen = force ?? !menuOpen;
    modalMenu.classList.toggle('hidden', !menuOpen);
    router.setContextActive('menu', menuOpen);
  };

  const cancelRebind = (): void => {
    rebindArmed = false;
    rebindTargetAction = null;
    btnRebind.classList.remove('active-gold');
    rebindBanner.classList.add('hidden');
    router.setContextActive('ui', false);
  };

  // Runtime key capture while rebinding an ability slot
  window.addEventListener(
    'keydown',
    (e) => {
      if (!rebindTargetAction) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        cancelRebind();
        callbacks.onStatusMessage('已取消自定义改键。');
        return;
      }
      if (
        e.code.startsWith('Shift') ||
        e.code.startsWith('Control') ||
        e.code.startsWith('Alt') ||
        e.code.startsWith('Meta')
      ) {
        return;
      }
      router.rebindAction('gameplay', rebindTargetAction, [
        { device: 'keyboard', code: e.code, allowExtraModifiers: true },
      ]);
      const label = rebindTargetLabel;
      cancelRebind();
      syncKeycapLabels();
      callbacks.onStatusMessage(
        `⌨ 已将「${label}」重绑至 [${formatInputBinding({ device: 'keyboard', code: e.code })}]！`,
      );
    },
    { capture: true, signal },
  );

  // Chat input submit / cancel
  chatInput.addEventListener(
    'keydown',
    (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = chatInput.value.trim();
        if (text) {
          appendChatLog(chatChannel === 'all' ? '全体' : '队内', `蓝方${hero.heroName}: ${text}`);
        }
        closeChat();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeChat();
      }
    },
    { signal },
  );

  // Preset & cast mode controls
  selPreset.addEventListener(
    'change',
    () => {
      const id = selPreset.value === 'lol' ? 'lol' : 'dota2';
      router.applyPreset(id === 'lol' ? createLolInputPreset() : createDota2InputPreset());
      syncKeycapLabels();
      selPreset.blur();
      callbacks.onPresetChanged(id);
    },
    { signal },
  );

  selCastMode.addEventListener(
    'change',
    () => {
      const mode = selCastMode.value as AbilityCastMode;
      abilityCtrl.setDefaultCastMode(mode);
      selCastMode.blur();
      callbacks.onStatusMessage(
        `🎯 施法模式切换为：${mode === 'normal-cast' ? '普通施法 (按键→左键确认)' : mode === 'quick-cast' ? '智能施法 (按键即释)' : '指示器施法 (按住预览→松开释放)'}`,
      );
    },
    { signal },
  );

  chkEdgeScroll.addEventListener(
    'change',
    () => {
      cameraInput.edgeScrollEnabled = chkEdgeScroll.checked;
    },
    { signal },
  );

  chkCamLock.addEventListener(
    'change',
    () => {
      cameraInput.setCameraLocked(chkCamLock.checked);
    },
    { signal },
  );

  btnAttackMove.addEventListener('click', () => callbacks.onArmAttackMove(), { signal });
  btnStop.addEventListener('click', () => callbacks.onIssueStop(), { signal });
  btnHold.addEventListener('click', () => callbacks.onIssueHold(), { signal });
  btnRecall.addEventListener('click', () => callbacks.onTriggerRecall(), { signal });
  btnRebind.addEventListener(
    'click',
    () => {
      if (rebindArmed) {
        cancelRebind();
      } else {
        rebindArmed = true;
        btnRebind.classList.add('active-gold');
        rebindBanner.textContent =
          '⌨ 改键模式已开启：请点击下方任意技能图标（Q/W/E/R/D/F）重新绑定按键';
        rebindBanner.classList.remove('hidden');
      }
    },
    { signal },
  );

  getEl<HTMLButtonElement>('btn-close-shop').addEventListener('click', () => toggleShop(false), {
    signal,
  });
  getEl<HTMLButtonElement>('btn-close-menu').addEventListener('click', () => toggleMenu(false), {
    signal,
  });
  document.querySelectorAll<HTMLButtonElement>('.shop-buy-btn').forEach((btn) => {
    btn.addEventListener(
      'click',
      () => {
        const itemName = btn.dataset['item'] ?? '神秘装备';
        appendChatLog('商店', `购买了 [${itemName}]`);
        callbacks.onStatusMessage(`🛒 已从商店购入 [${itemName}]（商店上下文拦截局内操作）`);
      },
      { signal },
    );
  });

  syncKeycapLabels();

  return {
    syncKeycapLabels,
    toggleShop,
    toggleScoreboard,
    toggleMenu,
    openChat,
    closeChat,
    isChatOpen: () => chatOpen,
    isRebinding: () => rebindTargetAction !== null,
    appendChatLog,
    handleEscapeClose: () => {
      if (rebindTargetAction || rebindArmed) {
        cancelRebind();
        return true;
      }
      if (chatOpen) {
        closeChat();
        return true;
      }
      if (shopOpen) {
        toggleShop(false);
        return true;
      }
      if (scoreboardOpen) {
        toggleScoreboard(false);
        return true;
      }
      if (menuOpen) {
        toggleMenu(false);
        return true;
      }
      return false;
    },
    updateVitals: (h, attackMoveArmed, armedAbilityId) => {
      hpFill.style.width = `${Math.round((h.hp / Math.max(1, h.maxHp)) * 100)}%`;
      hpText.textContent = `${Math.round(h.hp)} / ${h.maxHp}`;
      mpFill.style.width = `${Math.round((h.mana / Math.max(1, h.maxMana)) * 100)}%`;
      mpText.textContent = `${Math.round(h.mana)} / ${h.maxMana}`;
      chkCamLock.checked = cameraInput.cameraLocked;
      btnAttackMove.classList.toggle('active-gold', attackMoveArmed);

      for (const ab of h.abilities) {
        const ui = abilityButtons.get(ab.slot.abilityId);
        if (!ui) continue;
        ui.btn.classList.toggle('armed', armedAbilityId === ab.slot.abilityId);
        ui.btn.classList.toggle('on-cd', ab.cooldownRemaining > 0.05);
        ui.cd.textContent = ab.cooldownRemaining > 0.05 ? ab.cooldownRemaining.toFixed(1) : '';
      }
    },
  };
}
