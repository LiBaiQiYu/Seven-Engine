import {
  type IParticleSystem,
  type ParticleCollisionFn,
  ParticleEmitter,
  createAlpineMotesConfig,
  createEmberFountainConfig,
  createParticleSpriteAtlasBytes,
} from '@ure/particles';
import type { ForwardRenderer, InstancedBillboardBatch, TextureHandle } from '@ure/renderer-core';

/**
 * Decoupled Particles <-> Renderer adapter for the Playground (ADR-0009).
 * Uploads a procedural 2x2 sprite sheet atlas once and submits zero-copy GPU instanced batches.
 */
export class ParticlesShowcaseAdapter {
  public enabled = true;
  private readonly particles: IParticleSystem;
  private readonly emberEmitter: ParticleEmitter;
  private readonly motesEmitter: ParticleEmitter;
  private readonly atlasTexture: TextureHandle;

  public constructor(
    particles: IParticleSystem,
    renderer: ForwardRenderer,
    terrainCollisionFn?: ParticleCollisionFn,
  ) {
    this.particles = particles;

    const atlas = createParticleSpriteAtlasBytes(32);
    this.atlasTexture = renderer.uploadTexture({
      id: 'tex.particles.atlas',
      width: atlas.width,
      height: atlas.height,
      format: 'rgba8',
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data: atlas.data,
    });

    this.emberEmitter = new ParticleEmitter(
      createEmberFountainConfig('pg-embers', { x: -1.45, y: 0.14, z: -1.45 }, terrainCollisionFn),
    );
    this.motesEmitter = new ParticleEmitter(
      createAlpineMotesConfig('pg-motes', { x: 0, y: 3.6, z: -0.5 }, terrainCollisionFn),
    );

    this.particles.addEmitter(this.emberEmitter);
    this.particles.addEmitter(this.motesEmitter);

    // Pre-seed particles so opening frame immediately showcases HDR embers & valley motes
    this.emberEmitter.burst(110);
    this.motesEmitter.burst(80);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.emberEmitter.enabled = enabled;
    this.motesEmitter.enabled = enabled;
  }

  public burstEmbers(count: number = 180): number {
    if (!this.enabled) return 0;
    return this.emberEmitter.burst(count);
  }

  public buildBatches(out: InstancedBillboardBatch[]): InstancedBillboardBatch[] {
    out.length = 0;
    if (!this.enabled) return out;
    const emitters = this.particles.getEmitters();
    for (let i = 0; i < emitters.length; i++) {
      const em = emitters[i];
      if (!em || em.activeCount <= 0) continue;
      out.push({
        id: em.id,
        instanceData: em.getActiveInstanceSlice(),
        instanceCount: em.activeCount,
        texture: this.atlasTexture,
        tilesX: em.textureTilesX,
        tilesY: em.textureTilesY,
        blendMode: em.blendMode,
      });
    }
    return out;
  }

  public dispose(): void {
    this.particles.removeEmitter(this.emberEmitter.id);
    this.particles.removeEmitter(this.motesEmitter.id);
  }
}
