import { describe, expect, it } from 'vitest';
import { ForwardRenderer, MockRenderBackend } from '@ure/renderer-core';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import {
  ASSET_SCALE_STANDARDS,
  DIRE_VEGETATION_ASSET_LIBRARY,
  ENVIRONMENT_DECAL_LIBRARY,
  GROUND_COVER_ASSET_LIBRARY,
  GROUND_MATERIAL_LIBRARY,
  NATURAL_LIGHTING_PRESETS,
  ROCK_MATERIAL_LIBRARY,
  TREE_ASSET_LIBRARY,
  VEGETATION_ASSET_LIBRARY,
  resolveGroundQualityBudget,
} from '../../apps/seven-world/src/render/env-assets/env-asset-spec';
import {
  createRefactoredDualBiomeGroundAtlas,
  sampleAncientAshlarFlagstone,
  sampleMossyHighlandTurf,
  sampleWeatheredBasaltFlagstone,
  type GroundSurfaceSample,
} from '../../apps/seven-world/src/render/env-assets/ground-material-library';
import {
  generateGeologicalCliffBuffers,
  type GeologicalCliffStyle,
} from '../../apps/seven-world/src/render/env-assets/rock-material-library';
import {
  buildSculptedMountainPrimitive,
  createMountainAtmoExtension,
  type MountainArchetype,
} from '../../apps/seven-world/src/render/env-assets/mountain-vista-library';
import { createCanyonCloudExtension } from '../../apps/seven-world/src/render/env-assets/canyon-cloud-system';
import {
  buildBroadleafPlantMesh,
  buildBrushSkirtClumpMesh,
  buildCliffOverhangFoliageMesh,
  buildCrimsonOrnamentalMapleMesh,
  buildFernGroundcoverMesh,
  buildLargeShrubMesh,
  buildMediumForestConiferMesh,
  buildMediumShrubMesh,
  buildMossCushionMesh,
  buildSmallCliffAccentTreeMesh,
  buildTallCanopyOakMesh,
  generateBotanicalLeafCardBuffers,
  type LeafClusterStyle,
} from '../../apps/seven-world/src/render/env-assets/vegetation-asset-library';
import {
  GroundCoverSystem,
  buildFallenLeafScatterMesh,
  buildGroundCoverBladeMesh,
  buildPebbleClusterMesh,
} from '../../apps/seven-world/src/render/env-assets/ground-cover-system';
import {
  createGameplayBrushVolumes,
  findBrushVolumeAt,
} from '../../apps/seven-world/src/sim/gameplay-brush-volume';
import { TerrainBoundarySystem } from '../../apps/seven-world/src/render/env-assets/terrain-boundary-system';
import {
  VolcanicLavaSystem,
  createVolcanicLavaFlowExtension,
} from '../../apps/seven-world/src/render/env-assets/volcanic-lava-system';
import { ARENA_V1_VISTA } from '../../apps/seven-world/src/data/vista-blueprint';
import {
  buildDireCharredTreeMesh,
  buildDireCrimsonTreeMesh,
  buildDireDarkShrubMesh,
  buildDireThornBushMesh,
  generateDireBotanicalCardBuffers,
  type DireLeafCardStyle,
} from '../../apps/seven-world/src/render/env-assets/dire-vegetation-library';
import {
  WaterfallSystem,
  createWaterfallFlowExtension,
} from '../../apps/seven-world/src/render/env-assets/waterfall-system';
import { CanyonCloudSystem } from '../../apps/seven-world/src/render/env-assets/canyon-cloud-system';
import {
  RoadBorderSystem,
  buildBrokenBorderSegment,
  buildCliffEdgeRockModule,
  buildCornerBorderSegment,
  buildEndBorderSegment,
  buildPillarBorderSegment,
  buildStraightBorderSegment,
} from '../../apps/seven-world/src/render/env-assets/road-border-system';
import {
  BRUSH_VISUAL_PROFILES,
  TACTICAL_BRUSH_THEMES,
  TacticalBrushVisualSystem,
  buildBroadArchingLeafMesh,
  buildCurvedFillerBladeMesh,
  buildPlumeReedBladeMesh,
  buildTacticalReedBladeMesh,
  type BrushVisualProfileId,
  type TacticalBrushThemeId,
} from '../../apps/seven-world/src/render/env-assets/tactical-brush-system';

function luma(s: GroundSurfaceSample): number {
  return s.r * 0.2126 + s.g * 0.7152 + s.b * 0.0722;
}

describe('Seven World env-asset spec & P0 ground material library', () => {
  it('defines all six environment asset libraries and monotonic quality budgets', () => {
    expect(GROUND_MATERIAL_LIBRARY.length).toBe(7);
    expect(ROCK_MATERIAL_LIBRARY.length).toBe(4);
    expect(VEGETATION_ASSET_LIBRARY.length).toBe(4);
    expect(TREE_ASSET_LIBRARY.length).toBe(4);
    expect(ENVIRONMENT_DECAL_LIBRARY.length).toBe(4);
    expect(NATURAL_LIGHTING_PRESETS.length).toBe(3);

    const perf = resolveGroundQualityBudget('performance');
    const bal = resolveGroundQualityBudget('balanced');
    const qual = resolveGroundQualityBudget('quality');
    const ultra = resolveGroundQualityBudget('ultra');

    expect(perf.atlasTileSize).toBeLessThan(bal.atlasTileSize);
    expect(bal.atlasTileSize).toBeLessThan(qual.atlasTileSize);
    expect(qual.atlasTileSize).toBe(ultra.atlasTileSize);
    expect(perf.pomSteps).toBeLessThan(bal.pomSteps);
    expect(bal.pomSteps).toBeLessThan(qual.pomSteps);
    expect(perf.weightMapWidth).toBeLessThan(bal.weightMapWidth);
    expect(bal.weightMapWidth).toBeLessThan(qual.weightMapWidth);
  });

  it('produces strictly periodic samplers within calibrated desaturated PBR budgets', () => {
    const a: GroundSurfaceSample = { r: 0, g: 0, b: 0, roughness: 0, height: 0 };
    const b: GroundSurfaceSample = { r: 0, g: 0, b: 0, roughness: 0, height: 0 };

    for (const sampler of [
      sampleAncientAshlarFlagstone,
      sampleMossyHighlandTurf,
      sampleWeatheredBasaltFlagstone,
    ]) {
      for (let i = 0; i < 8; i++) {
        const t = (i + 0.31) / 8;
        sampler(0, t, a);
        sampler(1, t, b);
        expect(Math.abs(a.r - b.r)).toBeLessThan(1e-6);
        expect(Math.abs(a.g - b.g)).toBeLessThan(1e-6);
        expect(Math.abs(a.b - b.b)).toBeLessThan(1e-6);
        expect(Math.abs(a.height - b.height)).toBeLessThan(1e-6);

        sampler(t, 0, a);
        sampler(t, 1, b);
        expect(Math.abs(a.r - b.r)).toBeLessThan(1e-6);
        expect(Math.abs(a.g - b.g)).toBeLessThan(1e-6);
        expect(Math.abs(a.b - b.b)).toBeLessThan(1e-6);
        expect(Math.abs(a.height - b.height)).toBeLessThan(1e-6);
      }
    }

    let turfMaxG = 0;
    let turfMinH = 1;
    let turfMaxH = 0;
    let mortarMinLuma = 255;
    let stoneMaxH = 0;
    let mortarSeen = 0;
    let stoneSeen = 0;

    const N = 64;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N;
        const v = (y + 0.5) / N;

        sampleMossyHighlandTurf(u, v, a);
        turfMaxG = Math.max(turfMaxG, a.g);
        turfMinH = Math.min(turfMinH, a.height);
        turfMaxH = Math.max(turfMaxH, a.height);
        expect(a.roughness).toBeGreaterThanOrEqual(0.84);
        expect(a.roughness).toBeLessThanOrEqual(0.95);

        sampleAncientAshlarFlagstone(u, v, a);
        if (a.height < 0.5) {
          mortarSeen++;
          mortarMinLuma = Math.min(mortarMinLuma, luma(a));
        } else if (a.height > 0.7) {
          stoneSeen++;
          stoneMaxH = Math.max(stoneMaxH, a.height);
        }
      }
    }

    expect(turfMaxG).toBeLessThanOrEqual(140);
    expect(mortarSeen).toBeGreaterThan(20);
    expect(stoneSeen).toBeGreaterThan(500);
    expect(mortarMinLuma).toBeLessThan(100);
    expect(stoneMaxH).toBeGreaterThan(0.7);
    expect(turfMinH).toBeGreaterThan(0.5);
    expect(turfMaxH).toBeLessThan(0.88);
  });

  it('bakes a valid 4x2 dual-biome RGBA8 atlas with unit-length Sobel normals', () => {
    const t = 32;
    const atlas = createRefactoredDualBiomeGroundAtlas('sw.test.p0', t, 4);
    expect(atlas.albedoAtlas.width).toBe(t * 4);
    expect(atlas.albedoAtlas.height).toBe(t * 2);
    expect(atlas.albedoAtlas.colorSpace).toBe('linear');
    expect(atlas.normalHeightAtlas.colorSpace).toBe('linear');

    const albedoBytes = atlas.albedoAtlas.data;
    const nhBytes = atlas.normalHeightAtlas.data;
    expect(albedoBytes).not.toBeNull();
    expect(nhBytes).not.toBeNull();
    if (!albedoBytes || !nhBytes) return;
    const expectedLen = t * 4 * (t * 2) * 4;
    expect(albedoBytes.length).toBe(expectedLen);
    expect(nhBytes.length).toBe(expectedLen);

    for (let i = 0; i < nhBytes.length; i += 257 * 4) {
      const nx = ((nhBytes[i] ?? 128) / 255) * 2 - 1;
      const ny = ((nhBytes[i + 1] ?? 128) / 255) * 2 - 1;
      const len = Math.hypot(nx, ny);
      expect(len).toBeLessThanOrEqual(1.03);
    }
  });

  it('generates matte geological rock/masonry PBR buffers with unit Sobel normals', () => {
    const styles: readonly GeologicalCliffStyle[] = [
      'canyon-slate',
      'radiant-mountain',
      'alpine-ridge',
      'dire-basalt',
      'bastion-masonry',
    ];
    for (const style of styles) {
      const buf = generateGeologicalCliffBuffers(style, 32);
      expect(buf.albedoData.length).toBe(32 * 32 * 4);
      expect(buf.normalData.length).toBe(32 * 32 * 4);
      expect(buf.mrData.length).toBe(32 * 32 * 4);
      for (let i = 0; i < buf.mrData.length; i += 7 * 4) {
        const rough = (buf.mrData[i + 1] ?? 0) / 255;
        expect(rough).toBeGreaterThanOrEqual(0.72);
        expect(rough).toBeLessThanOrEqual(1.0);
        const nx = ((buf.normalData[i] ?? 128) / 255) * 2 - 1;
        const ny = ((buf.normalData[i + 1] ?? 128) / 255) * 2 - 1;
        const nz = ((buf.normalData[i + 2] ?? 255) / 255) * 2 - 1;
        const len = Math.hypot(nx, ny, nz);
        expect(Number.isFinite(len)).toBe(true);
        expect(Math.abs(len - 1)).toBeLessThan(0.06);
      }
    }
  });

  it('builds all 7 sculpted non-spherical tree, shrub, and fern meshes cleanly', () => {
    const trees = [
      buildTallCanopyOakMesh('t.oak'),
      buildMediumForestConiferMesh('t.pine'),
      buildSmallCliffAccentTreeMesh('t.accent'),
      buildCrimsonOrnamentalMapleMesh('t.maple'),
    ];
    for (const t of trees) {
      expect(t.trunk.primitives[0]?.vertices.vertexCount ?? 0).toBeGreaterThan(20);
      expect(t.trunk.primitives[0]?.indices?.length ?? 0).toBeGreaterThan(20);
      expect(t.canopy.primitives[0]?.vertices.vertexCount ?? 0).toBeGreaterThan(30);
      expect(t.canopy.primitives[0]?.indices?.length ?? 0).toBeGreaterThan(30);
    }
    const shrubs = [
      buildLargeShrubMesh('s.large'),
      buildMediumShrubMesh('s.med'),
      buildFernGroundcoverMesh('s.fern'),
      buildBrushSkirtClumpMesh('s.skirt'),
      buildBroadleafPlantMesh('s.broadleaf'),
      buildMossCushionMesh('s.moss'),
    ];
    for (const s of shrubs) {
      expect(s.primitives[0]?.vertices.vertexCount ?? 0).toBeGreaterThan(20);
      expect(s.primitives[0]?.indices?.length ?? 0).toBeGreaterThan(20);
    }
  });

  it('generates alpha-cutout botanical leaf-spray cards with non-black mipmap bleed', () => {
    const styles: readonly LeafClusterStyle[] = [
      'olive-oak',
      'alpine-pine',
      'crimson-maple',
      'olive-shrub',
      'fern-frond',
      'wildflower-sprig',
      'broadleaf-rosette',
      'volcanic-scrub',
      'moss-cushion',
    ];
    for (const style of styles) {
      const buf = generateBotanicalLeafCardBuffers(style, 64);
      expect(buf.albedoData.length).toBe(64 * 64 * 4);
      expect(buf.normalData.length).toBe(64 * 64 * 4);
      expect(buf.mrData.length).toBe(64 * 64 * 4);

      let lowAlpha = 0;
      let highAlpha = 0;
      for (let i = 0; i < 64 * 64; i++) {
        const o = i * 4;
        const r = buf.albedoData[o] ?? 0;
        const g = buf.albedoData[o + 1] ?? 0;
        const b = buf.albedoData[o + 2] ?? 0;
        const a = buf.albedoData[o + 3] ?? 0;
        if (a < 50) {
          lowAlpha++;
          expect(r + g + b).toBeGreaterThan(20);
        }
        if (a > 200) highAlpha++;
        if (i % 13 === 0) {
          const rough = (buf.mrData[o + 1] ?? 0) / 255;
          const metal = buf.mrData[o + 2] ?? 0;
          expect(rough).toBeGreaterThanOrEqual(0.75);
          expect(rough).toBeLessThanOrEqual(0.96);
          expect(metal).toBe(0);
          const nx = ((buf.normalData[o] ?? 128) / 255) * 2 - 1;
          const ny = ((buf.normalData[o + 1] ?? 128) / 255) * 2 - 1;
          const nz = ((buf.normalData[o + 2] ?? 255) / 255) * 2 - 1;
          expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(0.06);
        }
      }
      expect(lowAlpha).toBeGreaterThan(100);
      expect(highAlpha).toBeGreaterThan(100);
    }
  });

  it('builds all 5 sculpted mountain archetypes and dual-backend vista shader extensions', () => {
    const archetypes: readonly MountainArchetype[] = [
      'fault-escarpment',
      'twin-peak',
      'terraced-mesa',
      'hogback-ridge',
      'horizon-range',
    ];
    for (let i = 0; i < archetypes.length; i++) {
      const arch = archetypes[i];
      if (!arch) continue;
      const prim = buildSculptedMountainPrimitive(arch, {
        radiusBottom: 24,
        radiusTop: 8,
        height: 90,
        seed: 1.5 + i * 2.1,
        isDire: i % 2 === 1,
        detail: i === 4 ? 'far' : 'near',
      });
      expect(prim.vertices.vertexCount).toBeGreaterThan(60);
      expect(prim.indices?.length ?? 0).toBeGreaterThan(120);
      const data = prim.vertices.data;
      expect(data.every((v) => Number.isFinite(v))).toBe(true);
    }

    const exts = [
      createMountainAtmoExtension('sw.ext.mountainAtmo', 'mid'),
      createCanyonCloudExtension(),
    ];
    for (const ext of exts) {
      expect(ext.uniforms.length).toBe(32);
      expect(ext.glsl?.fragmentHeader?.length ?? 0).toBeGreaterThan(20);
      expect(ext.glsl?.fragmentSurface?.length ?? 0).toBeGreaterThan(20);
      expect(ext.wgsl?.fragmentHeader?.length ?? 0).toBeGreaterThan(20);
      expect(ext.wgsl?.fragmentSurface?.length ?? 0).toBeGreaterThan(20);
    }
  });

  it('builds all 6 grounded road border modules and places zero modules on walkable cells', () => {
    const builders = [
      buildStraightBorderSegment('b.straight'),
      buildCornerBorderSegment('b.corner'),
      buildEndBorderSegment('b.end'),
      buildPillarBorderSegment('b.pillar'),
      buildBrokenBorderSegment('b.broken'),
      buildCliffEdgeRockModule('b.cliff'),
    ];
    for (const mesh of builders) {
      const prim = mesh.primitives[0];
      expect(prim).toBeDefined();
      if (!prim) continue;
      expect(prim.vertices.vertexCount).toBeGreaterThan(12);
      expect(prim.indices?.length ?? 0).toBeGreaterThan(12);
      expect(prim.vertices.data.every((v) => Number.isFinite(v))).toBe(true);
      const stride = prim.vertices.strideBytes / 4;
      let minY = Infinity;
      for (let i = 0; i < prim.vertices.vertexCount; i++) {
        const y = prim.vertices.data[i * stride + 1] ?? 0;
        if (y < minY) minY = y;
      }
      expect(minY).toBeLessThanOrEqual(-1.0);
    }

    const map = compileMap(ARENA_V1_BLUEPRINT);
    const renderer = new ForwardRenderer(new MockRenderBackend());
    const dummy = renderer.createCheckerTexture('t.brd', 8, 2);
    const texSet = { albedo: dummy, normal: dummy, mr: dummy };
    const borderSystem = new RoadBorderSystem(renderer, map, texSet, texSet, texSet);
    const placed = borderSystem.getPlacedModulePositions();
    expect(placed.length).toBeGreaterThan(60);
    for (const m of placed) {
      expect(map.isWalkable(m.x, m.z)).toBe(false);
    }
    expect(borderSystem.getInstancedBatches().length).toBeGreaterThanOrEqual(8);
    expect(borderSystem.getBrazierAnchors().length).toBeGreaterThanOrEqual(4);
    expect(borderSystem.getBannerAnchors().length).toBeGreaterThanOrEqual(2);
    renderer.dispose();
  });

  it('builds decoupled tactical brushes with 8 intact zones, 5 themes, and monotonic LOD', () => {
    const reed = buildTacticalReedBladeMesh('t.reed');
    const prim = reed.primitives[0];
    expect(prim).toBeDefined();
    if (prim) {
      expect(prim.vertices.vertexCount).toBe(22);
      expect(prim.indices?.length).toBe(54);
      expect(prim.vertices.data.every((v) => Number.isFinite(v))).toBe(true);
      const stride = prim.vertices.strideBytes / 4;
      for (let i = 0; i < prim.vertices.vertexCount; i++) {
        const ny = prim.vertices.data[i * stride + 4] ?? 0;
        expect(ny).toBeGreaterThan(0);
      }
    }

    const expectedThemes: readonly TacticalBrushThemeId[] = [
      'radiant-meadow',
      'dire-bramble',
      'river-reeds',
      'snow-tundra',
      'volcanic-ash',
    ];
    for (const id of expectedThemes) {
      expect(TACTICAL_BRUSH_THEMES[id]).toBeDefined();
      expect(TACTICAL_BRUSH_THEMES[id].minCoreHeight).toBeLessThan(
        TACTICAL_BRUSH_THEMES[id].maxCoreHeight,
      );
    }

    const map = compileMap(ARENA_V1_BLUEPRINT);
    expect(map.blueprint.brushPolygons.length).toBe(8);

    const renderer = new ForwardRenderer(new MockRenderBackend());
    const dummy = renderer.createCheckerTexture('t.brush', 8, 2);
    const texSet = { albedo: dummy, normal: dummy, mr: dummy };
    const perf = new TacticalBrushVisualSystem(renderer, map, 'performance', texSet, texSet);
    const bal = new TacticalBrushVisualSystem(renderer, map, 'balanced', texSet, texSet);
    const qual = new TacticalBrushVisualSystem(renderer, map, 'quality', texSet, texSet);

    expect(perf.getTotalBladeCount()).toBeGreaterThan(0);
    expect(perf.getTotalBladeCount()).toBeLessThan(bal.getTotalBladeCount());
    expect(bal.getTotalBladeCount()).toBeLessThan(qual.getTotalBladeCount());
    expect(bal.getTotalBladeCount()).toBeGreaterThan(5000);
    expect(bal.getSkirtInstancedBatches().length).toBeGreaterThanOrEqual(1);
    renderer.dispose();
  });

  it('defines V2 scale standards, Dire botanical suite, XS/S ground cover, 4-layer clouds & physical waterfall', () => {
    expect(ASSET_SCALE_STANDARDS.length).toBe(6);
    expect(ASSET_SCALE_STANDARDS.some((s) => s.tier === 'M' && s.domain === 'gameplay')).toBe(true);
    expect(GROUND_COVER_ASSET_LIBRARY.length).toBe(4);
    expect(DIRE_VEGETATION_ASSET_LIBRARY.length).toBe(6);

    const direTrees = [
      buildDireCrimsonTreeMesh('d.crimson'),
      buildDireCharredTreeMesh('d.charred'),
    ];
    for (const t of direTrees) {
      expect(t.trunk.primitives[0]?.vertices.vertexCount ?? 0).toBeGreaterThan(20);
      expect(t.canopy.primitives[0]?.vertices.vertexCount ?? 0).toBeGreaterThan(20);
    }
    expect(
      buildDireDarkShrubMesh('d.darkShrub').primitives[0]?.vertices.vertexCount ?? 0,
    ).toBeGreaterThan(20);
    expect(
      buildDireThornBushMesh('d.thornBush').primitives[0]?.vertices.vertexCount ?? 0,
    ).toBeGreaterThan(20);

    const direStyles: readonly DireLeafCardStyle[] = ['dire-crimson-canopy', 'dire-dark-shrub'];
    for (const style of direStyles) {
      const buf = generateDireBotanicalCardBuffers(style, 64);
      expect(buf.albedoData.length).toBe(64 * 64 * 4);
      let lowAlpha = 0;
      let highAlpha = 0;
      for (let i = 0; i < 64 * 64; i++) {
        const o = i * 4;
        const a = buf.albedoData[o + 3] ?? 0;
        if (a < 50) {
          lowAlpha++;
          expect(
            (buf.albedoData[o] ?? 0) + (buf.albedoData[o + 1] ?? 0) + (buf.albedoData[o + 2] ?? 0),
          ).toBeGreaterThan(20);
        }
        if (a > 200) highAlpha++;
        if (i % 17 === 0) {
          const rough = (buf.mrData[o + 1] ?? 0) / 255;
          expect(rough).toBeGreaterThanOrEqual(0.78);
          expect(rough).toBeLessThanOrEqual(0.95);
          const nx = ((buf.normalData[o] ?? 128) / 255) * 2 - 1;
          const ny = ((buf.normalData[o + 1] ?? 128) / 255) * 2 - 1;
          const nz = ((buf.normalData[o + 2] ?? 255) / 255) * 2 - 1;
          expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(0.06);
        }
      }
      expect(lowAlpha).toBeGreaterThan(100);
      expect(highAlpha).toBeGreaterThan(100);
    }

    const gcBlade = buildGroundCoverBladeMesh('t.gcBlade');
    const gp = gcBlade.primitives[0];
    expect(gp).toBeDefined();
    if (gp) {
      expect(gp.vertices.vertexCount).toBe(14);
      expect(gp.indices?.length).toBe(30);
      const stride = gp.vertices.strideBytes / 4;
      for (let i = 0; i < gp.vertices.vertexCount; i++) {
        expect(gp.vertices.data[i * stride + 4] ?? 0).toBeGreaterThan(0);
      }
    }

    const map = compileMap(ARENA_V1_BLUEPRINT);
    const renderer = new ForwardRenderer(new MockRenderBackend());
    const dummy = renderer.createCheckerTexture('t.v2', 8, 2);
    const texSet = { albedo: dummy, normal: dummy, mr: dummy };
    const gc = new GroundCoverSystem(renderer, map, 'balanced', {
      mossTex: texSet,
      broadleafTex: texSet,
      wildflowerTex: texSet,
      volcanicTex: texSet,
    });
    const gcStats = gc.getPlacementStats();
    expect(gcStats.xsBladeCount).toBeGreaterThan(100);
    expect(gcStats.sBladeCount).toBeGreaterThan(100);
    expect(gcStats.mossCount).toBeGreaterThan(10);
    expect(gcStats.centerLaneViolations).toBe(0);
    expect(gc.getInstancedBatches().length).toBe(4);

    const wfExt = createWaterfallFlowExtension();
    expect(wfExt.glsl?.fragmentHeader?.length ?? 0).toBeGreaterThan(20);
    expect(wfExt.wgsl?.fragmentSurface?.length ?? 0).toBeGreaterThan(20);
    const wf = new WaterfallSystem(renderer, map, texSet);
    expect(wf.getPrewarmItems().length).toBe(4);
    expect(wf.getSplashAnchors().some((a) => a.kind === 'spray')).toBe(true);
    expect(wf.getSplashAnchors().some((a) => a.kind === 'mist')).toBe(true);

    const clouds = new CanyonCloudSystem(renderer);
    const cloudSubs: Parameters<CanyonCloudSystem['appendSubmissions']>[0] = [];
    clouds.appendSubmissions(cloudSubs);
    expect(cloudSubs.length).toBe(4);

    const mtnExt = createMountainAtmoExtension('sw.ext.testLava', 'mid');
    expect(mtnExt.glsl?.fragmentSurface).toContain('u_ext[4]');
    expect(mtnExt.wgsl?.fragmentSurface).toContain('u_ext[4]');
    renderer.dispose();
  });

  it('decouples GameplayBrushVolume, sculpts 3 organic brush blades, crimson accents & rounded terrain boundaries', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const volumes = createGameplayBrushVolumes(ARENA_V1_BLUEPRINT);
    expect(volumes.length).toBe(8);
    expect(map.brushVolumes.length).toBe(8);
    for (const v of volumes) {
      expect(v.blocksVision).toBe(true);
      expect(v.concealsUnits).toBe(true);
      expect(v.blocksMovement).toBe(false);
      expect(findBrushVolumeAt(volumes, v.bounds.centerX, v.bounds.centerZ)?.id).toBe(v.id);
      expect(map.getBrushAt(v.bounds.centerX, v.bounds.centerZ)?.id).toBe(v.id);
    }
    expect(findBrushVolumeAt(volumes, 0, 0)).toBeNull();

    const expectedProfiles: readonly BrushVisualProfileId[] = [
      'forest-meadow',
      'riverbank-reeds',
      'volcanic-thorns',
      'frost-tundra',
      'ash-bramble',
    ];
    for (const id of expectedProfiles) {
      const p = BRUSH_VISUAL_PROFILES[id];
      expect(p).toBeDefined();
      expect(p.broadLayer.minHeight).toBeLessThan(p.broadLayer.maxHeight);
      expect(p.fillerLayer.minHeight).toBeLessThan(p.fillerLayer.maxHeight);
    }

    const broad = buildBroadArchingLeafMesh('t.broad');
    const filler = buildCurvedFillerBladeMesh('t.filler');
    const plume = buildPlumeReedBladeMesh('t.plume');
    const assertBlade = (mesh: typeof broad, minMaxZ: number): void => {
      const p = mesh.primitives[0];
      expect(p).toBeDefined();
      if (!p) return;
      const stride = p.vertices.strideBytes / 4;
      let maxZ = -Infinity;
      for (let i = 0; i < p.vertices.vertexCount; i++) {
        const z = p.vertices.data[i * stride + 2] ?? 0;
        const ny = p.vertices.data[i * stride + 4] ?? 0;
        expect(Number.isFinite(z)).toBe(true);
        expect(ny).toBeGreaterThan(0);
        if (z > maxZ) maxZ = z;
      }
      expect(maxZ).toBeGreaterThanOrEqual(minMaxZ);
    };
    assertBlade(broad, 0.7);
    assertBlade(filler, 0.45);
    assertBlade(plume, 0.5);

    const crimson = generateBotanicalLeafCardBuffers('crimson-accent-sprig', 64);
    expect(crimson.albedoData.length).toBe(64 * 64 * 4);
    let cLow = 0;
    let cHigh = 0;
    for (let i = 0; i < 64 * 64; i++) {
      const o = i * 4;
      const a = crimson.albedoData[o + 3] ?? 0;
      if (a < 50) {
        cLow++;
        expect(
          (crimson.albedoData[o] ?? 0) +
            (crimson.albedoData[o + 1] ?? 0) +
            (crimson.albedoData[o + 2] ?? 0),
        ).toBeGreaterThan(20);
      }
      if (a > 200) cHigh++;
      if (i % 19 === 0) {
        const rough = (crimson.mrData[o + 1] ?? 0) / 255;
        expect(rough).toBeGreaterThanOrEqual(0.78);
        expect(rough).toBeLessThanOrEqual(0.95);
        const nx = ((crimson.normalData[o] ?? 128) / 255) * 2 - 1;
        const ny = ((crimson.normalData[o + 1] ?? 128) / 255) * 2 - 1;
        const nz = ((crimson.normalData[o + 2] ?? 255) / 255) * 2 - 1;
        expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(0.06);
      }
    }
    expect(cLow).toBeGreaterThan(100);
    expect(cHigh).toBeGreaterThan(100);

    expect(
      buildCliffOverhangFoliageMesh('t.ovh').primitives[0]?.vertices.vertexCount ?? 0,
    ).toBeGreaterThan(30);
    expect(
      buildPebbleClusterMesh('t.peb').primitives[0]?.vertices.vertexCount ?? 0,
    ).toBeGreaterThan(20);
    expect(buildFallenLeafScatterMesh('t.leaf').primitives[0]?.vertices.vertexCount ?? 0).toBe(24);

    const renderer = new ForwardRenderer(new MockRenderBackend());
    const dummy = renderer.createCheckerTexture('t.tb', 8, 2);
    const texSet = { albedo: dummy, normal: dummy, mr: dummy };

    const tb = new TerrainBoundarySystem(
      renderer,
      map,
      'balanced',
      texSet,
      texSet,
      texSet,
      texSet,
      texSet,
      [],
    );
    const tbStats = tb.getStats();
    expect(tbStats.boulderCount).toBeGreaterThan(20);
    expect(tbStats.overhangCount).toBeGreaterThan(15);
    expect(tbStats.riverCobbleCount).toBeGreaterThan(20);
    expect(tbStats.walkableViolations).toBe(0);
    const tbBatches = tb.getInstancedBatches();
    expect(tbBatches.length).toBeGreaterThanOrEqual(5);
    for (const b of tbBatches) {
      expect(b.castShadow).toBe(false);
    }

    const gcFull = new GroundCoverSystem(renderer, map, 'balanced', {
      mossTex: texSet,
      broadleafTex: texSet,
      wildflowerTex: texSet,
      volcanicTex: texSet,
      pebbleTex: texSet,
      fallenLeafTex: texSet,
    });
    const gcFullStats = gcFull.getPlacementStats();
    expect(gcFull.getInstancedBatches().length).toBe(6);
    expect(gcFullStats.pebbleCount).toBeGreaterThan(20);
    expect(gcFullStats.fallenLeafCount).toBeGreaterThan(20);
    expect(gcFullStats.centerLaneViolations).toBe(0);

    const brushFull = new TacticalBrushVisualSystem(
      renderer,
      map,
      'balanced',
      texSet,
      texSet,
      undefined,
      texSet,
      texSet,
      texSet,
    );
    expect(brushFull.getTotalBladeCount()).toBeGreaterThan(5000);
    expect(brushFull.getSkirtInstancedBatches().length).toBeGreaterThanOrEqual(4);
    renderer.dispose();
  });

  it('builds V3 VolcanicLavaSystem, warm-calibrated flagstones, and grounded non-center viaduct spans', () => {
    const ext = createVolcanicLavaFlowExtension();
    expect(ext.glsl?.fragmentSurface).toContain('u_ext[0]');
    expect(ext.glsl?.fragmentSurface).toContain('u_ext[1]');
    expect(ext.glsl?.fragmentSurface).toContain('u_ext[2]');
    expect(ext.wgsl?.fragmentSurface).toContain('u_ext[0]');
    expect(ext.wgsl?.fragmentSurface).toContain('u_ext[1]');
    expect(ext.wgsl?.fragmentSurface).toContain('u_ext[2]');

    const renderer = new ForwardRenderer(new MockRenderBackend());
    const dummy = renderer.createCheckerTexture('t.v3', 8, 2);
    const texSet = { albedo: dummy, normal: dummy, mr: dummy };
    const lava = new VolcanicLavaSystem(renderer, texSet);
    const stats = lava.getStats();
    expect(stats.flowCount).toBeGreaterThanOrEqual(6);
    expect(stats.crustPartCount).toBeGreaterThanOrEqual(12);
    expect(stats.vfxAnchorCount).toBeGreaterThanOrEqual(12);
    const subs: Parameters<VolcanicLavaSystem['appendSubmissions']>[0] = [];
    lava.update(1.5, 0.2, 0.4, { x: 0, y: 32, z: 32 });
    lava.appendSubmissions(subs);
    expect(subs.length).toBe(2);
    expect(lava.getPrewarmItems().length).toBe(2);
    for (const s of subs) {
      expect(s.castShadow).toBe(false);
    }

    // Center-river clipping span_c must remain removed and all spans grounded outside |x| >= 40
    expect(ARENA_V1_VISTA.deepSpans.length).toBeGreaterThanOrEqual(3);
    for (const span of ARENA_V1_VISTA.deepSpans) {
      expect(Math.abs(span.x)).toBeGreaterThanOrEqual(40);
    }

    // Damp-patch roughness variation on refined warm flagstones stays within physical PBR range
    const s: GroundSurfaceSample = { r: 0, g: 0, b: 0, roughness: 0, height: 0 };
    let minR = 1;
    let maxR = 0;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        sampleAncientAshlarFlagstone((x + 0.5) / 32, (y + 0.5) / 32, s);
        expect(s.roughness).toBeGreaterThanOrEqual(0.56);
        expect(s.roughness).toBeLessThanOrEqual(0.96);
        minR = Math.min(minR, s.roughness);
        maxR = Math.max(maxR, s.roughness);
      }
    }
    expect(maxR - minR).toBeGreaterThan(0.15);
    renderer.dispose();
  });
});
