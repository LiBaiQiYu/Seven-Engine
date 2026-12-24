import { M2_ITEMS, SELL_REFUND_RATIO } from '../data/items-defs';
import type { SimWorldSnapshot } from '../sim/sim-types';

export interface ShopHudCallbacks {
  onBuyItem(itemId: string): void;
  onSellItem(slotIndex: number): void;
  onUseActiveItem(activeIndex: number): void;
  onRestartMatch(): void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * M2 Match Telemetry, 4-slot Shop Drawer (B), Inventory Strip (C/F active keys),
 * and Victory / Defeat overlay.
 */
export class ShopHud {
  private readonly clockBar: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly waveEl: HTMLElement;
  private readonly runeEl: HTMLElement;
  private readonly goldBtn: HTMLButtonElement;
  private readonly lvEl: HTMLElement;
  private readonly airdropEl: HTMLElement;
  private readonly shopDrawer: HTMLElement;
  private readonly shopStatusEl: HTMLElement;
  private readonly shopItemBtns = new Map<string, HTMLButtonElement>();
  private readonly invStrip: HTMLElement;
  private readonly endOverlay: HTMLElement;
  private readonly endTitleEl: HTMLElement;
  private readonly endSubEl: HTMLElement;
  private shopOpen = false;
  private lastInvSig = '';

  public constructor(
    root: HTMLElement,
    private readonly callbacks: ShopHudCallbacks,
  ) {
    // Top-center match status strip
    this.clockBar = document.createElement('div');
    this.clockBar.className = 'sw-match-bar';
    this.clockEl = document.createElement('span');
    this.clockEl.className = 'sw-match-clock';
    this.waveEl = document.createElement('span');
    this.waveEl.className = 'sw-badge';
    this.runeEl = document.createElement('span');
    this.runeEl.className = 'sw-badge';
    this.lvEl = document.createElement('span');
    this.lvEl.className = 'sw-badge';
    this.goldBtn = document.createElement('button');
    this.goldBtn.type = 'button';
    this.goldBtn.className = 'sw-btn sw-btn--active';
    this.goldBtn.addEventListener('click', () => this.toggleShop());
    this.airdropEl = document.createElement('span');
    this.airdropEl.className = 'sw-badge sw-badge--amber';
    this.airdropEl.style.display = 'none';
    this.clockBar.append(this.clockEl, this.waveEl, this.runeEl, this.lvEl, this.goldBtn, this.airdropEl);

    // Shop drawer
    this.shopDrawer = document.createElement('div');
    this.shopDrawer.className = 'sw-shop-drawer';
    this.shopDrawer.style.display = 'none';
    const shopHead = document.createElement('div');
    shopHead.className = 'sw-panel-head';
    const shopTitle = document.createElement('span');
    shopTitle.className = 'sw-title';
    shopTitle.textContent = '战术装备商店 (B) · 最多4格 / 2主动';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sw-btn';
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', () => this.toggleShop(false));
    shopHead.append(shopTitle, closeBtn);
    this.shopStatusEl = document.createElement('div');
    this.shopStatusEl.className = 'sw-shop-status';

    const list = document.createElement('div');
    list.className = 'sw-shop-list';
    for (const item of M2_ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sw-shop-item';
      btn.addEventListener('click', () => this.callbacks.onBuyItem(item.id));
      const rowTop = document.createElement('div');
      rowTop.className = 'sw-shop-item-top';
      const name = document.createElement('span');
      name.textContent = `${item.tier === 2 ? '◆ ' : ''}${item.label}`;
      const price = document.createElement('span');
      price.className = 'sw-shop-price';
      price.textContent = `${item.cost}g`;
      rowTop.append(name, price);
      const desc = document.createElement('div');
      desc.className = 'sw-shop-desc';
      desc.textContent = item.description;
      btn.append(rowTop, desc);
      list.append(btn);
      this.shopItemBtns.set(item.id, btn);
    }
    this.shopDrawer.append(shopHead, this.shopStatusEl, list);

    // 4-slot inventory strip
    this.invStrip = document.createElement('div');
    this.invStrip.className = 'sw-inv-strip';

    // End-of-match overlay
    this.endOverlay = document.createElement('div');
    this.endOverlay.className = 'sw-end-overlay';
    this.endOverlay.style.display = 'none';
    const card = document.createElement('div');
    card.className = 'sw-end-card';
    this.endTitleEl = document.createElement('div');
    this.endTitleEl.className = 'sw-end-title';
    this.endSubEl = document.createElement('div');
    this.endSubEl.className = 'sw-end-sub';
    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'sw-btn sw-btn--active';
    restartBtn.textContent = '再来一局';
    restartBtn.addEventListener('click', () => this.callbacks.onRestartMatch());
    card.append(this.endTitleEl, this.endSubEl, restartBtn);
    this.endOverlay.append(card);

    root.append(this.clockBar, this.shopDrawer, this.invStrip, this.endOverlay);
  }

  public toggleShop(force?: boolean): void {
    this.shopOpen = force !== undefined ? force : !this.shopOpen;
    this.shopDrawer.style.display = this.shopOpen ? 'flex' : 'none';
  }

  public update(snapshot: SimWorldSnapshot): void {
    this.clockEl.textContent = `${formatClock(snapshot.simTimeSec)}${snapshot.overloadActive ? ' · 过载' : ''}`;
    this.waveEl.textContent = `波次 ${snapshot.waveCount} (${Math.ceil(snapshot.nextWaveSec)}s)`;
    const tr = snapshot.tidalRune;
    if (tr.state === 'active') {
      this.runeEl.textContent = `符印已现: ${tr.label ?? '浅滩'}`;
    } else if (tr.state === 'telegraph') {
      this.runeEl.textContent = `符印预告 ${Math.ceil(tr.timerSec)}s`;
    } else {
      this.runeEl.textContent = `符印 ${Math.ceil(tr.timerSec)}s`;
    }
    this.lvEl.textContent = `Lv.${snapshot.level}`;
    this.goldBtn.textContent = `${snapshot.gold}g · 商店(B)`;

    if (snapshot.airdropRemainingSec > 0.1) {
      this.airdropEl.style.display = 'inline-flex';
      this.airdropEl.textContent = `空投买装 ${snapshot.airdropRemainingSec.toFixed(1)}s`;
    } else {
      this.airdropEl.style.display = 'none';
    }

    if (this.shopOpen) {
      this.shopStatusEl.textContent = snapshot.canShopNow
        ? `当前可购买（${snapshot.inventory.length}/4 格 · 右键物品栏出售 ${Math.round(SELL_REFUND_RATIO * 100)}%）`
        : '不可购买：需在泉水商店区、阵亡期间或战场空投窗口内';
      this.shopStatusEl.classList.toggle('sw-shop-status--open', snapshot.canShopNow);

      const activeCount = snapshot.inventory.filter((s) => s.hasActive).length;
      for (const item of M2_ITEMS) {
        const btn = this.shopItemBtns.get(item.id);
        if (!btn) continue;
        const full = snapshot.inventory.length >= 4;
        const activeFull = Boolean(item.active) && activeCount >= 2;
        btn.disabled = !snapshot.canShopNow || snapshot.gold < item.cost || full || activeFull;
      }
    }

    const invSig = snapshot.inventory
      .map((s) => `${s.slotIndex}:${s.itemId}:${s.activeKey ?? ''}:${Math.ceil(s.cooldownRemaining * 10)}`)
      .join('|');
    if (invSig !== this.lastInvSig) {
      this.lastInvSig = invSig;
      this.invStrip.innerHTML = '';
      let activeIdx = 0;
      for (let i = 0; i < 4; i++) {
        const slot = snapshot.inventory[i];
        const el = document.createElement('button');
        el.type = 'button';
        el.className = slot ? 'sw-inv-slot sw-inv-slot--filled' : 'sw-inv-slot';
        if (slot) {
          const curActive = activeIdx;
          if (slot.hasActive) activeIdx++;
          el.textContent = slot.label.slice(0, 3);
          el.title = `${slot.label}${slot.activeKey ? ` (按 ${slot.activeKey} 使用)` : ''} · 右键出售`;
          if (slot.activeKey) {
            const key = document.createElement('span');
            key.className = 'sw-inv-key';
            key.textContent = slot.activeKey;
            el.append(key);
          }
          if (slot.cooldownRemaining > 0.05) {
            const cd = document.createElement('span');
            cd.className = 'sw-inv-cd';
            cd.textContent = slot.cooldownRemaining.toFixed(0);
            el.append(cd);
          }
          el.addEventListener('click', () => {
            if (slot.hasActive) this.callbacks.onUseActiveItem(curActive);
          });
          el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.callbacks.onSellItem(slot.slotIndex);
          });
        }
        this.invStrip.append(el);
      }
    }

    if (snapshot.matchState !== 'playing') {
      this.endOverlay.style.display = 'flex';
      const playerWon =
        (snapshot.matchState === 'blue-victory' && snapshot.activeTeam === 'blue') ||
        (snapshot.matchState === 'red-victory' && snapshot.activeTeam === 'red');
      this.endTitleEl.textContent = playerWon ? 'VICTORY · 胜利' : 'DEFEAT · 失败';
      this.endSubEl.textContent = `对局时长 ${formatClock(snapshot.simTimeSec)} · 波次 ${snapshot.waveCount}`;
    } else {
      this.endOverlay.style.display = 'none';
    }
  }
}
