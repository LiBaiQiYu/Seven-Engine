import { M2_ITEMS, SELL_REFUND_RATIO } from '../data/items-defs';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { getItemSvg } from './hud-icons';

export interface ShopHudCallbacks {
  onBuyItem(itemId: string): void;
  onRestartMatch(): void;
}

type ShopCategory = 'all' | 't1' | 't2';

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * Right-side docked Dota 2 Shop Drawer (B) with category tabs + Victory / Defeat overlay.
 */
export class ShopHud {
  private readonly shopDrawer: HTMLElement;
  private readonly shopStatusEl: HTMLElement;
  private readonly shopItemBtns = new Map<string, { btn: HTMLButtonElement; tier: 1 | 2 }>();
  private readonly tabBtns = new Map<ShopCategory, HTMLButtonElement>();
  private readonly endOverlay: HTMLElement;
  private readonly endTitleEl: HTMLElement;
  private readonly endSubEl: HTMLElement;
  private shopOpen = false;

  public constructor(
    root: HTMLElement,
    private readonly callbacks: ShopHudCallbacks,
  ) {
    this.shopDrawer = document.createElement('aside');
    this.shopDrawer.className = 'sw-shop-drawer';
    this.shopDrawer.style.display = 'none';

    const shopHead = document.createElement('div');
    shopHead.className = 'sw-panel-head';
    const shopTitle = document.createElement('span');
    shopTitle.className = 'sw-title';
    shopTitle.textContent = '战术商店 (B)';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sw-btn';
    closeBtn.textContent = '收起 »';
    closeBtn.addEventListener('click', () => this.toggleShop(false));
    shopHead.append(shopTitle, closeBtn);

    const tabs = document.createElement('div');
    tabs.className = 'sw-shop-tabs';
    const tabDefs: readonly { key: ShopCategory; label: string }[] = [
      { key: 'all', label: '全部物品' },
      { key: 't1', label: '基础物品' },
      { key: 't2', label: '升级物品' },
    ];
    for (const td of tabDefs) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = `sw-shop-tab${td.key === 'all' ? ' sw-shop-tab--active' : ''}`;
      tb.textContent = td.label;
      tb.addEventListener('click', () => this.setCategory(td.key));
      tabs.append(tb);
      this.tabBtns.set(td.key, tb);
    }

    this.shopStatusEl = document.createElement('div');
    this.shopStatusEl.className = 'sw-shop-status';

    const list = document.createElement('div');
    list.className = 'sw-shop-list';
    for (const item of M2_ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sw-shop-item${item.tier === 2 ? ' sw-shop-item--t2' : ''}`;
      btn.addEventListener('click', () => this.callbacks.onBuyItem(item.id));
      const rowTop = document.createElement('div');
      rowTop.className = 'sw-shop-item-top';
      const left = document.createElement('span');
      left.className = 'sw-shop-item-name';
      const ic = document.createElement('span');
      ic.className = 'sw-shop-item-ic';
      ic.innerHTML = getItemSvg(item.id, 'sw-svg-shop-item');
      const txt = document.createElement('span');
      txt.textContent = item.label;
      left.append(ic, txt);
      const price = document.createElement('span');
      price.className = 'sw-shop-price';
      price.textContent = `${item.cost}`;
      rowTop.append(left, price);
      const desc = document.createElement('div');
      desc.className = 'sw-shop-desc';
      desc.textContent = item.description;
      btn.append(rowTop, desc);
      list.append(btn);
      this.shopItemBtns.set(item.id, { btn, tier: item.tier });
    }
    this.shopDrawer.append(shopHead, tabs, this.shopStatusEl, list);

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

  private setCategory(cat: ShopCategory): void {
    for (const [k, btn] of this.tabBtns) {
      btn.classList.toggle('sw-shop-tab--active', k === cat);
    }
    for (const { btn, tier } of this.shopItemBtns.values()) {
      btn.style.display =
        cat === 'all' || (cat === 't1' ? tier === 1 : tier === 2) ? 'block' : 'none';
    }
  }

  public toggleShop(force?: boolean): void {
    this.shopOpen = force !== undefined ? force : !this.shopOpen;
    this.shopDrawer.style.display = this.shopOpen ? 'flex' : 'none';
  }

  public update(snapshot: SimWorldSnapshot): void {
    if (this.shopOpen) {
      this.shopStatusEl.textContent = snapshot.canShopNow
        ? `可购买 · ${snapshot.inventory.length}/4 格 · 右键出售返 ${Math.round(SELL_REFUND_RATIO * 100)}%`
        : '需在泉水商店区、阵亡期间或空投窗口内购买';
      this.shopStatusEl.classList.toggle('sw-shop-status--open', snapshot.canShopNow);

      const activeCount = snapshot.inventory.filter((s) => s.hasActive).length;
      for (const item of M2_ITEMS) {
        const entry = this.shopItemBtns.get(item.id);
        if (!entry) continue;
        const full = snapshot.inventory.length >= 4;
        const activeFull = Boolean(item.active) && activeCount >= 2;
        entry.btn.disabled =
          !snapshot.canShopNow || snapshot.gold < item.cost || full || activeFull;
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
