import { createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { SeededRandom, clamp, lerp } from '@ure/math';
import {
  type DayNightAtmosphereSample,
  type ForwardRenderer,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  Material,
  type PointLightData,
  type SpotLightData,
  type TextureHandle,
  applyDayNightToEnvironment,
  createColorGradingLutDesc,
  createFoliageWindParams,
  createPointLight,
  createProceduralPbrTextures,
  createSpotLight,
  createStylizedMaterialParams,
  createSubsurfaceParams,
  evaluateDayNightCycle,
  packMeshInstanceTRS,
} from '@ure/renderer-core';
import type { ArenaMapData, ArenaObstacle } from './arena-map';

interface LanternEntry {
  readonly light: PointLightData;
  readonly baseIntensity: number;
  readonly phase: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly isRadiant: boolean;
}

interface SpotEntry {
  readonly light: SpotLightData;
  readonly baseIntensity: number;
}

/**
 * Phase 8 (ADR-0026) World Atmosphere, 32-Light UBO Lanterns/SpotLights, Dual-LUT Day/Night Cycle,
 * and Generic GPU Instanced Mesh Groves (72 swaying trees + 48 rocks + 14 glowing lanterns = 4 DCs)
 * for `apps/examples/elevation-arena` (port 4174).
 */
export class ArenaWorldAtmosphereController {
  public readonly instancedBatches: InstancedMeshBatch[] = [];
  /** Vision & walkability obstacles for all GPU-instanced forest trees and tall cliff boulders. */
  public readonly obstacles: ArenaObstacle[] = [];
  public timeOfDay = 0.5; // 0.50 = Radiant High Noon, 0.76 = Golden Dusk, 0.02 = Moonlight Night
  public autoCycle = false;
  public lutEnabled = true;

  private readonly renderer: ForwardRenderer;
  private readonly lutDay: TextureHandle;
  private readonly lutDusk: TextureHandle;
  private readonly lutNight: TextureHandle;
  private readonly lanterns: LanternEntry[] = [];
  private readonly spotlights: SpotEntry[] = [];
  private readonly lanternGlowMat: Material;
  private lastSample: DayNightAtmosphereSample;
  private lastSunAzimuthDeg = 54;
  private lastGiNightBucket = -1;
  private simTime = 0;

  public constructor(
    map: ArenaMapData,
    renderer: ForwardRenderer,
    materials: Map<string, Material>,
  ) {
    this.renderer = renderer;

    // 1. Upload 3 built-in 16^3 (256x16) 3D Color Grading LUT strips for zero-upload GPU Day/Dusk/Night crossfade
    this.lutDay = renderer.uploadTexture(createColorGradingLutDesc('arena:lut-day', 'dota-day'));
    this.lutDusk = renderer.uploadTexture(createColorGradingLutDesc('arena:lut-dusk', 'dota-dusk'));
    this.lutNight = renderer.uploadTexture(
      createColorGradingLutDesc('arena:lut-night', 'dota-night'),
    );

    // 2. Configure subtle global wind field driving all 72 GPU-instanced swaying trees
    const wind = renderer.environment.wind;
    wind.enabled = true;
    wind.speed = 3.2;
    wind.gustStrength = 0.42;
    wind.gustFrequency = 0.72;

    // 3. Build Procedural PBR Materials & Meshes for Generic GPU Instanced Batches
    const barkSet = createProceduralPbrTextures('arena:inst-bark', 'weathered-wood', 128);
    const foliageSet = createProceduralPbrTextures('arena:inst-foliage', 'moss-grass', 128);
    const rockSet = createProceduralPbrTextures('arena:inst-rock', 'cliff-rock', 128);
    const bronzeSet = createProceduralPbrTextures('arena:inst-bronze', 'oxidized-bronze', 128);

    const trunkMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 0.2,
        radiusBottom: 0.34,
        height: 1.65,
        radialSegments: 7,
        id: 'arena:inst-trunk-mesh',
      }),
    );
    const crownMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.96,
        widthSegments: 10,
        heightSegments: 8,
        id: 'arena:inst-crown-mesh',
      }),
    );
    const rockMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.56,
        widthSegments: 8,
        heightSegments: 6,
        id: 'arena:inst-rock-mesh',
      }),
    );
    const lanternPostMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 0.08,
        radiusBottom: 0.13,
        height: 1.6,
        radialSegments: 6,
        id: 'arena:inst-lantern-post',
      }),
    );
    const lanternGemMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.2,
        widthSegments: 8,
        heightSegments: 6,
        id: 'arena:inst-lantern-gem',
      }),
    );

    const instTrunkMat = new Material({
      id: 'mat:arena-inst-trunk',
      shadingModel: 'pbr',
      baseColor: { r: 0.82, g: 0.74, b: 0.66, a: 1 },
      baseColorTexture: renderer.uploadTexture(barkSet.albedo),
      normalTexture: renderer.uploadTexture(barkSet.normal),
      normalScale: 1.35,
      metallicRoughnessTexture: renderer.uploadTexture(barkSet.metallicRoughness),
      metallic: 0.0,
      roughness: 0.92,
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.12,
        branchStrength: 0.05,
        flutterStrength: 0.0,
        treeHeight: 3.4,
      }),
      stylized: createStylizedMaterialParams({
        triplanarScale: 0.75,
        gradientStrength: 0.52,
        gradientMinY: -0.82,
        gradientMaxY: 0.82,
        gradientBottomColor: { r: 0.52, g: 0.5, b: 0.48, a: 1 },
        gradientTopColor: { r: 1.1, g: 1.05, b: 0.98, a: 1 },
      }),
      castShadow: true,
      receiveShadow: true,
    });

    const instCrownMat = new Material({
      id: 'mat:arena-inst-crown',
      shadingModel: 'pbr',
      baseColor: { r: 0.56, g: 0.78, b: 0.52, a: 1 },
      baseColorTexture: renderer.uploadTexture(foliageSet.albedo),
      normalTexture: renderer.uploadTexture(foliageSet.normal),
      normalScale: 1.45,
      metallic: 0.0,
      roughness: 0.88,
      subsurface: createSubsurfaceParams({
        strength: 0.36,
        color: { r: 0.4, g: 0.82, b: 0.26, a: 1 },
        power: 3.2,
        distortion: 0.42,
      }),
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.18,
        branchStrength: 0.16,
        flutterStrength: 0.06,
        treeHeight: 3.4,
      }),
      stylized: createStylizedMaterialParams({
        triplanarScale: 0.9,
        gradientStrength: 0.68,
        gradientMinY: -0.96,
        gradientMaxY: 0.96,
        gradientBottomColor: { r: 0.44, g: 0.52, b: 0.54, a: 1 },
        gradientTopColor: { r: 1.14, g: 1.12, b: 0.9, a: 1 },
        rimColor: { r: 0.42, g: 0.78, b: 0.44, a: 1 },
        rimIntensity: 0.24,
        rimPower: 3.3,
        rimSkyBias: 0.8,
      }),
      castShadow: true,
      receiveShadow: true,
    });

    const instRockMat = new Material({
      id: 'mat:arena-inst-rock',
      shadingModel: 'pbr',
      baseColor: { r: 0.86, g: 0.88, b: 0.9, a: 1 },
      baseColorTexture: renderer.uploadTexture(rockSet.albedo),
      normalTexture: renderer.uploadTexture(rockSet.normal),
      normalScale: 1.4,
      metallicRoughnessTexture: renderer.uploadTexture(rockSet.metallicRoughness),
      metallic: 0.04,
      roughness: 0.88,
      stylized: createStylizedMaterialParams({
        triplanarScale: 0.72,
        gradientStrength: 0.55,
        gradientMinY: -0.56,
        gradientMaxY: 0.56,
        gradientBottomColor: { r: 0.5, g: 0.56, b: 0.54, a: 1 },
        gradientTopColor: { r: 1.12, g: 1.12, b: 1.06, a: 1 },
      }),
      castShadow: true,
      receiveShadow: true,
    });

    const instPostMat = new Material({
      id: 'mat:arena-inst-lantern-post',
      shadingModel: 'pbr',
      baseColor: { r: 0.88, g: 0.8, b: 0.64, a: 1 },
      baseColorTexture: renderer.uploadTexture(bronzeSet.albedo),
      normalTexture: renderer.uploadTexture(bronzeSet.normal),
      normalScale: 1.2,
      metallicRoughnessTexture: renderer.uploadTexture(bronzeSet.metallicRoughness),
      metallic: 0.72,
      roughness: 0.42,
      castShadow: true,
      receiveShadow: true,
    });

    this.lanternGlowMat = new Material({
      id: 'mat:arena-inst-lantern-gem',
      shadingModel: 'pbr',
      baseColor: { r: 1.0, g: 0.96, b: 0.88, a: 1 },
      emissiveColor: { r: 1.6, g: 1.25, b: 0.75, a: 1 },
      metallic: 0.1,
      roughness: 0.22,
      castShadow: false,
      receiveShadow: false,
    });

    materials.set(instTrunkMat.id, instTrunkMat);
    materials.set(instCrownMat.id, instCrownMat);
    materials.set(instRockMat.id, instRockMat);
    materials.set(instPostMat.id, instPostMat);
    materials.set(this.lanternGlowMat.id, this.lanternGlowMat);

    // 4. Deterministically place playable Dota 2 Tactical Juke Tree Groves + 72 Perimeter Forest Trees & 48 Boulders
    const rng = new SeededRandom(202608);
    const treeCoords: { x: number; y: number; z: number; s: number; yaw: number; dire: number }[] =
      [];

    // Hand-curated playable high-ground & riverbank juke groves (clear walkways between trunks for dynamic tree-line vision!)
    const tacticalGroveSeeds: readonly [number, number, number][] = [
      // Dire NE high-ground grove pocket (flanking plaza & pillar)
      [10.2, -5.8, 1.05],
      [11.6, -7.2, 1.12],
      [6.4, -10.5, 1.08],
      [11.0, -3.2, 0.98],
      // Radiant SW high-ground grove pocket (mirror)
      [-10.2, 5.8, 1.05],
      [-11.6, 7.2, 1.12],
      [-6.4, 10.5, 1.08],
      [-11.0, 3.2, 0.98],
      // Riverbank side-grove juke trees flanking the mid-river corridor
      [-6.4, -6.4, 1.04],
      [-4.8, -8.0, 0.96],
      [6.4, 6.4, 1.04],
      [4.8, 8.0, 0.96],
    ];
    for (const [gx, gz, sc] of tacticalGroveSeeds) {
      const sDiag = (gx - gz) * Math.SQRT1_2;
      treeCoords.push({
        x: gx,
        y: map.heightmap.getHeightAt(gx, gz),
        z: gz,
        s: sc,
        yaw: rng.nextRange(0, Math.PI * 2),
        dire: clamp((sDiag + 2.5) / 5.0, 0, 1),
      });
    }

    for (let attempt = 0; attempt < 460 && treeCoords.length < 84; attempt++) {
      const side = attempt % 4;
      let wx = 0;
      let wz = 0;
      if (side === 0) {
        wx = rng.nextRange(-16.4, 16.4);
        wz = rng.nextRange(-16.6, -12.4);
      } else if (side === 1) {
        wx = rng.nextRange(-16.4, 16.4);
        wz = rng.nextRange(12.4, 16.6);
      } else if (side === 2) {
        wx = rng.nextRange(-16.6, -12.4);
        wz = rng.nextRange(-13.5, 13.5);
      } else {
        wx = rng.nextRange(12.4, 16.6);
        wz = rng.nextRange(-13.5, 13.5);
      }
      // Avoid river channel (|x - z| * 0.707 < 3.8) and mid-ramp axes
      const sDiag = (wx - wz) * Math.SQRT1_2;
      if (Math.abs(sDiag) < 3.8) continue;
      let tooClose = false;
      for (const prev of treeCoords) {
        if (Math.hypot(prev.x - wx, prev.z - wz) < 1.95) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      const gy = map.heightmap.getHeightAt(wx, wz);
      treeCoords.push({
        x: wx,
        y: gy,
        z: wz,
        s: rng.nextRange(0.84, 1.28),
        yaw: rng.nextRange(0, Math.PI * 2),
        dire: clamp((sDiag + 2.5) / 5.0, 0, 1),
      });
    }

    // Register every forest tree as a vision occluder + juke-friendly trunk collision obstacle
    for (let i = 0; i < treeCoords.length; i++) {
      const t = treeCoords[i];
      if (!t) continue;
      this.obstacles.push({
        id: `obs:grove-tree-${i}`,
        kind: 'tree',
        x: t.x,
        z: t.z,
        radius: 0.64 * t.s,
        walkRadius: 0.44 * t.s,
        height: 3.35 * t.s,
      });
    }

    const trunkBuf = new Float32Array(treeCoords.length * MESH_INSTANCE_FLOATS);
    const crownBuf = new Float32Array(treeCoords.length * MESH_INSTANCE_FLOATS);
    for (let i = 0; i < treeCoords.length; i++) {
      const t = treeCoords[i];
      if (!t) continue;
      packMeshInstanceTRS(
        trunkBuf,
        i,
        { x: t.x, y: t.y + 0.72 * t.s, z: t.z },
        t.yaw,
        t.s,
        t.s,
        t.s,
      );
      // Warm sunlit emerald/amber canopy tint on Radiant side vs cool pine/spruce on Dire side
      const jitter = rng.nextRange(-0.08, 0.08);
      const tint = {
        r: clamp(lerp(1.04, 0.76, t.dire) + jitter, 0.55, 1.2),
        g: clamp(lerp(1.06, 0.92, t.dire) + jitter * 0.6, 0.65, 1.2),
        b: clamp(lerp(0.84, 1.06, t.dire) + jitter * 0.5, 0.65, 1.2),
        a: 1,
      };
      packMeshInstanceTRS(
        crownBuf,
        i,
        { x: t.x, y: t.y + 2.15 * t.s, z: t.z },
        t.yaw,
        1.08 * t.s,
        1.18 * t.s,
        1.08 * t.s,
        tint,
      );
    }

    const rockCoords: {
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      yaw: number;
      tone: number;
    }[] = [];
    for (let attempt = 0; attempt < 300 && rockCoords.length < 48; attempt++) {
      const wx = rng.nextRange(-15.8, 15.8);
      const wz = rng.nextRange(-15.8, 15.8);
      const sDiag = Math.abs((wx - wz) * Math.SQRT1_2);
      const uDiag = Math.abs((wx + wz) * Math.SQRT1_2);
      // Place boulders near river edges, cliff skirts, and outer border while keeping ramps clear
      const nearShore = sDiag > 2.6 && sDiag < 4.5 && uDiag > 2.5;
      const nearEdge = Math.max(Math.abs(wx), Math.abs(wz)) > 11.8 && sDiag > 3.2;
      if (!nearShore && !nearEdge) continue;
      if (map.isRampArea(wx, wz)) continue;
      const gy = map.heightmap.getHeightAt(wx, wz);
      rockCoords.push({
        x: wx,
        y: gy + 0.12,
        z: wz,
        sx: rng.nextRange(0.65, 1.35),
        sy: rng.nextRange(0.45, 0.88),
        sz: rng.nextRange(0.65, 1.3),
        yaw: rng.nextRange(0, Math.PI * 2),
        tone: rng.nextRange(0.82, 1.12),
      });
    }
    const rockBuf = new Float32Array(rockCoords.length * MESH_INSTANCE_FLOATS);
    for (let i = 0; i < rockCoords.length; i++) {
      const r = rockCoords[i];
      if (!r) continue;
      packMeshInstanceTRS(rockBuf, i, { x: r.x, y: r.y, z: r.z }, r.yaw, r.sx, r.sy, r.sz, {
        r: r.tone,
        g: r.tone * 1.02,
        b: r.tone * 1.04,
        a: 1,
      });
      // Register tall boulders as low-ground vision cover & collision obstacles
      if (r.sy >= 0.72 && Math.max(r.sx, r.sz) >= 0.9) {
        const rr = 0.44 * Math.max(r.sx, r.sz);
        this.obstacles.push({
          id: `obs:cliff-rock-${i}`,
          kind: 'pillar',
          x: r.x,
          z: r.z,
          radius: rr,
          walkRadius: rr * 0.85,
          height: 1.45 * r.sy,
        });
      }
    }

    // 5. Place 14 Glowing Temple Lanterns & 3 Dramatic SpotLights using the new 32-Light UBO!
    const lanternSpecs: readonly [number, number, boolean][] = [
      // Mid-ramp flanking braziers (Radiant SW = warm amber, Dire NE = arcane emerald-gold)
      [-4.2, 2.2, true],
      [-2.2, 4.2, true],
      [4.2, -2.2, false],
      [2.2, -4.2, false],
      // High-ground sanctum courtyard lanterns
      [-8.4, 5.2, true],
      [-5.2, 8.4, true],
      [-10.2, 10.2, true],
      [8.4, -5.2, false],
      [5.2, -8.4, false],
      [10.2, -10.2, false],
      // Riverbank trail torches flanking the central rune
      [-4.6, -2.8, true],
      [4.6, 2.8, false],
      [-2.8, -5.8, false],
      [2.8, 5.8, true],
    ];

    const postBuf = new Float32Array(lanternSpecs.length * MESH_INSTANCE_FLOATS);
    const gemBuf = new Float32Array(lanternSpecs.length * MESH_INSTANCE_FLOATS);

    for (let i = 0; i < lanternSpecs.length; i++) {
      const spec = lanternSpecs[i];
      if (!spec) continue;
      const [lx, lz, isRadiant] = spec;
      const gy = map.heightmap.getHeightAt(lx, lz);
      packMeshInstanceTRS(postBuf, i, { x: lx, y: gy + 0.78, z: lz }, i * 0.7, 1, 1, 1);

      const gemTint = isRadiant
        ? { r: 1.5, g: 1.0, b: 0.42, a: 1 }
        : { r: 0.46, g: 1.25, b: 1.35, a: 1 };
      packMeshInstanceTRS(gemBuf, i, { x: lx, y: gy + 1.68, z: lz }, 0, 1, 1.18, 1, gemTint);

      const lightColor = isRadiant
        ? { r: 1.0, g: 0.68, b: 0.28, a: 1 }
        : { r: 0.34, g: 0.88, b: 1.0, a: 1 };
      const light = createPointLight(
        { x: lx, y: gy + 1.95, z: lz },
        lightColor,
        4.2,
        10.5,
        `arena:lantern-${i}`,
      );
      renderer.environment.pointLights.push(light);
      this.lanterns.push({
        light,
        baseIntensity: 7.5,
        phase: i * 1.93,
        x: lx,
        y: gy + 1.95,
        z: lz,
        isRadiant,
      });
    }

    // 3 Dramatic SpotLights illuminating the Twin High-Ground Ward Portals & Central River Power Rune
    const spotSpecs: readonly [
      number,
      number,
      { r: number; g: number; b: number; a: number },
      number,
    ][] = [
      [-6.6, -2.4, { r: 0.32, g: 0.88, b: 1.0, a: 1 }, 14],
      [6.6, 2.4, { r: 0.88, g: 0.42, b: 1.0, a: 1 }, 14],
      [0.0, 0.0, { r: 0.48, g: 0.92, b: 1.0, a: 1 }, 11],
    ];
    for (let i = 0; i < spotSpecs.length; i++) {
      const sp = spotSpecs[i];
      if (!sp) continue;
      const [sx, sz, col, baseInt] = sp;
      const gy = map.heightmap.getHeightAt(sx, sz);
      const spot = createSpotLight(
        { x: sx, y: gy + 6.2, z: sz },
        { x: 0, y: -1, z: 0 },
        col,
        baseInt,
        11.5,
        0.24,
        0.54,
        `arena:spot-${i}`,
      );
      renderer.environment.spotLights.push(spot);
      this.spotlights.push({ light: spot, baseIntensity: baseInt });
    }

    this.instancedBatches.push(
      {
        id: 'arena:batch-tree-trunks',
        mesh: trunkMesh,
        material: instTrunkMat,
        instanceData: trunkBuf,
        instanceCount: treeCoords.length,
        castShadow: true,
        version: 1,
      },
      {
        id: 'arena:batch-tree-crowns',
        mesh: crownMesh,
        material: instCrownMat,
        instanceData: crownBuf,
        instanceCount: treeCoords.length,
        castShadow: true,
        version: 1,
      },
      {
        id: 'arena:batch-cliff-rocks',
        mesh: rockMesh,
        material: instRockMat,
        instanceData: rockBuf,
        instanceCount: rockCoords.length,
        castShadow: true,
        version: 1,
      },
      {
        id: 'arena:batch-lantern-posts',
        mesh: lanternPostMesh,
        material: instPostMat,
        instanceData: postBuf,
        instanceCount: lanternSpecs.length,
        castShadow: true,
        version: 1,
      },
      {
        id: 'arena:batch-lantern-gems',
        mesh: lanternGemMesh,
        material: this.lanternGlowMat,
        instanceData: gemBuf,
        instanceCount: lanternSpecs.length,
        castShadow: false,
        version: 1,
      },
    );

    this.lastSample = evaluateDayNightCycle(this.timeOfDay, this.lastSunAzimuthDeg);
    this.applyAtmosphere(this.lastSunAzimuthDeg);
  }

  public get currentSample(): DayNightAtmosphereSample {
    return this.lastSample;
  }

  public get totalInstancedProps(): number {
    let total = 0;
    for (const b of this.instancedBatches) total += b.instanceCount;
    return total;
  }

  public setSunAzimuth(deg: number): void {
    this.lastSunAzimuthDeg = deg;
    this.applyAtmosphere(deg);
  }

  public setTimeOfDay(t01: number): boolean {
    this.timeOfDay = ((t01 % 1) + 1) % 1;
    return this.applyAtmosphere(this.lastSunAzimuthDeg);
  }

  /** Step automatic Day/Night cycle, wind clock, and flickering lantern/spotlight intensities. Returns `true` when GI should rebake. */
  public update(dt: number): boolean {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.simTime += safeDt;
    this.renderer.environment.wind.time = this.simTime;

    let shouldRebakeGi = false;
    if (this.autoCycle) {
      // Smooth 48-second full Day -> Dusk -> Night -> Dawn showcase cycle
      this.timeOfDay = (this.timeOfDay + safeDt / 48) % 1;
      shouldRebakeGi = this.applyAtmosphere(this.lastSunAzimuthDeg);
    }

    const night = this.lastSample.nightFactor;
    const nightBoost = lerp(0.28, 1.85, night);
    for (let i = 0; i < this.lanterns.length; i++) {
      const l = this.lanterns[i];
      if (!l) continue;
      const flicker =
        1.0 +
        Math.sin(this.simTime * 6.4 + l.phase) * 0.08 +
        Math.sin(this.simTime * 13.7 + l.phase * 1.7) * 0.04;
      l.light.intensity = l.baseIntensity * nightBoost * flicker;
    }

    const spotBoost = lerp(0.35, 1.45, night);
    for (let i = 0; i < this.spotlights.length; i++) {
      const s = this.spotlights[i];
      if (!s) continue;
      s.light.intensity = s.baseIntensity * spotBoost;
    }

    // Brighten glowing lantern crystals into HDR Bloom as Dusk/Night settles in
    const gemGlow = lerp(0.85, 2.35, night);
    this.lanternGlowMat.emissiveColor.set(1.35 * gemGlow, 1.05 * gemGlow, 0.72 * gemGlow, 1);

    return shouldRebakeGi;
  }

  public applyAtmosphere(sunAzimuthDeg: number): boolean {
    this.lastSunAzimuthDeg = sunAzimuthDeg;
    const sample = evaluateDayNightCycle(this.timeOfDay, sunAzimuthDeg);
    this.lastSample = sample;
    applyDayNightToEnvironment(
      this.renderer.environment,
      sample,
      this.lutEnabled
        ? { day: this.lutDay, dusk: this.lutDusk, night: this.lutNight, intensity: 0.86 }
        : { day: null, dusk: null, night: null, intensity: 0 },
    );

    const bucket = Math.round(sample.nightFactor * 8);
    if (bucket !== this.lastGiNightBucket) {
      this.lastGiNightBucket = bucket;
      return true;
    }
    return false;
  }
}
