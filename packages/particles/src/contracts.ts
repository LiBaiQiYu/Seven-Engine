import { type QualityProfile, createModuleToken } from '@ure/core';
import type { ParticleEmitter } from './emitter';

export interface ParticleSystemStats {
  emitterCount: number;
  activeParticles: number;
  maxParticleBudget: number;
  updateTimeMs: number;
}

export interface IParticleSystem {
  addEmitter(emitter: ParticleEmitter): void;
  removeEmitter(id: string): boolean;
  getEmitter(id: string): ParticleEmitter | undefined;
  getEmitters(): readonly ParticleEmitter[];
  applyQualityProfile(profile: QualityProfile): void;
  update(deltaTime: number): void;
  getStats(): Readonly<ParticleSystemStats>;
  dispose(): void;
}

export const PARTICLES_TOKEN = createModuleToken<IParticleSystem>(
  'ure.particles.system',
  'Active quality-budgeted particle simulation system',
);
