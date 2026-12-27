import type { AbilitySlot, HeroRole } from '../data/combat-defs';

/** Pure inline SVG vector icon library for Seven World HUD (zero external image assets). */

const ROLE_PATHS: Readonly<Record<HeroRole, string>> = {
  vanguard:
    '<path d="M12 2L4 5.2v6.1c0 5.1 3.4 9.6 8 10.9 4.6-1.3 8-5.8 8-10.9V5.2L12 2zm0 4.2l4 1.6v3.5c0 3-1.8 5.6-4 6.5-2.2-.9-4-3.5-4-6.5V7.8l4-1.6z"/>',
  bruiser:
    '<path d="M18.6 3.4l2 2-6.2 6.2 2.4 2.4-2.1 2.1-2.4-2.4-6.8 6.8-2-2 6.8-6.8-2.4-2.4 2.1-2.1 2.4 2.4 6.2-6.2zM5.2 4.6c2.6.2 4.8 1.5 6.1 3.5L8.6 10.8C7.7 9.6 6.4 8.9 4.8 8.8c-.4-1.4-.3-2.9.4-4.2z"/>',
  controller:
    '<path d="M12 2l2.3 5.7L20 10l-5.7 2.3L12 18l-2.3-5.7L4 10l5.7-2.3L12 2zm0 5.1a2.9 2.9 0 100 5.8 2.9 2.9 0 000-5.8zM5 19l2-2m12 2l-2-2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  marksman:
    '<path d="M19.5 4.5l-4.2 1.2 1.3 1.3-5.1 5.1-2.3-.4-3.7 3.7 2.2.6.6 2.2 3.7-3.7-.4-2.3 5.1-5.1 1.3 1.3 1.5-3.9zM5.2 4.2l1.6 4.1 2.6-2.6-4.2-1.5z"/>',
  assassin:
    '<path d="M19.5 4.2L15.4 5l-5.6 5.6 1.4 1.4L17 6.2l.8 4.1 2.7-2.7-1-3.4zM4.5 19.8l4.1-.8 5.6-5.6-1.4-1.4-5.8 5.8-.8-4.1-2.7 2.7 1 3.4z"/>',
  enchanter:
    '<path d="M12 2l2 4.5 4.8.7-3.5 3.4.8 4.8-4.1-2.2-4.1 2.2.8-4.8-3.5-3.4 4.8-.7L12 2zm-5 17h10v2H7v-2z"/>',
};

export function getRoleSvg(role: HeroRole | null | undefined, className = 'sw-svg-icon'): string {
  const path = role ? ROLE_PATHS[role] : ROLE_PATHS.vanguard;
  return `<svg class="${className}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${path}</svg>`;
}

export function getAbilitySvg(
  slot: AbilitySlot,
  tags: readonly string[],
  className = 'sw-svg-ability',
): string {
  let body = '';
  if (tags.includes('vortex')) {
    body =
      '<circle cx="12" cy="12" r="3.4" fill="currentColor"/><path d="M12 4.5a7.5 7.5 0 0 1 7.2 5.4M19.5 12a7.5 7.5 0 0 1-5.4 7.2M12 19.5a7.5 7.5 0 0 1-7.2-5.4M4.5 12a7.5 7.5 0 0 1 5.4-7.2" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round"/><circle cx="12" cy="12" r="1.4" fill="#0b0816"/>';
  } else if (tags.includes('summon')) {
    body =
      '<circle cx="12" cy="6.5" r="2.7" fill="currentColor"/><circle cx="6.5" cy="15.5" r="2.5" fill="currentColor" fill-opacity="0.88"/><circle cx="17.5" cy="15.5" r="2.5" fill="currentColor" fill-opacity="0.88"/><path d="M12 9.5v3m-4 1.5l3-1.5m5 1.5l-3-1.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>';
  } else if (tags.includes('pull')) {
    body =
      '<path d="M4 20l6-6m2-2l4.5-4.5c1.5-1.5 3.8-.3 3.5 1.8l-.6 4-2-2-4 4-3.4-3.3z" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="17.5" cy="6.5" r="2.1" fill="currentColor"/>';
  } else if (tags.includes('knockback') || tags.includes('wall-slam')) {
    body =
      '<path d="M3 12h9m0 0l-4-4m4 4l-4 4M15 5v14M19 7v10" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
  } else if (tags.includes('reveal')) {
    body =
      '<path d="M2.5 12S6.2 6 12 6s9.5 6 9.5 6-3.7 6-9.5 6-9.5-6-9.5-6z" stroke="currentColor" stroke-width="1.9" fill="none"/><circle cx="12" cy="12" r="3" fill="currentColor"/>';
  } else if (tags.includes('dash') || tags.includes('blink')) {
    body =
      '<path d="M4 17l7-7-3-3h10v10l-3-3-7 7-4-4z" fill="currentColor"/><path d="M4 9l3-3M11 4l2-2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>';
  } else if (tags.includes('shield')) {
    body =
      '<path d="M12 3L4.5 6v5.5c0 4.8 3.2 8.8 7.5 10 4.3-1.2 7.5-5.2 7.5-10V6L12 3z" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.28"/>';
  } else if (tags.includes('heal') || tags.includes('dispel:strong')) {
    body =
      '<path d="M12 3v18M3 12h18" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.4" fill="none" stroke-dasharray="3 2"/>';
  } else if (tags.includes('aoe') || tags.includes('zone')) {
    body =
      '<circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.7" fill="currentColor" fill-opacity="0.16"/><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.7" fill="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>';
  } else if (slot === 'r') {
    body =
      '<path d="M12 2l2.6 6.2L21 9l-5 4.2L17.6 20 12 16.5 6.4 20 8 13.2 3 9l6.4-.8L12 2z" fill="currentColor"/>';
  } else {
    body =
      '<path d="M4 19L19 4m0 0h-6m6 0v6" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 12l5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>';
  }
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

export function getItemSvg(itemId: string, className = 'sw-svg-item'): string {
  let body =
    '<rect x="5" y="5" width="14" height="14" rx="3" stroke="currentColor" stroke-width="1.8" fill="none"/>';
  if (itemId.includes('boots')) {
    body =
      '<path d="M6 5h5v6l6 2.5V19H5v-6l1-8z" stroke="currentColor" stroke-width="1.7" fill="currentColor" fill-opacity="0.22" stroke-linejoin="round"/>';
  } else if (
    itemId.includes('sword') ||
    itemId.includes('fang') ||
    itemId.includes('shieldbreaker')
  ) {
    body =
      '<path d="M18.5 5.5l-9 9M7 12l5 5M5.5 18.5l3-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M15 5h4v4" stroke="currentColor" stroke-width="1.8" fill="none"/>';
  } else if (itemId.includes('dagger') || itemId.includes('blink')) {
    body =
      '<path d="M19 5l-5 1-5.5 5.5 4 4L18 10l1-5zM6 18l3-3" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.25" stroke-linejoin="round"/>';
  } else if (itemId.includes('armor') || itemId.includes('mantle') || itemId.includes('gauntlet')) {
    body =
      '<path d="M12 3L5 6v5.2c0 4.6 3 8.4 7 9.6 4-1.2 7-5 7-9.6V6l-7-3z" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.22"/>';
  } else if (itemId.includes('hourglass')) {
    body =
      '<path d="M7 4h10M7 20h10M8 4c0 4.5 4 6 4 8s-4 3.5-4 8M16 4c0 4.5-4 6-4 8s4 3.5 4 8" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/>';
  } else if (itemId.includes('tome') || itemId.includes('crystal')) {
    body =
      '<path d="M12 3l6 6-6 12L6 9l6-6z" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.28" stroke-linejoin="round"/>';
  } else if (itemId.includes('scanner')) {
    body =
      '<circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.7" fill="none"/><circle cx="12" cy="12" r="2.8" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="1.7"/>';
  } else if (itemId.includes('locket') || itemId.includes('staff')) {
    body =
      '<circle cx="12" cy="13" r="6" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.24"/><path d="M9 4l3 3 3-3" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/>';
  }
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}
