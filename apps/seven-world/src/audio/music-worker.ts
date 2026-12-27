import type { MusicStemId } from './music-score';
import { renderThemeStem, renderThemeStinger } from './music-synth';

interface WorkerRequest {
  readonly kind: 'render-all';
  readonly sampleRate: number;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

/**
 * Off-main-thread Web Worker synthesizing the 4 phase-locked orchestral stems & victory/defeat
 * stingers for "Rift of Tides" with zero frame drops on the game loop.
 */
workerScope.onmessage = (ev) => {
  if (ev.data?.kind !== 'render-all') return;
  const sr = ev.data.sampleRate || 22050;
  const stems: readonly MusicStemId[] = ['normal', 'tension', 'combat', 'intense'];
  for (const stem of stems) {
    const rendered = renderThemeStem(stem, sr);
    workerScope.postMessage(
      {
        kind: 'stem-ready',
        id: stem,
        sampleRate: sr,
        left: rendered.left,
        right: rendered.right,
      },
      [rendered.left.buffer, rendered.right.buffer],
    );
  }
  for (const stinger of ['victory', 'defeat'] as const) {
    const rendered = renderThemeStinger(stinger, sr);
    workerScope.postMessage(
      {
        kind: 'stinger-ready',
        id: stinger,
        sampleRate: sr,
        left: rendered.left,
        right: rendered.right,
      },
      [rendered.left.buffer, rendered.right.buffer],
    );
  }
  workerScope.postMessage({ kind: 'done' });
};
