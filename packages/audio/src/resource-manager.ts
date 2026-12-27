import type { AudioResourceEntry, AudioResourceState, IAudioBackend } from './contracts';

interface MutableResourceEntry {
  readonly clipId: string;
  readonly kind: 'procedural' | 'pcm' | 'preset' | 'url' | 'buffer';
  state: AudioResourceState;
  bytes: number;
  refCount: number;
  pinned: boolean;
  lastUsedSeq: number;
  urls?: readonly string[] | undefined;
  error?: string | undefined;
}

/**
 * Centralized audio asset lifecycle & cache manager (ADR-0139).
 * Separates clip buffers from playback voice instances, deduplicates concurrent URL loads,
 * supports ordered format fallbacks (`.ogg` -> `.mp3` -> `.wav`), and LRU-evicts unused clips.
 */
export class AudioResourceManager {
  private readonly entries = new Map<string, MutableResourceEntry>();
  private readonly inflight = new Map<string, Promise<boolean>>();
  private seq = 1;

  public constructor(private readonly backend: IAudioBackend) {}

  public markProcedural(clipId: string, pinned = false): void {
    this.entries.set(clipId, {
      clipId,
      kind: 'procedural',
      state: 'ready',
      bytes: 0,
      refCount: this.entries.get(clipId)?.refCount ?? 0,
      pinned,
      lastUsedSeq: this.seq++,
    });
  }

  public markPcm(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    pinned = false,
  ): void {
    let bytes = 0;
    if (channels instanceof Float32Array) {
      bytes = channels.byteLength;
    } else {
      for (let i = 0; i < channels.length; i++) {
        bytes += channels[i]?.byteLength ?? 0;
      }
    }
    this.entries.set(clipId, {
      clipId,
      kind: 'pcm',
      state: 'ready',
      bytes,
      refCount: this.entries.get(clipId)?.refCount ?? 0,
      pinned,
      lastUsedSeq: this.seq++,
    });
  }

  public registerUrl(clipId: string, urls: string | readonly string[], pinned = false): void {
    const list = typeof urls === 'string' ? [urls] : urls;
    this.entries.set(clipId, {
      clipId,
      kind: 'url',
      state: this.backend.hasClip?.(clipId) ? 'ready' : 'unloaded',
      bytes: 0,
      refCount: this.entries.get(clipId)?.refCount ?? 0,
      pinned,
      lastUsedSeq: this.seq++,
      urls: list,
    });
  }

  public touch(clipId: string): void {
    const e = this.entries.get(clipId);
    if (e) e.lastUsedSeq = this.seq++;
  }

  public retain(clipId: string): void {
    const e = this.entries.get(clipId);
    if (e) {
      e.refCount++;
      e.lastUsedSeq = this.seq++;
    }
  }

  public release(clipId: string): void {
    const e = this.entries.get(clipId);
    if (e && e.refCount > 0) e.refCount--;
  }

  public getEntry(clipId: string): AudioResourceEntry | undefined {
    return this.entries.get(clipId);
  }

  public async preloadClip(clipId: string): Promise<boolean> {
    const entry = this.entries.get(clipId);
    if (!entry) return false;
    if (entry.state === 'ready') return true;
    if (entry.kind !== 'url' || !entry.urls || entry.urls.length === 0) {
      return false;
    }
    const existing = this.inflight.get(clipId);
    if (existing) return existing;

    const promise = this.loadWithFallback(entry).finally(() => {
      this.inflight.delete(clipId);
    });
    this.inflight.set(clipId, promise);
    return promise;
  }

  public async preload(clipIds: readonly string[]): Promise<void> {
    await Promise.all(clipIds.map((id) => this.preloadClip(id)));
  }

  public evictUnused(targetMaxBytes: number): number {
    let totalBytes = 0;
    for (const e of this.entries.values()) totalBytes += e.bytes;
    if (totalBytes <= targetMaxBytes) return 0;

    const candidates = [...this.entries.values()]
      .filter((e) => !e.pinned && e.refCount === 0 && e.state === 'ready' && e.bytes > 0)
      .sort((a, b) => a.lastUsedSeq - b.lastUsedSeq);

    let evicted = 0;
    for (const c of candidates) {
      if (totalBytes <= targetMaxBytes) break;
      const removed = this.backend.unloadClip?.(c.clipId) ?? false;
      if (removed || c.kind === 'url') {
        totalBytes -= c.bytes;
        c.bytes = 0;
        c.state = 'unloaded';
        evicted++;
      }
    }
    return evicted;
  }

  public getStats(): {
    readonly total: number;
    readonly ready: number;
    readonly loading: number;
    readonly failed: number;
    readonly estimatedBytes: number;
  } {
    let ready = 0;
    let loading = 0;
    let failed = 0;
    let estimatedBytes = 0;
    for (const e of this.entries.values()) {
      if (e.state === 'ready') ready++;
      else if (e.state === 'loading') loading++;
      else if (e.state === 'failed') failed++;
      estimatedBytes += e.bytes;
    }
    return { total: this.entries.size, ready, loading, failed, estimatedBytes };
  }

  public clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }

  private async loadWithFallback(entry: MutableResourceEntry): Promise<boolean> {
    const fetchFn = (
      globalThis as {
        fetch?: (url: string) => Promise<{ ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>;
      }
    ).fetch;
    if (typeof fetchFn !== 'function' || typeof this.backend.decodeAudioClip !== 'function') {
      entry.state = 'failed';
      entry.error = 'fetch or decodeAudioClip unavailable';
      return false;
    }
    entry.state = 'loading';
    entry.error = undefined;
    const urls = entry.urls ?? [];
    for (const url of urls) {
      try {
        const res = await fetchFn(url);
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        const ok = await this.backend.decodeAudioClip(entry.clipId, buf);
        if (ok) {
          entry.state = 'ready';
          // Decoded stereo float PCM estimate (~4x compressed OGG size fallback floor).
          entry.bytes = Math.max(buf.byteLength, 1);
          entry.lastUsedSeq = this.seq++;
          return true;
        }
      } catch (err) {
        entry.error = err instanceof Error ? err.message : String(err);
      }
    }
    entry.state = 'failed';
    if (!entry.error) entry.error = `All candidate URLs failed for ${entry.clipId}`;
    return false;
  }
}
