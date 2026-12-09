import type { EngineContext, EngineModule, QualityProfile } from '@ure/core';
import { type IParticleSystem, PARTICLES_TOKEN, type ParticleSystemStats } from './contracts';
import type { ParticleEmitter } from './emitter';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/**
 * Central Engine-scoped particle manager enforcing mobile/desktop `QualityProfile.maxParticles`
 * budgets across registered `ParticleEmitter`s (URE-TD-001 §14, §19, ADR-0009).
 */
export class ParticleSystem implements IParticleSystem {
  private readonly emitters = new Map<string, ParticleEmitter>();
  private readonly emitterList: ParticleEmitter[] = [];
  private maxParticleBudget = 1024;
  private readonly stats: ParticleSystemStats = {
    emitterCount: 0,
    activeParticles: 0,
    maxParticleBudget: 1024,
    updateTimeMs: 0,
  };

  public addEmitter(emitter: ParticleEmitter): void {
    if (this.emitters.has(emitter.id)) return;
    this.emitters.set(emitter.id, emitter);
    this.emitterList.push(emitter);
    this.stats.emitterCount = this.emitterList.length;
  }

  public removeEmitter(id: string): boolean {
    const existing = this.emitters.get(id);
    if (!existing) return false;
    this.emitters.delete(id);
    const idx = this.emitterList.indexOf(existing);
    if (idx !== -1) this.emitterList.splice(idx, 1);
    this.stats.emitterCount = this.emitterList.length;
    return true;
  }

  public getEmitter(id: string): ParticleEmitter | undefined {
    return this.emitters.get(id);
  }

  public getEmitters(): readonly ParticleEmitter[] {
    return this.emitterList;
  }

  public applyQualityProfile(profile: QualityProfile): void {
    this.maxParticleBudget = Math.max(16, Math.floor(profile.maxParticles));
    this.stats.maxParticleBudget = this.maxParticleBudget;
  }

  public update(deltaTime: number): void {
    const start = nowMs();
    const count = this.emitterList.length;
    let remainingBudget = this.maxParticleBudget;
    let totalActive = 0;

    for (let i = 0; i < count; i++) {
      const emitter = this.emitterList[i];
      if (!emitter) continue;
      // Distribute remaining particle budget fairly across remaining emitters
      const emittersLeft = count - i;
      const fairShare = Math.max(1, Math.floor(remainingBudget / emittersLeft));
      const allowed = Math.min(emitter.capacity, Math.max(fairShare, remainingBudget));
      emitter.update(deltaTime, allowed);
      totalActive += emitter.activeCount;
      remainingBudget = Math.max(0, this.maxParticleBudget - totalActive);
    }

    this.stats.emitterCount = count;
    this.stats.activeParticles = totalActive;
    this.stats.maxParticleBudget = this.maxParticleBudget;
    this.stats.updateTimeMs = nowMs() - start;
  }

  public getStats(): Readonly<ParticleSystemStats> {
    return this.stats;
  }

  public dispose(): void {
    for (const emitter of this.emitterList) emitter.clear();
    this.emitters.clear();
    this.emitterList.length = 0;
    this.stats.emitterCount = 0;
    this.stats.activeParticles = 0;
  }
}

/**
 * Engine lifecycle module providing `PARTICLES_TOKEN` and auto-syncing `QualityProfile.maxParticles`.
 */
export class ParticleModule implements EngineModule {
  public readonly name = 'particles';
  public readonly provides = [PARTICLES_TOKEN] as const;

  private system: ParticleSystem | null = null;
  private unsubQuality: (() => void) | null = null;

  public initialize(context: EngineContext): void {
    const sys = new ParticleSystem();
    sys.applyQualityProfile(context.getQualityProfile());
    this.system = sys;
    context.registerService(PARTICLES_TOKEN, sys);
    this.unsubQuality = context.events.on('display:quality-changed', ({ qualityProfile }) => {
      sys.applyQualityProfile(qualityProfile);
    });
  }

  public update(deltaTime: number): void {
    this.system?.update(deltaTime);
  }

  public dispose(): void {
    this.unsubQuality?.();
    this.unsubQuality = null;
    this.system?.dispose();
    this.system = null;
  }
}
