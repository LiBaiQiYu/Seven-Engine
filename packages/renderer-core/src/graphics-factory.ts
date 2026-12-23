import {
  CapabilityRegistry,
  ConfigurationError,
  DEFAULT_VIEWPORT_INPUT,
  EngineError,
  type ViewportInput,
  computeViewportMetrics,
} from '@ure/core';
import { GraphicsSession, resolveSessionQuality } from './graphics-session';
import type {
  CreateGraphicsSessionOptions,
  GraphicsAbortSignal,
  GraphicsBackendAdapter,
  GraphicsBackendAttempt,
  GraphicsBackendCandidate,
} from './graphics-types';
import type { IRenderBackend } from './render-backend';

function isBackendAdapter(
  value: IRenderBackend | GraphicsBackendAdapter,
): value is GraphicsBackendAdapter {
  return 'backend' in value && typeof value.backend === 'object' && value.backend !== null;
}

function normalizeAdapter(value: IRenderBackend | GraphicsBackendAdapter): GraphicsBackendAdapter {
  if (isBackendAdapter(value)) return value;
  return {
    backend: value,
    dispose() {
      value.dispose();
    },
  };
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function throwIfAborted(signal?: GraphicsAbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason !== undefined) throw signal.reason;
  throw new EngineError('Graphics session initialization aborted.', {
    code: 'MODULE_INITIALIZATION_FAILED',
    moduleName: 'renderer-core',
  });
}

/**
 * Create a standalone Seven Graphics session without instantiating `Engine` (ADR-0090).
 */
export async function createGraphicsSession(
  options: CreateGraphicsSessionOptions,
): Promise<GraphicsSession> {
  const { signal } = options;
  throwIfAborted(signal);

  const candidates: GraphicsBackendCandidate[] = [];
  if (options.backends && options.backends.length > 0) {
    candidates.push(...options.backends);
  } else if (options.backend) {
    const adapter = normalizeAdapter(options.backend);
    candidates.push({ id: adapter.backend.backendId, create: () => adapter });
  } else {
    throw new ConfigurationError(
      'createGraphicsSession requires `backend` or non-empty `backends`.',
    );
  }

  const qualityProfile = resolveSessionQuality(options.quality);
  const viewportInput: ViewportInput = options.viewport ?? DEFAULT_VIEWPORT_INPUT;
  const viewport = computeViewportMetrics(viewportInput, qualityProfile);
  const attempts: GraphicsBackendAttempt[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (!candidate) continue;
    throwIfAborted(signal);

    let adapter: GraphicsBackendAdapter | null = null;
    try {
      adapter = await candidate.create(signal);
      throwIfAborted(signal);
      const capabilities = new CapabilityRegistry();
      adapter.backend.initialize(capabilities);
      adapter.resizeSurface?.(viewport.physicalWidth, viewport.physicalHeight);
      adapter.backend.resize(viewport.physicalWidth, viewport.physicalHeight);
      attempts.push({ id: candidate.id, ok: true });
      const session = new GraphicsSession({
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
      if (options.adaptiveResolution) {
        session.enableAdaptiveResolution(
          options.adaptiveResolution === true ? undefined : options.adaptiveResolution,
        );
      }
      return session;
    } catch (error) {
      adapter?.dispose();
      adapter = null;
      if (signal?.aborted) throw error;
      attempts.push({ id: candidate.id, ok: false, error: formatError(error) });
    }
  }

  const summary = attempts.map((a) => `${a.id}: ${a.error ?? 'failed'}`).join('; ');
  throw new EngineError(`Failed to initialize any graphics backend (${summary}).`, {
    code: 'MODULE_INITIALIZATION_FAILED',
    moduleName: 'renderer-core',
    cause: attempts,
  });
}
