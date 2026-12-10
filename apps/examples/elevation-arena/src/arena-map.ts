import { createBoxGeometry, createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { type Frustum, Matrix4, type Vec3Like, Vector3, clamp, smoothstep } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureDesc,
  createParallaxParams,
  createSubsurfaceParams,
} from '@ure/renderer-core';
import type { Scene } from '@ure/scene';
import { Heightmap, Terrain } from '@ure/terrain';
import {
  type WaterBodyInteraction,
  type WaterDisturbanceResult,
  WaterRippleField,
  WaterSurface,
  createWaterGridMesh,
} from '@ure/water';
import {
  ARENA_POM_UV_SCALE,
  DEFAULT_ARENA_POM_SCALE,
  buildArenaParallaxHeightTexture,
  sampleArenaGroundRelief,
} from './arena-parallax';
import { DOTA2_MOBA_PRESET } from './moba-water-preset';

export interface ArenaObstacle {
  readonly id: string;
  readonly kind: 'pillar' | 'tree';
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
}

export interface ArenaMapData {
  readonly heightmap: Heightmap;
  readonly terrain: Terrain;
  readonly terrainMaterial: Material;
  readonly obstacles: readonly ArenaObstacle[];
  readonly worldSize: number;
  readonly riverWaterY: number;
  readonly waterMaterial: Material;
  readonly waterSurface: WaterSurface;
  readonly rippleField: WaterRippleField;
  readonly updateWater: (
    dt: number,
    time: number,
    heroPos: Vec3Like,
  ) => WaterDisturbanceResult | null;
  readonly interactWater: (body: WaterBodyInteraction) => WaterDisturbanceResult | null;
  readonly isRampArea: (x: number, z: number) => boolean;
  readonly extraHeightAt: (x: number, z: number) => number;
  readonly isWalkable: (x: number, z: number) => boolean;
  readonly classifyElevation: (y: number) => string;
  readonly appendTerrainSubmissions: (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ) => void;
}

const SQRT1_2 = Math.SQRT1_2;

/** Evaluate signed diagonal coordinates: `s` perpendicular to river (NE +, SW -), `u` along river. */
function riverCoords(x: number, z: number): { readonly s: number; readonly u: number } {
  return {
    s: (x - z) * SQRT1_2,
    u: (x + z) * SQRT1_2,
  };
}

function rampFactorAt(s: number, u: number): number {
  const absS = Math.abs(s);
  if (absS < 3.6 || absS > 11.4) return 0;

  const midRamp = 1 - smoothstep(1.75, 2.55, Math.abs(u));
  const flankU = s >= 0 ? -7.4 : 7.4;
  const flankRamp = 1 - smoothstep(1.45, 2.15, Math.abs(u - flankU));
  return Math.max(midRamp, flankRamp);
}

function evaluateTerracedHeight(x: number, z: number): number {
  const { s, u } = riverCoords(x, z);
  const absS = Math.abs(s);

  // Tier 0 (River = 0.0) -> Tier 1 (Low-ground = 0.90) -> Tier 2 (High-ground = 2.65)
  const lowGround = smoothstep(2.7, 4.1, absS) * 0.9;
  const cliffRise = smoothstep(7.7, 8.95, absS) * 1.75;
  const rampRise = smoothstep(4.5, 10.6, absS) * 1.75;
  const rampMask = rampFactorAt(s, u);
  let h = lowGround + cliffRise * (1 - rampMask) + rampRise * rampMask;

  // Two high-ground warding shrines flanking the river banks
  const wardCliffs: readonly [number, number][] = [
    [-6.6, -2.4],
    [6.6, 2.4],
  ];
  for (const [cx, cz] of wardCliffs) {
    const d = Math.hypot(x - cx, z - cz);
    const pillarTop = (1 - smoothstep(1.55, 2.45, d)) * 2.55;
    if (pillarTop > h) h = pillarTop;
  }

  // Gentle border ridge enclosing the 36m x 36m arena
  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  h += smoothstep(15.2, 18.0, edgeDist) * 1.6;

  const micro = (Math.sin(x * 0.45) * Math.cos(z * 0.45) + Math.sin((x + z) * 0.31)) * 0.035;
  return Math.max(0, h + micro * (1 - rampMask * 0.8));
}

function buildTerracedSplatTexture(heightmap: Heightmap): TextureDesc {
  const size = 1024;
  const data = new Uint8Array(size * size * 4);
  const normal = new Vector3();

  for (let py = 0; py < size; py++) {
    const vNorm = (py + 0.5) / size;
    const wz = heightmap.originZ + vNorm * heightmap.worldDepth;
    for (let px = 0; px < size; px++) {
      const uNorm = (px + 0.5) / size;
      const wx = heightmap.originX + uNorm * heightmap.worldWidth;
      const h = heightmap.getHeightAt(wx, wz);
      heightmap.getNormalAt(wx, wz, normal);
      const { s, u } = riverCoords(wx, wz);
      const ramp = rampFactorAt(s, u);
      const relief = sampleArenaGroundRelief(
        uNorm * ARENA_POM_UV_SCALE,
        vNorm * ARENA_POM_UV_SCALE,
      );

      const grain = Math.sin(wx * 2.9 + wz * 1.7) * 0.5 + Math.cos(wx * 5.3 - wz * 4.1) * 0.5;
      const pebbleGrain =
        Math.sin(wx * 7.1 - wz * 5.8) * 0.5 + Math.cos(wx * 11.4 + wz * 8.9) * 0.5;

      // Muted olive-slate riverbed silt & cobble pebbles aligned with POM height relief
      let r = 44 + pebbleGrain * 6 + grain * 4 + relief.slabTone * 5 - relief.mortar * 12;
      let g = 62 + pebbleGrain * 7 + grain * 4 + relief.slabTone * 6 - relief.mortar * 14;
      let b = 60 + pebbleGrain * 5 + grain * 3 + relief.slabTone * 5 - relief.mortar * 12;

      const grassT = smoothstep(0.28, 0.72, h);
      const direTint = smoothstep(-2.0, 2.5, s);
      // Moss-laced stone seams on low-ground lanes blend seamlessly with POM relief depth
      const meadowR =
        72 +
        (1 - direTint) * 20 -
        direTint * 8 +
        grain * 5 +
        relief.slabTone * 7 -
        relief.mortar * 16;
      const meadowG =
        128 +
        (1 - direTint) * 20 -
        direTint * 18 +
        grain * 6 +
        relief.slabTone * 6 -
        relief.mortar * 10;
      const meadowB = 76 + direTint * 24 + grain * 4 + relief.slabTone * 5 - relief.mortar * 14;

      r = r + (meadowR - r) * grassT;
      g = g + (meadowG - g) * grassT;
      b = b + (meadowB - b) * grassT;

      // Damp darkened shoreline earth margin around riverWaterY (0.28m) for seamless land-water grounding
      const dampShore = smoothstep(0.14, 0.32, h) * (1 - smoothstep(0.38, 0.78, h));
      const dampFactor = 1 - dampShore * 0.34;
      r *= dampFactor;
      g *= dampFactor * (1 - dampShore * 0.04);
      b *= dampFactor * (1 - dampShore * 0.02);

      const highT = smoothstep(2.05, 2.52, h);
      const stoneVar = relief.slabTone * 11;
      const mortarDark = relief.mortar * 44;
      const highR = 178 - direTint * 48 + stoneVar - mortarDark + grain * 4;
      const highG = 166 - direTint * 34 + stoneVar - mortarDark * 0.92 + grain * 4;
      const highB = 134 + direTint * 18 + stoneVar * 0.8 - mortarDark * 0.85 + grain * 4;
      r = r + (highR - r) * highT;
      g = g + (highG - g) * highT;
      b = b + (highB - b) * highT;

      const onRamp = ramp * smoothstep(0.75, 1.05, h) * (1 - smoothstep(2.42, 2.66, h));
      if (onRamp > 0.05) {
        const stairStripe = Math.sin(Math.abs(s) * 8.5) > 0 ? 16 : -10;
        const rampMortar = relief.mortar * 36;
        r = r + (188 + stairStripe + stoneVar * 0.7 - rampMortar - r) * onRamp * 0.85;
        g = g + (178 + stairStripe + stoneVar * 0.7 - rampMortar * 0.94 - g) * onRamp * 0.85;
        b = b + (152 + stairStripe + stoneVar * 0.6 - rampMortar * 0.88 - b) * onRamp * 0.85;
      }

      const cliffT = smoothstep(0.86, 0.7, normal.y) * (1 - onRamp * 0.85);
      if (cliffT > 0.01) {
        r = r + (72 + grain * 8 - relief.mortar * 22 - r) * cliffT;
        g = g + (70 + grain * 8 - relief.mortar * 20 - g) * cliffT;
        b = b + (78 + grain * 8 - relief.mortar * 18 - b) * cliffT;
      }

      const idx = (py * size + px) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }

  return {
    id: 'arena:terrain-splat',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: true,
  };
}

function createArenaObstacles(): ArenaObstacle[] {
  return [
    { id: 'obs:pillar-mid-ne', kind: 'pillar', x: 4.5, z: -0.6, radius: 0.72, height: 3.1 },
    { id: 'obs:pillar-mid-sw', kind: 'pillar', x: -4.5, z: 0.6, radius: 0.72, height: 3.1 },
    { id: 'obs:tree-ne-1', kind: 'tree', x: 8.6, z: -4.8, radius: 0.85, height: 3.2 },
    { id: 'obs:tree-ne-2', kind: 'tree', x: 3.0, z: -8.6, radius: 0.85, height: 3.0 },
    { id: 'obs:tree-sw-1', kind: 'tree', x: -8.6, z: 4.8, radius: 0.85, height: 3.2 },
    { id: 'obs:tree-sw-2', kind: 'tree', x: -3.0, z: 8.6, radius: 0.85, height: 3.0 },
    { id: 'obs:pillar-high-ne', kind: 'pillar', x: 10.6, z: -10.2, radius: 0.82, height: 3.6 },
    { id: 'obs:pillar-high-sw', kind: 'pillar', x: -10.6, z: 10.2, radius: 0.82, height: 3.6 },
    { id: 'obs:tree-nw', kind: 'tree', x: -2.2, z: -6.8, radius: 0.82, height: 3.1 },
    { id: 'obs:tree-se', kind: 'tree', x: 2.2, z: 6.8, radius: 0.82, height: 3.1 },
  ];
}

export function buildElevationArenaMap(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): ArenaMapData {
  const worldSize = 36;
  const cells = 64;
  const samples = cells + 1;
  const heights = new Float32Array(samples * samples);
  const origin = -worldSize * 0.5;
  const step = worldSize / cells;

  for (let gz = 0; gz < samples; gz++) {
    const wz = origin + gz * step;
    for (let gx = 0; gx < samples; gx++) {
      const wx = origin + gx * step;
      heights[gz * samples + gx] = evaluateTerracedHeight(wx, wz);
    }
  }

  const heightmap = new Heightmap({
    widthSamples: samples,
    depthSamples: samples,
    worldWidth: worldSize,
    worldDepth: worldSize,
    heights,
    originX: origin,
    originZ: origin,
  });

  const terrain = new Terrain({
    id: 'arena-terrain',
    heightmap,
    chunkCells: 16,
    maxLod: 2,
    lodDistances: [26, 44],
    lodHysteresis: 1.5,
  });

  const splatTex = renderer.uploadTexture(buildTerracedSplatTexture(heightmap));
  const pomHeightTex = renderer.uploadTexture(buildArenaParallaxHeightTexture());
  const terrainMat = new Material({
    id: 'mat:arena-terrain',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    baseColorTexture: splatTex,
    metallic: 0.04,
    roughness: 0.86,
    wetness: DOTA2_MOBA_PRESET.terrain.wetness,
    wetPuddleScale: DOTA2_MOBA_PRESET.terrain.wetPuddleScale,
    ssrIntensity: DOTA2_MOBA_PRESET.terrain.ssrIntensity,
    parallax: createParallaxParams({
      heightTexture: pomHeightTex,
      uvScale: ARENA_POM_UV_SCALE,
      scale: DEFAULT_ARENA_POM_SCALE,
      steps: 20,
      selfShadowStrength: 0.72,
      cavityStrength: 0.44,
      normalStrength: 2.5,
      displaceBaseUv: true,
    }),
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(terrainMat.id, terrainMat);

  const chunkMeshHandles = new Map<string, MeshHandle>();
  const identityMatrix = new Matrix4();

  const appendTerrainSubmissions = (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ): void => {
    terrain.update(cameraPos, frustum);
    for (const chunk of terrain.getVisibleChunks()) {
      const mesh = chunk.mesh;
      if (!mesh) continue;
      let handle = chunkMeshHandles.get(mesh.id);
      if (!handle) {
        handle = renderer.uploadMesh(mesh);
        chunkMeshHandles.set(mesh.id, handle);
      }
      out.push({
        mesh: handle,
        material: terrainMat,
        worldMatrix: identityMatrix,
        worldBounds: chunk.bounds,
        castShadow: true,
      });
    }
  };

  // Dota 2 ("Wandering Waters") MOBA readability river: restrained reflections, smooth downstream current & crisp wakes
  const riverWaterY = 0.28;
  const rippleRes = 128;
  const rippleField = new WaterRippleField({
    resolution: rippleRes,
    minX: origin,
    minZ: origin,
    sizeX: worldSize,
    sizeZ: worldSize,
    waveStiffness: DOTA2_MOBA_PRESET.rippleField.waveStiffness,
    damping: DOTA2_MOBA_PRESET.rippleField.damping,
    foamDecay: DOTA2_MOBA_PRESET.rippleField.foamDecay,
  });
  rippleField.bakeShorelineFromHeightmap(
    (wx, wz) => heightmap.getHeightAt(wx, wz),
    riverWaterY,
    1.5,
  );
  const interactionPixels = new Uint8Array(rippleRes * rippleRes * 4);
  rippleField.packInteractionTexture(interactionPixels);
  const interactionTex = renderer.uploadTexture({
    id: 'arena:water-interaction',
    width: rippleRes,
    height: rippleRes,
    format: 'rgba8',
    data: interactionPixels,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  });

  const waterSurface = new WaterSurface({
    baseLevel: riverWaterY,
    waves: DOTA2_MOBA_PRESET.waterSurface.waves,
    chopScale: DOTA2_MOBA_PRESET.waterSurface.chopScale,
    shoreWaveDamping: DOTA2_MOBA_PRESET.waterSurface.shoreWaveDamping,
    rippleField,
  });

  const waterMesh = createWaterGridMesh({
    id: 'arena:river-water',
    width: 9.2,
    depth: 52,
    segmentsX: 32,
    segmentsZ: 104,
    maxWaveHeightMargin: 0.45,
  });
  renderer.uploadMesh(waterMesh);
  const waterMat = new Material({
    id: 'mat:arena-water',
    shadingModel: 'water',
    ssrIntensity: DOTA2_MOBA_PRESET.waterSsrIntensity,
    castShadow: false,
    receiveShadow: true,
    water: {
      ...DOTA2_MOBA_PRESET.waterMaterial,
      interactionTexture: interactionTex,
      interactionBounds: [origin, origin, worldSize, worldSize],
    },
  });
  if (waterMat.water) {
    waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
  }
  materials.set(waterMat.id, waterMat);

  const waterNode = scene.createNode({
    id: 'arena-river-water',
    name: 'RiverWater',
    renderable: {
      meshId: waterMesh.id,
      materialId: waterMat.id,
      localBounds: waterMesh.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });
  waterNode.transform.setPosition(0, riverWaterY, 0);
  // Align local +Z (52m length) with river axis u = (x + z) / sqrt(2) (NW -> SE diagonal)
  waterNode.transform.rotation.fromAxisAngle(Vector3.UP, Math.PI * 0.25);
  waterNode.transform.markDirty();

  // Submerged riverbed stepping tiles & river rocks refracted visibly beneath the rippling water
  const riverSlabMesh = createBoxGeometry({
    width: 1.15,
    height: 0.1,
    depth: 0.85,
    id: 'arena:river-slab',
  });
  const riverRockMesh = createSphereGeometry({
    radius: 0.42,
    widthSegments: 10,
    heightSegments: 8,
    id: 'arena:river-rock',
  });
  renderer.uploadMesh(riverSlabMesh);
  renderer.uploadMesh(riverRockMesh);
  const riverStoneMat = new Material({
    id: 'mat:arena-river-stone',
    shadingModel: 'pbr',
    baseColor: { r: 0.46, g: 0.42, b: 0.33, a: 1 },
    metallic: 0.04,
    roughness: 0.66,
    castShadow: false,
    receiveShadow: true,
  });
  const riverMossRockMat = new Material({
    id: 'mat:arena-river-moss-rock',
    shadingModel: 'pbr',
    baseColor: { r: 0.36, g: 0.48, b: 0.4, a: 1 },
    metallic: 0.04,
    roughness: 0.84,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(riverStoneMat.id, riverStoneMat);
  materials.set(riverMossRockMat.id, riverMossRockMat);

  const submergedSlabs: readonly [number, number, number][] = [
    [-1.4, 1.4, 0.02],
    [-0.3, 0.3, 0.02],
    [0.8, -0.8, 0.02],
    [1.8, -1.8, 0.02],
    [-2.4, -2.0, 0.02],
    [-1.2, -1.5, 0.02],
    [0.2, 1.6, 0.02],
    [1.6, 2.2, 0.02],
    [2.8, 3.2, 0.02],
    [-3.6, -3.2, 0.02],
  ];
  for (let i = 0; i < submergedSlabs.length; i++) {
    const entry = submergedSlabs[i];
    if (!entry) continue;
    const [sx, sz, offset] = entry;
    const sy = heightmap.getHeightAt(sx, sz) + offset;
    const slab = scene.createNode({
      id: `arena-river-slab-${i}`,
      name: `RiverSlab-${i}`,
      renderable: {
        meshId: riverSlabMesh.id,
        materialId: riverStoneMat.id,
        localBounds: riverSlabMesh.bounds,
        castShadow: false,
        receiveShadow: true,
      },
    });
    slab.transform.setPosition(sx, sy, sz);
    slab.transform.rotation.fromAxisAngle(Vector3.UP, Math.PI * 0.25 + i * 0.12);
    slab.transform.markDirty();
  }

  const riverRocks: readonly [number, number, number][] = [
    [-2.2, 0.6, 1.0],
    [0.6, 1.8, 1.15],
    [-1.2, -1.6, 0.95],
    [1.9, -0.9, 1.2],
    [2.6, 1.9, 1.05],
    [-3.1, -1.8, 1.1],
  ];
  for (let i = 0; i < riverRocks.length; i++) {
    const entry = riverRocks[i];
    if (!entry) continue;
    const [rx, rz, scale] = entry;
    const ry = heightmap.getHeightAt(rx, rz) + 0.14;
    const rock = scene.createNode({
      id: `arena-river-rock-${i}`,
      name: `RiverRock-${i}`,
      renderable: {
        meshId: riverRockMesh.id,
        materialId: riverMossRockMat.id,
        localBounds: riverRockMesh.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    rock.transform.setPosition(rx, ry, rz);
    rock.transform.setScale(scale * 1.15, scale * 0.62, scale * 0.9);
  }

  // Vision-blocking stone obelisks & trees (cast both directional shadows & real vision shadows)
  const obstacles = createArenaObstacles();
  const pillarMesh = createBoxGeometry({
    width: 1.15,
    height: 3.2,
    depth: 1.15,
    id: 'arena:pillar-mesh',
  });
  const trunkMesh = createCylinderGeometry({
    radiusTop: 0.24,
    radiusBottom: 0.34,
    height: 1.4,
    radialSegments: 8,
    id: 'arena:tree-trunk',
  });
  const crownMesh = createSphereGeometry({
    radius: 0.95,
    widthSegments: 10,
    heightSegments: 8,
    id: 'arena:tree-crown',
  });
  renderer.uploadMesh(pillarMesh);
  renderer.uploadMesh(trunkMesh);
  renderer.uploadMesh(crownMesh);

  const pillarMat = new Material({
    id: 'mat:arena-pillar',
    shadingModel: 'pbr',
    baseColor: { r: 0.56, g: 0.6, b: 0.68, a: 1 },
    metallic: 0.14,
    roughness: 0.68,
    castShadow: true,
    receiveShadow: true,
  });
  const trunkMat = new Material({
    id: 'mat:arena-trunk',
    shadingModel: 'pbr',
    baseColor: { r: 0.34, g: 0.22, b: 0.14, a: 1 },
    metallic: 0.0,
    roughness: 0.9,
    castShadow: true,
    receiveShadow: true,
  });
  const crownMat = new Material({
    id: 'mat:arena-crown',
    shadingModel: 'pbr',
    baseColor: { r: 0.17, g: 0.52, b: 0.26, a: 1 },
    metallic: 0.02,
    roughness: 0.78,
    subsurface: createSubsurfaceParams({
      strength: 0.95,
      color: { r: 0.42, g: 0.96, b: 0.28, a: 1 },
      power: 3.1,
      distortion: 0.45,
    }),
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(pillarMat.id, pillarMat);
  materials.set(trunkMat.id, trunkMat);
  materials.set(crownMat.id, crownMat);

  // Curved optical glass lens orb floating beside the NE high-ground terrace to showcase pure Snell refraction
  const lensMesh = createSphereGeometry({
    radius: 0.92,
    widthSegments: 24,
    heightSegments: 16,
    id: 'arena:optical-lens-orb',
  });
  renderer.uploadMesh(lensMesh);
  const lensMat = new Material({
    id: 'mat:arena-optical-lens',
    shadingModel: 'pbr',
    baseColor: { r: 0.82, g: 0.96, b: 1.0, a: 1 },
    roughness: 0.06,
    metallic: 0.05,
    transmission: 0.94,
    ior: 1.42,
    refractionThickness: 1.15,
    chromaticDispersion: 0.62,
    fresnelRimColor: { r: 0.45, g: 0.92, b: 1.0, a: 1 },
    fresnelRimIntensity: 1.15,
    fresnelPower: 2.8,
    refractionTint: { r: 0.94, g: 0.98, b: 1.0, a: 1 },
    castShadow: false,
    receiveShadow: false,
  });
  // Frosted rough optical glass sphere showcasing SceneColorPyramid mip-blurred refraction (ADR-0019)
  const frostedLensMat = new Material({
    id: 'mat:arena-frosted-lens',
    shadingModel: 'pbr',
    baseColor: { r: 0.84, g: 0.94, b: 1.0, a: 1 },
    roughness: 0.34,
    metallic: 0.04,
    transmission: 0.9,
    ior: 1.38,
    refractionThickness: 1.25,
    chromaticDispersion: 0.28,
    fresnelRimColor: { r: 0.62, g: 0.9, b: 1.0, a: 1 },
    fresnelRimIntensity: 0.95,
    fresnelPower: 3.1,
    refractionTint: { r: 0.92, g: 0.96, b: 1.0, a: 1 },
    castShadow: false,
    receiveShadow: false,
  });
  materials.set(lensMat.id, lensMat);
  materials.set(frostedLensMat.id, frostedLensMat);
  const lensPositions: readonly [number, number][] = [
    [6.4, -7.2],
    [-2.8, 0.2],
  ];
  lensPositions.forEach(([lx, lz], i) => {
    const ly = heightmap.getHeightAt(lx, lz) + 1.25;
    const lensNode = scene.createNode({
      id: `arena-optical-lens-${i}`,
      name: `OpticalLensOrb-${i}`,
      renderable: {
        meshId: lensMesh.id,
        materialId: i === 1 ? frostedLensMat.id : lensMat.id,
        localBounds: lensMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    lensNode.transform.setPosition(lx, ly, lz);
  });

  for (const obs of obstacles) {
    const gy = heightmap.getHeightAt(obs.x, obs.z);
    if (obs.kind === 'pillar') {
      const node = scene.createNode({
        id: obs.id,
        name: obs.id,
        renderable: {
          meshId: pillarMesh.id,
          materialId: pillarMat.id,
          localBounds: pillarMesh.bounds,
          castShadow: true,
          receiveShadow: true,
        },
      });
      node.transform.setPosition(obs.x, gy + obs.height * 0.48, obs.z);
      node.transform.setScale(obs.radius * 1.1, obs.height / 3.2, obs.radius * 1.1);
    } else {
      const trunk = scene.createNode({
        id: `${obs.id}:trunk`,
        name: `${obs.id}:trunk`,
        renderable: {
          meshId: trunkMesh.id,
          materialId: trunkMat.id,
          localBounds: trunkMesh.bounds,
          castShadow: true,
          receiveShadow: true,
        },
      });
      trunk.transform.setPosition(obs.x, gy + 0.68, obs.z);

      const crown = scene.createNode(
        {
          id: `${obs.id}:crown`,
          name: `${obs.id}:crown`,
          renderable: {
            meshId: crownMesh.id,
            materialId: crownMat.id,
            localBounds: crownMesh.bounds,
            castShadow: true,
            receiveShadow: true,
          },
        },
        trunk,
      );
      crown.transform.setPosition(0, 1.35, 0);
      crown.transform.setScale(obs.radius * 1.15, obs.height * 0.38, obs.radius * 1.15);
    }
  }

  const scratchNormal = new Vector3();

  const extraHeightAt = (wx: number, wz: number): number => {
    let extra = 0;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (!o) continue;
      const dx = wx - o.x;
      const dz = wz - o.z;
      if (dx * dx + dz * dz <= o.radius * o.radius) {
        if (o.height > extra) extra = o.height;
      }
    }
    return extra;
  };

  const isWalkable = (wx: number, wz: number): boolean => {
    const limit = worldSize * 0.5 - 1.6;
    if (Math.abs(wx) > limit || Math.abs(wz) > limit) return false;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (!o) continue;
      const dx = wx - o.x;
      const dz = wz - o.z;
      const minR = o.radius + 0.42;
      if (dx * dx + dz * dz < minR * minR) return false;
    }
    heightmap.getNormalAt(wx, wz, scratchNormal);
    return scratchNormal.y >= 0.72;
  };

  const isRampArea = (wx: number, wz: number): boolean => {
    const { s, u } = riverCoords(wx, wz);
    const h = heightmap.getHeightAt(wx, wz);
    return rampFactorAt(s, u) > 0.45 && h > 0.85 && h < 2.55;
  };

  const classifyElevation = (y: number): string => {
    if (y >= 2.2) return `高地 ${y.toFixed(1)}m`;
    if (y >= 0.6) return `低地 ${y.toFixed(1)}m`;
    return `河道 ${y.toFixed(1)}m`;
  };

  let hasPrevHero = false;
  let prevHeroX = 0;
  let prevHeroY = 0;
  let prevHeroZ = 0;

  const interactWater = (body: WaterBodyInteraction): WaterDisturbanceResult | null => {
    const gy = heightmap.getHeightAt(body.x, body.z);
    if (gy > riverWaterY + 0.35) return null;
    return rippleField.applyBodyInteraction(body);
  };

  const updateWater = (
    dt: number,
    time: number,
    heroPos: Vec3Like,
  ): WaterDisturbanceResult | null => {
    const safeDt = Math.min(0.05, Math.max(1e-4, dt));
    let heroResult: WaterDisturbanceResult | null = null;
    if (hasPrevHero) {
      const vx = (heroPos.x - prevHeroX) / safeDt;
      const vy = (heroPos.y - prevHeroY) / safeDt;
      const vz = (heroPos.z - prevHeroZ) / safeDt;
      const groundY = heightmap.getHeightAt(heroPos.x, heroPos.z);
      const subDepth = riverWaterY - groundY;
      if (subDepth > 0.02) {
        const submergedVolume = clamp(subDepth * 0.65, 0.04, 0.45);
        heroResult = rippleField.applyBodyInteraction({
          x: heroPos.x,
          z: heroPos.z,
          radius: 0.42,
          submergedVolume,
          vx,
          vy,
          vz,
          deltaTime: safeDt,
        });
      }
    }
    prevHeroX = heroPos.x;
    prevHeroY = heroPos.y;
    prevHeroZ = heroPos.z;
    hasPrevHero = true;

    rippleField.step(safeDt);
    rippleField.packInteractionTexture(interactionPixels);
    renderer.updateTexture('arena:water-interaction', interactionPixels);
    if (waterMat.water) {
      waterMat.water.time = time;
      waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
    }
    return heroResult;
  };

  return {
    heightmap,
    terrain,
    terrainMaterial: terrainMat,
    obstacles,
    worldSize,
    riverWaterY,
    waterMaterial: waterMat,
    waterSurface,
    rippleField,
    updateWater,
    interactWater,
    isRampArea,
    extraHeightAt,
    isWalkable,
    classifyElevation,
    appendTerrainSubmissions,
  };
}
