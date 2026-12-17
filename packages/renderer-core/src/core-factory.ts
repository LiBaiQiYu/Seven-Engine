import {
  CapabilityRegistry,
  ConfigurationError,
  DEFAULT_VIEWPORT_INPUT,
  EngineError,
  type ViewportInput,
  computeViewportMetrics,
} from '@ure/core';
import { CoreGraphicsSession, resolveCoreQuality } from './core-session';
import type {
  CoreBackendAdapter,
  CoreBackendAttempt,
  CoreBackendCandidate,
  CreateCoreGraphicsSessionOptions,
  ICoreRenderBackend,
} from './core-types';
import type { GraphicsAbortSignal } from './graphics-types';

function isCoreAdapter(
  value: ICoreRenderBackend | CoreBackendAdapter,
): value is CoreBackendAdapter {
  return 'backend' in value && typeof value.backend === 'object' && value.backend !== null;
}

function normalizeCoreAdapter(value: ICoreRenderBackend | CoreBackendAdapter): CoreBackendAdapter {
  return isCoreAdapter(value) ? value : { backend: value, dispose: () => value.dispose() };
}

function throwIfAborted(signal?: GraphicsAbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason !== undefined) throw signal.reason;
  throw new EngineError('Core graphics session initialization aborted.', {
    code: 'MODULE_INITIALIZATION_FAILED',
    moduleName: 'renderer-core',
  });
}

/** Create a lightweight standalone Seven Graphics Core session without `Engine` or optional passes (ADR-0091). */
export async function createCoreGraphicsSession(
  options: CreateCoreGraphicsSessionOptions,
): Promise<CoreGraphicsSession> {
  const { signal } = options;
  throwIfAborted(signal);

  const candidates: CoreBackendCandidate[] = [];
  if (options.backends && options.backends.length > 0) {
    candidates.push(...options.backends);
  } else if (options.backend) {
    const adapter = normalizeCoreAdapter(options.backend);
    candidates.push({ id: adapter.backend.backendId, create: () => adapter });
  } else {
    throw new ConfigurationError(
      'createCoreGraphicsSession requires `backend` or non-empty `backends`.',
    );
  }

  const qualityProfile = resolveCoreQuality(options.quality);
  const viewportInput: ViewportInput = options.viewport ?? DEFAULT_VIEWPORT_INPUT;
  const viewport = computeViewportMetrics(viewportInput, qualityProfile);
  const attempts: CoreBackendAttempt[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (!candidate) continue;
    throwIfAborted(signal);

    let adapter: CoreBackendAdapter | null = null;
    try {
      adapter = await candidate.create(signal);
      throwIfAborted(signal);
      const capabilities = new CapabilityRegistry();
      adapter.backend.initialize(capabilities);
      adapter.resizeSurface?.(viewport.physicalWidth, viewport.physicalHeight);
      adapter.backend.resize(viewport.physicalWidth, viewport.physicalHeight);
      attempts.push({ id: candidate.id, ok: true });
      return new CoreGraphicsSession({
        adapter,
        capabilities,
        viewportInput,
        viewport,
        qualityProfile,
        environment: options.environment,
        autoRecover: options.autoRecover ?? true,
        fallbackUsed: i > 0,
        attempts,
        onStatusChange: options.onStatusChange,
      });
    } catch (error) {
      adapter?.dispose();
      adapter = null;
      if (signal?.aborted) throw error;
      attempts.push({
        id: candidate.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const summary = attempts.map((a) => `${a.id}: ${a.error ?? 'failed'}`).join('; ');
  throw new EngineError(`Failed to initialize any core graphics backend (${summary}).`, {
    code: 'MODULE_INITIALIZATION_FAILED',
    moduleName: 'renderer-core',
    cause: attempts,
  });
}
