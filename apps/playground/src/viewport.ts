import type { ViewportInput } from '@ure/core';

function readSafeAreaInsets(): { top: number; right: number; bottom: number; left: number } {
  const style = getComputedStyle(document.documentElement);
  const parsePx = (prop: string): number => Number.parseFloat(style.getPropertyValue(prop)) || 0;
  return {
    top: parsePx('--safe-top'),
    right: parsePx('--safe-right'),
    bottom: parsePx('--safe-bottom'),
    left: parsePx('--safe-left'),
  };
}

export function measureCanvasViewport(canvas: HTMLCanvasElement): ViewportInput {
  const rect = canvas.getBoundingClientRect();
  return {
    logicalWidth: Math.max(1, Math.round(rect.width || window.innerWidth)),
    logicalHeight: Math.max(1, Math.round(rect.height || window.innerHeight)),
    devicePixelRatio: window.devicePixelRatio || 1,
    safeArea: readSafeAreaInsets(),
  };
}
