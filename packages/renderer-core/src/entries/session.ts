/**
 * `@ure/renderer-core/session` — Standalone Core and Full graphics session facades,
 * factories, and backend adapter contracts (ADR-0090, ADR-0091, ADR-0142).
 */

export { CoreRenderer } from '../core-renderer';
export { createCoreGraphicsSession } from '../core-factory';
export { CoreGraphicsSession } from '../core-session';
export {
  CoreMaterial,
  computeCoreShadowMatrix,
  coreMaterialToMaterialOptions,
  createCoreEnvironment,
  createEmptyCoreFrameStats,
  type CoreBackendAdapter,
  type CoreBackendAttempt,
  type CoreBackendCandidate,
  type CoreDrawPrimitiveCommand,
  type CoreDrawShadowCommand,
  type CoreEnvironment,
  type CoreFrameInput,
  type CoreFrameStats,
  type CoreMaterialOptions,
  type CorePostProcessConfig,
  type CoreRenderItem,
  type CoreShadingModel,
  type CoreShadowConfig,
  type CreateCoreGraphicsSessionOptions,
  type ICoreRenderBackend,
} from '../core-types';
export { createGraphicsSession } from '../graphics-factory';
export { GraphicsSession } from '../graphics-session';
export type {
  AdaptiveResolutionOptions,
  CreateGraphicsSessionOptions,
  GraphicsAbortSignal,
  GraphicsBakedEnvironment,
  GraphicsBackendAdapter,
  GraphicsBackendAttempt,
  GraphicsBackendCandidate,
  GraphicsFrameInput,
  GraphicsSessionState,
  GraphicsStatusEvent,
} from '../graphics-types';
