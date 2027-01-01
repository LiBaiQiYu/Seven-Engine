import {
  KEYBIND_ACTIONS,
  KEYBIND_GROUPS,
  type KeybindActionId,
  type KeybindManager,
  formatKeyCode,
} from '../app/keybindings';
import type { CastMode } from '../app/input-controller';

export interface KeybindModalCallbacks {
  readonly onApplyCastMode: (mode: CastMode) => void;
}

/**
 * Dota 2 / LoL keybinding settings modal with one-click preset switching,
 * optional recommended cast-mode sync, and interactive conflict-resolving rebinding.
 */
export class KeybindSettingsModal {
  private readonly modalEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private readonly presetBtns = new Map<'dota2' | 'lol', HTMLButtonElement>();
  private readonly customBadge: HTMLSpanElement;
  private readonly syncCastCheck: HTMLInputElement;
  private readonly actionBtns = new Map<KeybindActionId, HTMLButtonElement>();

  private listeningAction: KeybindActionId | null = null;
  private readonly unsubscribe: () => void;

  public constructor(
    root: HTMLElement,
    private readonly keybinds: KeybindManager,
    private readonly callbacks: KeybindModalCallbacks,
  ) {
    this.modalEl = document.createElement('div');
    this.modalEl.className = 'sw-draft-modal sw-kb-modal';
    this.modalEl.style.display = 'none';

    const card = document.createElement('div');
    card.className = 'sw-draft-card-wrap sw-kb-card';

    const head = document.createElement('div');
    head.className = 'sw-draft-head';
    const title = document.createElement('div');
    title.className = 'sw-draft-title';
    title.textContent = '快捷键设置（Dota 2 / LoL / 自定义）';

    const headActions = document.createElement('div');
    headActions.className = 'sw-kb-head-actions';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'sw-btn';
    resetBtn.textContent = '恢复默认';
    resetBtn.addEventListener('click', () => {
      this.stopListening();
      this.keybinds.resetCurrentPreset();
      this.setStatus(
        `已恢复 ${this.keybinds.getBasePreset() === 'lol' ? 'LoL' : 'Dota 2'} 默认键位。`,
      );
    });
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sw-btn';
    closeBtn.textContent = '关闭 (Esc)';
    closeBtn.addEventListener('click', () => this.close());
    headActions.append(resetBtn, closeBtn);
    head.append(title, headActions);

    const presetRow = document.createElement('div');
    presetRow.className = 'sw-kb-presets';
    for (const p of [
      { id: 'dota2' as const, label: 'Dota 2 默认' },
      { id: 'lol' as const, label: 'LoL 默认' },
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sw-btn';
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        this.stopListening();
        const recCast = this.keybinds.applyPreset(p.id);
        if (this.syncCastCheck.checked) {
          this.callbacks.onApplyCastMode(recCast);
        }
        this.setStatus(
          `已切换为 ${p.label} 键位${this.syncCastCheck.checked ? '（已同步推荐施法模式）' : ''}。`,
        );
      });
      presetRow.append(btn);
      this.presetBtns.set(p.id, btn);
    }
    this.customBadge = document.createElement('span');
    this.customBadge.className = 'sw-badge sw-badge--amber';
    this.customBadge.textContent = '自定义';
    this.customBadge.style.display = 'none';

    const syncLabel = document.createElement('label');
    syncLabel.className = 'sw-kb-sync';
    this.syncCastCheck = document.createElement('input');
    this.syncCastCheck.type = 'checkbox';
    this.syncCastCheck.checked = true;
    const syncText = document.createElement('span');
    syncText.textContent = '切换预设时同步推荐施法模式';
    syncLabel.append(this.syncCastCheck, syncText);
    presetRow.append(this.customBadge, syncLabel);

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'sw-kb-status';
    this.statusEl.textContent = '点击任意键位按钮后按下新按键；Esc 取消，Delete/Backspace 清空。';

    const grid = document.createElement('div');
    grid.className = 'sw-kb-groups';
    for (const grp of KEYBIND_GROUPS) {
      const section = document.createElement('div');
      section.className = 'sw-kb-group';
      const gTitle = document.createElement('div');
      gTitle.className = 'sw-section-title';
      gTitle.textContent = grp.label;
      section.append(gTitle);

      for (const act of KEYBIND_ACTIONS) {
        if (act.group !== grp.id) continue;
        const row = document.createElement('div');
        row.className = 'sw-kb-row';
        const lbl = document.createElement('span');
        lbl.className = 'sw-kb-label';
        lbl.textContent = act.label;
        const cap = document.createElement('button');
        cap.type = 'button';
        cap.className = 'sw-kb-cap';
        cap.addEventListener('click', () => this.beginListening(act.id));
        row.append(lbl, cap);
        section.append(row);
        this.actionBtns.set(act.id, cap);
      }
      grid.append(section);
    }

    card.append(head, presetRow, this.statusEl, grid);
    this.modalEl.append(card);
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.close();
    });
    root.append(this.modalEl);

    this.unsubscribe = this.keybinds.subscribe(() => this.syncUi());
    this.syncUi();

    window.addEventListener('keydown', this.handleCaptureKeyDown, true);
  }

  public isOpen(): boolean {
    return this.modalEl.style.display !== 'none';
  }

  public open(): void {
    this.modalEl.style.display = 'flex';
    this.syncUi();
  }

  public close(): void {
    this.stopListening();
    this.modalEl.style.display = 'none';
  }

  public toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  public dispose(): void {
    this.unsubscribe();
    window.removeEventListener('keydown', this.handleCaptureKeyDown, true);
  }

  private beginListening(action: KeybindActionId): void {
    this.listeningAction = action;
    this.syncUi();
    this.setStatus('请按下新的按键（Esc 取消，Delete / Backspace 清空）...');
  }

  private stopListening(): void {
    if (this.listeningAction !== null) {
      this.listeningAction = null;
      this.syncUi();
    }
  }

  private setStatus(msg: string): void {
    this.statusEl.textContent = msg;
  }

  private readonly handleCaptureKeyDown = (e: KeyboardEvent): void => {
    if (!this.isOpen()) return;
    if (this.listeningAction === null) {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    const action = this.listeningAction;
    if (e.code === 'Escape') {
      this.stopListening();
      this.setStatus('已取消修改。');
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      this.listeningAction = null;
      this.keybinds.setBinding(action, null);
      this.setStatus('已清空该功能键位。');
      return;
    }
    const { clearedAction } = this.keybinds.setBinding(action, e.code);
    this.listeningAction = null;
    if (clearedAction) {
      const clearedMeta = KEYBIND_ACTIONS.find((a) => a.id === clearedAction);
      this.setStatus(
        `已绑定为 ${formatKeyCode(e.code)}（原冲突项「${clearedMeta?.label ?? clearedAction}」已自动清空）。`,
      );
    } else {
      this.setStatus(`已绑定为 ${formatKeyCode(e.code)}。`);
    }
    this.syncUi();
  };

  private syncUi(): void {
    const preset = this.keybinds.getPreset();
    for (const [id, btn] of this.presetBtns) {
      btn.className = preset === id ? 'sw-btn sw-btn--active' : 'sw-btn';
    }
    this.customBadge.style.display = preset === 'custom' ? 'inline-block' : 'none';
    for (const [id, btn] of this.actionBtns) {
      if (this.listeningAction === id) {
        btn.className = 'sw-kb-cap sw-kb-cap--listening';
        btn.textContent = '请按键...';
      } else {
        const code = this.keybinds.getCode(id);
        btn.className = code ? 'sw-kb-cap' : 'sw-kb-cap sw-kb-cap--empty';
        btn.textContent = formatKeyCode(code);
      }
    }
  }
}
