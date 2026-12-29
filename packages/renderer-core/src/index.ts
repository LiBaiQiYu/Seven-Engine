/**
 * `@ure/renderer-core` compatibility facade.
 *
 * Prefer scoped subpath imports (`@ure/renderer-core/contract`, `/material`, `/pipeline`,
 * `/session`, `/procedural`) in new code. Quarantined single-example contracts live exclusively
 * under `@ure/renderer-core/experimental` and are intentionally excluded here (ADR-0142).
 */

export * from './entries/contract';
export * from './entries/material';
export * from './entries/pipeline';
export * from './entries/session';
export * from './entries/procedural';
