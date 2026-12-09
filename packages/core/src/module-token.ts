/**
 * Strongly-typed dependency-inversion token for low-coupling engine modules (ADR-0003).
 *
 * Subsystems (e.g., Physics, Renderer Backend, Audio, Assets) publish stable contract
 * tokens so consumers resolve interfaces without depending on concrete implementations.
 */

declare const CONTRACT_BRAND: unique symbol;

export interface ModuleToken<TContract> {
  readonly id: string;
  readonly description?: string | undefined;
  readonly [CONTRACT_BRAND]?: TContract;
}

export function createModuleToken<TContract>(
  id: string,
  description?: string,
): ModuleToken<TContract> {
  return Object.freeze({
    id,
    description,
  }) as ModuleToken<TContract>;
}
