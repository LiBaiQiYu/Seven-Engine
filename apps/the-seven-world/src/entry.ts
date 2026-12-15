import { mountSevenWorld } from './main';

export const ready = mountSevenWorld().ready.catch((error: unknown) => {
  if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
});
