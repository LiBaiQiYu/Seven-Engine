/** Maximum multi-scale HDR bloom pyramid levels (ADR-0128). */
export const MAX_BLOOM_LEVELS = 5;
/** Relative contribution factor between successive bloom pyramid levels. */
export const DEFAULT_BLOOM_LEVEL_DECAY = 0.62;

/**
 * Resolve the active bloom pyramid level count from config and viewport dimensions.
 * Level 0 is half-resolution; each subsequent level halves width and height again.
 */
export function resolveBloomLevelCount(
  levels: number | undefined,
  width: number,
  height: number,
): number {
  const requested = Number.isFinite(levels) ? Math.floor(levels ?? 1) : 1;
  let count = Math.max(1, Math.min(MAX_BLOOM_LEVELS, requested));
  let div = 2;
  for (let i = 0; i < count; i++) {
    if (Math.floor(width / div) < 2 || Math.floor(height / div) < 2) {
      count = Math.max(1, i);
      break;
    }
    div *= 2;
  }
  return count;
}

/** Pixel dimensions of bloom pyramid level `level` (0 = half resolution). */
export function bloomLevelSize(
  level: number,
  width: number,
  height: number,
): readonly [number, number] {
  const div = 2 ** (Math.max(0, Math.floor(level)) + 1);
  return [Math.max(2, Math.floor(width / div)), Math.max(2, Math.floor(height / div))];
}

/** Relative energy contribution of bloom pyramid `level` (0 -> 1, deeper levels decay). */
export function bloomLevelWeight(level: number): number {
  return level <= 0 ? 1 : DEFAULT_BLOOM_LEVEL_DECAY ** level;
}
