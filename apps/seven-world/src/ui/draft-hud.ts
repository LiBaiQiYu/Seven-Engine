import { AUGMENTS_BY_ID, AUGMENT_TIER_LABELS } from '../data/augments-defs';
import { HEROES_BY_ID, HERO_ROSTER } from '../data/heroes-defs';
import type { SimWorldSnapshot } from '../sim/sim-types';

export interface DraftHudCallbacks {
  readonly onPickHero: (heroId: string) => void;
  readonly onRerollHero: () => void;
  readonly onPickAugment: (augmentId: string) => void;
  readonly onRerollAugment: () => void;
  readonly onSetTeamSize: (teamSize: 3 | 5) => void;
}

/**
 * Pure UI layer for M3:
 * - Compact top-left mode/hero controls (3v3 / 5v5 toggle + Hero Draft-3 button)
 * - Hero Draft-3 modal (3 random heroes + reroll + dev all-6 quick-pick)
 * - Augment Draft-3 modal (auto-shown when pending offer exists + tag-match indicator)
 * - Selected player & enemy augment badges
 */
export class DraftHud {
  private readonly callbacks: DraftHudCallbacks;
  private readonly toolbar: HTMLDivElement;
  private readonly btn3v3: HTMLButtonElement;
  private readonly btn5v5: HTMLButtonElement;
  private readonly btnHeroDraft: HTMLButtonElement;
  private readonly augStrip: HTMLDivElement;
  private readonly heroModal: HTMLDivElement;
  private readonly heroModalBody: HTMLDivElement;
  private readonly augModal: HTMLDivElement;
  private readonly augModalBody: HTMLDivElement;

  private heroModalOpen = false;
  private lastHeroKey = '';
  private lastAugKey = '';
  private lastOwnedAugKey = '';
  private lastTeamSize = 3;
  private lastSelectedHeroId = '';

  public constructor(root: HTMLElement, callbacks: DraftHudCallbacks) {
    this.callbacks = callbacks;

    this.toolbar = document.createElement('div');
    this.toolbar.className = 'sw-draft-toolbar';

    this.btn3v3 = document.createElement('button');
    this.btn3v3.type = 'button';
    this.btn3v3.className = 'sw-btn sw-btn--active';
    this.btn3v3.textContent = '3v3';
    this.btn3v3.addEventListener('click', () => this.callbacks.onSetTeamSize(3));

    this.btn5v5 = document.createElement('button');
    this.btn5v5.type = 'button';
    this.btn5v5.className = 'sw-btn';
    this.btn5v5.textContent = '5v5';
    this.btn5v5.addEventListener('click', () => this.callbacks.onSetTeamSize(5));

    this.btnHeroDraft = document.createElement('button');
    this.btnHeroDraft.type = 'button';
    this.btnHeroDraft.className = 'sw-btn';
    this.btnHeroDraft.textContent = '选英雄 (Draft-3)';
    this.btnHeroDraft.addEventListener('click', () => {
      this.heroModalOpen = !this.heroModalOpen;
      this.heroModal.style.display = this.heroModalOpen ? 'flex' : 'none';
    });

    this.toolbar.append(this.btn3v3, this.btn5v5, this.btnHeroDraft);
    root.appendChild(this.toolbar);

    this.augStrip = document.createElement('div');
    this.augStrip.className = 'sw-aug-strip';
    root.appendChild(this.augStrip);

    // Hero Draft-3 modal
    this.heroModal = document.createElement('div');
    this.heroModal.className = 'sw-draft-modal';
    this.heroModal.style.display = 'none';
    this.heroModalBody = document.createElement('div');
    this.heroModalBody.className = 'sw-draft-card-wrap';
    this.heroModal.appendChild(this.heroModalBody);
    root.appendChild(this.heroModal);

    // Augment Draft-3 modal
    this.augModal = document.createElement('div');
    this.augModal.className = 'sw-draft-modal';
    this.augModal.style.display = 'none';
    this.augModalBody = document.createElement('div');
    this.augModalBody.className = 'sw-draft-card-wrap';
    this.augModal.appendChild(this.augModalBody);
    root.appendChild(this.augModal);
  }

  public isModalOpen(): boolean {
    return this.heroModalOpen || this.augModal.style.display !== 'none';
  }

  public update(snapshot: SimWorldSnapshot): void {
    if (snapshot.teamSize !== this.lastTeamSize) {
      this.lastTeamSize = snapshot.teamSize;
      this.btn3v3.className = snapshot.teamSize === 3 ? 'sw-btn sw-btn--active' : 'sw-btn';
      this.btn5v5.className = snapshot.teamSize === 5 ? 'sw-btn sw-btn--active' : 'sw-btn';
    }

    const selHeroId = snapshot.heroDraft.selectedHeroId;
    if (selHeroId !== this.lastSelectedHeroId) {
      this.lastSelectedHeroId = selHeroId;
      const hd = HEROES_BY_ID.get(selHeroId);
      this.btnHeroDraft.textContent = hd ? `${hd.label} · 换英雄` : '选英雄 (Draft-3)';
    }

    // Update Hero Draft-3 modal contents when options or rerolls change.
    const heroKey = `${snapshot.heroDraft.options.join(',')}|${snapshot.heroDraft.rerollsRemaining}|${selHeroId}`;
    if (heroKey !== this.lastHeroKey) {
      this.lastHeroKey = heroKey;
      this.renderHeroModal(snapshot);
    }

    // Update Augment Draft-3 modal visibility and contents.
    const offer = snapshot.augmentDraft;
    if (!offer) {
      this.augModal.style.display = 'none';
      this.lastAugKey = '';
    } else {
      const augKey = `${offer.tier}|${offer.options.map((o) => o.id).join(',')}|${offer.rerollsRemaining}`;
      if (augKey !== this.lastAugKey) {
        this.lastAugKey = augKey;
        this.renderAugmentModal(snapshot);
      }
      this.augModal.style.display = 'flex';
    }

    // Update compact player augment badge strip.
    const ownedKey = snapshot.playerAugments.join(',');
    if (ownedKey !== this.lastOwnedAugKey) {
      this.lastOwnedAugKey = ownedKey;
      this.augStrip.replaceChildren();
      if (snapshot.playerAugments.length > 0) {
        for (const id of snapshot.playerAugments) {
          const def = AUGMENTS_BY_ID.get(id);
          if (!def) continue;
          const badge = document.createElement('span');
          badge.className = `sw-badge ${def.tier === 3 ? 'sw-badge--amber' : def.tier === 2 ? 'sw-badge--green' : ''}`;
          badge.title = def.description;
          badge.textContent = `T${def.tier} ${def.label}`;
          this.augStrip.appendChild(badge);
        }
      }
    }
  }

  private renderHeroModal(snapshot: SimWorldSnapshot): void {
    const body = this.heroModalBody;
    body.replaceChildren();

    const head = document.createElement('div');
    head.className = 'sw-draft-head';
    const title = document.createElement('div');
    title.className = 'sw-draft-title';
    title.textContent = '英雄选择 (Draft-3)';

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';

    const rerollBtn = document.createElement('button');
    rerollBtn.type = 'button';
    rerollBtn.className = 'sw-btn';
    rerollBtn.disabled = snapshot.heroDraft.rerollsRemaining <= 0;
    rerollBtn.textContent = `重随 (${snapshot.heroDraft.rerollsRemaining})`;
    rerollBtn.addEventListener('click', () => this.callbacks.onRerollHero());

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sw-btn';
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', () => {
      this.heroModalOpen = false;
      this.heroModal.style.display = 'none';
    });

    actions.append(rerollBtn, closeBtn);
    head.append(title, actions);
    body.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'sw-draft-grid';
    for (const heroId of snapshot.heroDraft.options) {
      const hd = HEROES_BY_ID.get(heroId);
      if (!hd) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className =
        heroId === snapshot.heroDraft.selectedHeroId
          ? 'sw-draft-option sw-draft-option--sel'
          : 'sw-draft-option';
      const top = document.createElement('div');
      top.className = 'sw-draft-opt-title';
      top.textContent = `${hd.label} · ${hd.roleLabel}`;
      const tags = document.createElement('div');
      tags.className = 'sw-draft-opt-tags';
      tags.textContent = hd.mechanicTags.slice(0, 5).join(' / ');
      const skills = document.createElement('div');
      skills.className = 'sw-draft-opt-desc';
      skills.textContent = hd.abilities
        .map((a) => `${a.slot.toUpperCase()}:${a.label}`)
        .join(' · ');
      card.append(top, tags, skills);
      card.addEventListener('click', () => {
        this.callbacks.onPickHero(hd.id);
        this.heroModalOpen = false;
        this.heroModal.style.display = 'none';
      });
      grid.appendChild(card);
    }
    body.appendChild(grid);

    // Dev quick-pick strip for all heroes in roster.
    const devRow = document.createElement('div');
    devRow.className = 'sw-draft-dev-row';
    const devLabel = document.createElement('span');
    devLabel.className = 'sw-section-title';
    devLabel.style.margin = '0';
    devLabel.textContent = '开发自选:';
    devRow.appendChild(devLabel);
    for (const hd of HERO_ROSTER) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className =
        hd.id === snapshot.heroDraft.selectedHeroId ? 'sw-btn sw-btn--active' : 'sw-btn';
      b.textContent = hd.label;
      b.addEventListener('click', () => {
        this.callbacks.onPickHero(hd.id);
        this.heroModalOpen = false;
        this.heroModal.style.display = 'none';
      });
      devRow.appendChild(b);
    }
    body.appendChild(devRow);
  }

  private renderAugmentModal(snapshot: SimWorldSnapshot): void {
    const offer = snapshot.augmentDraft;
    if (!offer) return;
    const body = this.augModalBody;
    body.replaceChildren();

    const head = document.createElement('div');
    head.className = 'sw-draft-head';
    const title = document.createElement('div');
    title.className = 'sw-draft-title';
    title.textContent = `强化三选一 · ${AUGMENT_TIER_LABELS[offer.tier]}`;

    const rerollBtn = document.createElement('button');
    rerollBtn.type = 'button';
    rerollBtn.className = 'sw-btn';
    rerollBtn.disabled = offer.rerollsRemaining <= 0;
    rerollBtn.textContent = `重随 (${offer.rerollsRemaining})`;
    rerollBtn.addEventListener('click', () => this.callbacks.onRerollAugment());
    head.append(title, rerollBtn);
    body.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'sw-draft-grid';
    for (const aug of offer.options) {
      const isMatched = offer.matchedIds.includes(aug.id);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = isMatched ? 'sw-draft-option sw-draft-option--match' : 'sw-draft-option';
      const top = document.createElement('div');
      top.className = 'sw-draft-opt-title';
      top.textContent = isMatched ? `★ ${aug.label}` : aug.label;
      const tagRow = document.createElement('div');
      tagRow.className = 'sw-draft-opt-tags';
      tagRow.textContent = isMatched
        ? `标签匹配 · ${aug.matchTags.join('/')}`
        : `通用奇遇 · ${aug.matchTags.join('/')}`;
      const desc = document.createElement('div');
      desc.className = 'sw-draft-opt-desc';
      desc.textContent = aug.description;
      card.append(top, tagRow, desc);
      card.addEventListener('click', () => this.callbacks.onPickAugment(aug.id));
      grid.appendChild(card);
    }
    body.appendChild(grid);
  }
}
