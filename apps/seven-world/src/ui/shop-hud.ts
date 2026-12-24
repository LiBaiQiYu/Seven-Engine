import { M2_ITEMS, SELL_REFUND_RATIO } from '../data/items-defs';
import type { SimWorldSnapshot } from '../sim/sim-types';

export interface ShopHudCallbacks {
  onBuyItem(itemId: string): void;
  onRestartMatch(): void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * Shop Drawer (B) and Victory / Defeat overlay.
 * Clock, wave/rune telemetry, gold button, and 4-slot inventory are now rendered in DotaHud.
 */
export class ShopHud {
  private readonly shopDrawer: HTMLElement;
  private readonly shopStatusEl: HTMLElement;
  private readonly shopItemBtns = new Map<string, HTMLButtonElement>();
  private readonly endOverlay: HTMLElement;
  private readonly endTitleEl: HTMLElement;
  private readonly endSubEl: HTMLElement;
  private shopOpen = false;

  public constructor(
    root: HTMLElement,
    private readonly callbacks: ShopHudCallbacks,
  ) {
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

    root.append(this.shopDrawer, this.endOverlay);
  }

  public toggleShop(force?: boolean): void {
    this.shopOpen = force !== undefined ? force : !this.shopOpen;
    this.shopDrawer.style.display = this.shopOpen ? 'flex' : 'none';
  }

  public update(snapshot: SimWorldSnapshot): void {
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
