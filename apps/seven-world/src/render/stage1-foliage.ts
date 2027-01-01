import type { QualityTier } from '@ure/core';
import { WindField } from '@ure/dynamics';
import {
  MAX_GRASS_INTERACTORS,
  type ForwardRenderer,
  type GrassBatch,
  type GrassInteractorUniform,
  type InstancedMeshBatch,
  type RenderEnvironment,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import { GrassTrampleTrail } from '@ure/dynamics';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import type { UploadedPbrTextureSet } from './stage1-pbr-cache';
import { GroundCoverSystem } from './env-assets/ground-cover-system';
import { TacticalBrushVisualSystem } from './env-assets/tactical-brush-system';

export interface FoliageAssetTextures {
  readonly fernTex?: UploadedPbrTextureSet | undefined;
  readonly wildflowerTex?: UploadedPbrTextureSet | undefined;
  readonly broadleafTex?: UploadedPbrTextureSet | undefined;
  readonly volcanicTex?: UploadedPbrTextureSet | undefined;
  readonly mossTex?: UploadedPbrTextureSet | undefined;
  readonly crimsonAccentTex?: UploadedPbrTextureSet | undefined;
  readonly pebbleTex?: UploadedPbrTextureSet | undefined;
  readonly fallenLeafTex?: UploadedPbrTextureSet | undefined;
}

/**
 * Interactive GPU-instanced foliage controller combining:
 * - Decoupled high-density 4-layer `TacticalBrushVisualSystem` (8 exact MOBA polygons)
 * - Independent XS / S `GroundCoverSystem` (flagstone-edge specks, clumps, moss & ground plants)
 * - Live canyon wind gusts, spell shockwave impulses & up to 8 hero trampling interactors
 */
export class Stage1FoliageLayer {
  private readonly tacticalBrushes: TacticalBrushVisualSystem;
  private readonly groundCover: GroundCoverSystem;
  private readonly windField: WindField;
  private readonly playerTrail = new GrassTrampleTrail({ recoveryRate: 1.35, stampSpacing: 0.72 });
  private readonly interactors: GrassInteractorUniform[] = [];
  private lastEventTick = -1;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    qualityTier: QualityTier = 'balanced',
    textures: FoliageAssetTextures = {},
  ) {
    this.tacticalBrushes = new TacticalBrushVisualSystem(
      renderer,
      map,
      qualityTier,
      textures.fernTex,
      textures.wildflowerTex,
      undefined,
      textures.broadleafTex,
      textures.volcanicTex,
      textures.crimsonAccentTex,
    );
    this.groundCover = new GroundCoverSystem(renderer, map, qualityTier, {
      mossTex: textures.mossTex,
      broadleafTex: textures.broadleafTex,
      wildflowerTex: textures.wildflowerTex,
      volcanicTex: textures.volcanicTex,
      pebbleTex: textures.pebbleTex,
      fallenLeafTex: textures.fallenLeafTex,
    });
    this.windField = new WindField({
      direction: { x: 0.86, y: 0, z: 0.51 },
      speed: 3.8,
      gustStrength: 0.62,
      gustFrequency: 0.58,
      turbulence: 0.48,
    });
  }

  public getSkirtInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.tacticalBrushes.getSkirtInstancedBatches();
  }

  public getGroundCoverInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.groundCover.getInstancedBatches();
  }

  public updateAndCollect(
    env: RenderEnvironment,
    _outSubmissions: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot | null,
    dt: number,
    camTargetX?: number,
    includePlumes = true,
  ): readonly GrassBatch[] {
    if (snapshot && snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
      this.lastEventTick = snapshot.tick;
      for (let i = 0; i < snapshot.combatEvents.length; i++) {
        const ev = snapshot.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'aoeDetonate' || ev.kind === 'wallSlam') {
          this.windField.addImpulse({
            position: { x: ev.x, y: ev.y, z: ev.z },
            radius: 7.5,
            strength: 1.6,
            duration: 0.75,
          });
        } else if (ev.kind === 'dash') {
          this.windField.addImpulse({
            position: { x: ev.toX, y: 0, z: ev.toZ },
            radius: 4.5,
            strength: 1.1,
            duration: 0.55,
          });
        }
      }
    }
    this.windField.update(dt);
    env.wind.enabled = true;
    env.wind.direction.x = this.windField.direction.x;
    env.wind.direction.y = this.windField.direction.y;
    env.wind.direction.z = this.windField.direction.z;
    env.wind.speed = this.windField.speed;
    env.wind.gustStrength = this.windField.gustStrength;
    env.wind.gustFrequency = this.windField.gustFrequency;
    env.wind.turbulence = this.windField.turbulence;
    env.wind.time = this.windField.time;
    env.wind.impulses.length = 0;
    const imps = this.windField.activeImpulses;
    for (let i = 0; i < imps.length && i < 2; i++) {
      const imp = imps[i];
      if (!imp) continue;
      env.wind.impulses.push({
        x: imp.position.x,
        y: imp.position.y,
        z: imp.position.z,
        radius: imp.radius,
        strength: imp.strength,
        progress: Math.min(1, imp.age / Math.max(0.05, imp.duration)),
      });
    }

    this.interactors.length = 0;
    if (snapshot) {
      this.playerTrail.updatePrimary(
        { x: snapshot.hero.x, y: snapshot.hero.y, z: snapshot.hero.z },
        1.45,
        dt,
      );
      for (const s of this.playerTrail.interactors) {
        if (s.radius > 0.08 && this.interactors.length < MAX_GRASS_INTERACTORS) {
          this.interactors.push({ x: s.x, y: s.y, z: s.z, radius: s.radius });
        }
      }
      for (
        let i = 0;
        i < snapshot.units.length && this.interactors.length < MAX_GRASS_INTERACTORS;
        i++
      ) {
        const u = snapshot.units[i];
        if (!u || !u.alive || !u.isHero || u.isPlayer || !u.visibleToActiveTeam) continue;
        this.interactors.push({ x: u.x, y: u.y, z: u.z, radius: 1.4 });
      }
    }

    const batches: GrassBatch[] = [];
    this.tacticalBrushes.appendGrassBatches(batches, this.interactors, camTargetX, includePlumes);
    this.groundCover.appendGrassBatches(batches, this.interactors);
    return batches;
  }
}
