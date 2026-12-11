import { type Frustum, Matrix4, type Vector3 } from '@ure/math';
import { NavGrid } from '@ure/nav';
import { type IPhysicsWorld, createBoxShape, createHeightfieldShape } from '@ure/physics';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
  createTerrainAtlasTextures,
} from '@ure/renderer-core';
import { Heightmap, Terrain } from '@ure/terrain';
import {
  type RiverWaterConfig,
  type SevenWorldSceneConfig,
  type SurfaceConfig,
  pointInPolygonXZ,
} from './scene-schema';

export interface SevenWorldTerrainSystem {
  readonly heightmap: Heightmap;
  readonly terrain: Terrain;
  readonly navGrid: NavGrid;
  readonly walkableMask: Uint8Array;
  readonly walkableOverlayTex: TextureHandle;
  readonly bridgeSurface: SurfaceConfig | null;
  readonly riverWater: RiverWaterConfig | null;
  readonly sampleGroundY: (x: number, z: number) => number;
  readonly isWalkableAt: (x: number, z: number) => boolean;
  readonly findNearestWalkablePoint: (
    targetX: number,
    targetZ: number,
    maxSearchCells?: number,
  ) => { readonly x: number; readonly z: number } | null;
  readonly appendTerrainSubmissions: (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ) => void;
  readonly dispose: () => void;
}

async function decodeWalkableMaskPng(
  url: string,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch walkable mask "${url}" (HTTP ${res.status}).`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    bitmap.close();
    throw new Error('Failed to create 2D context for walkable mask.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  bitmap.close();
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = (rgba[i * 4] ?? 0) > 127 ? 255 : 0;
  }
  return mask;
}

export async function buildSevenWorldTerrain(
  config: SevenWorldSceneConfig,
  renderer: ForwardRenderer,
  physics: IPhysicsWorld,
  materials: Map<string, Material>,
): Promise<SevenWorldTerrainSystem> {
  const tCfg = config.terrain;
  const [samplesX, samplesZ] = tCfg.resolution;
  const [worldW, worldD] = tCfg.size;

  // 1. Load 16-bit LE height_16.raw (0.61mm precision, zero 8-bit stair-stepping!)
  const [rawHeightBuf, rawWeightsBuf, walkableMask] = await Promise.all([
    fetch(`/${tCfg.heightRaw}`).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${tCfg.heightRaw}`);
      return r.arrayBuffer();
    }),
    fetch(`/${tCfg.weights.raw}`).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${tCfg.weights.raw}`);
      return r.arrayBuffer();
    }),
    decodeWalkableMaskPng(
      `/${tCfg.walkable.file}`,
      tCfg.walkable.resolution[0],
      tCfg.walkable.resolution[1],
    ),
  ]);

  const u16 = new Uint16Array(rawHeightBuf);
  const heights = new Float32Array(u16.length);
  const hRange = tCfg.heightMax - tCfg.heightMin;
  for (let i = 0; i < u16.length; i++) {
    heights[i] = tCfg.heightMin + ((u16[i] ?? 0) / 65535) * hRange;
  }

  const heightmap = new Heightmap({
    widthSamples: samplesX,
    depthSamples: samplesZ,
    worldWidth: worldW,
    worldDepth: worldD,
    heights,
    originX: tCfg.originX,
    originZ: tCfg.originZ,
  });

  const terrain = new Terrain({
    id: 'sw:terrain',
    heightmap,
    chunkCells: 16,
    maxLod: 3,
    lodDistances: [70, 140],
    lodHysteresis: 1.5,
  });

  // 2. Upload raw RGBA8 splat weights & generate 4-layer procedural PBR terrain atlases (ADR-0025)
  const weightData = new Uint8Array(rawWeightsBuf);
  const weightTex = renderer.uploadTexture({
    id: 'sw:terrain-weights',
    width: samplesX,
    height: samplesZ,
    format: 'rgba8',
    data: weightData,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  });

  const atlases = createTerrainAtlasTextures('sw:terrain-atlas', tCfg.weights.layers, 256);
  const albedoAtlas = renderer.uploadTexture(atlases.albedoAtlas);
  const normalHeightAtlas = renderer.uploadTexture(atlases.normalHeightAtlas);

  const terrainMat = new Material({
    id: 'mat:sw-terrain',
    name: 'SevenWorldTerrainSplat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    metallic: 0.02,
    roughness: 0.86,
    wetness: 0.16,
    wetPuddleScale: 0.34,
    ssrIntensity: 0.42,
    terrainSplat: {
      weightMap: weightTex,
      albedoAtlas,
      normalHeightAtlas,
      layerTileScales: [44, 48, 56, 40],
      heightBlendContrast: 0.24,
      triplanarCliffLayer: tCfg.weights.triplanarCliffLayer,
      triplanarScale: 0.34,
      cliffSlopeRange: [0.68, 0.88],
      macroVariationStrength: 0.14,
      macroScale: 0.022,
      pomScale: 0.052,
      pomSteps: 12,
      layerPomWeights: [0.0, 0.18, 0.28, 1.0],
    },
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(terrainMat.id, terrainMat);

  // 3. Physics: Heightfield terrain + Bridge Deck static box + 8 MOBA brush triggers
  physics.addBody({
    id: 'sw:terrain-heightfield',
    type: 'static',
    shape: createHeightfieldShape({
      widthSamples: samplesX,
      depthSamples: samplesZ,
      worldWidth: worldW,
      worldDepth: worldD,
      originX: tCfg.originX,
      originZ: tCfg.originZ,
      heights,
    }),
  });

  const bridgeSurface = config.surfaces.find((s) => s.id === 'bridge_deck') ?? null;
  if (bridgeSurface) {
    physics.addBody({
      id: 'sw:bridge-deck',
      type: 'static',
      position: { x: 0, y: bridgeSurface.y - 0.5, z: 0 },
      shape: createBoxShape(12, 0.5, 4),
    });
  }

  for (const brush of config.brush) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const pt of brush.polygon) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minZ) minZ = pt[1];
      if (pt[1] > maxZ) maxZ = pt[1];
    }
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const gy = heightmap.getHeightAt(cx, cz);
    physics.addBody({
      id: `sw:trigger:${brush.id}`,
      type: 'static',
      isTrigger: true,
      position: { x: cx, y: gy + 1.2, z: cz },
      shape: createBoxShape((maxX - minX) * 0.5, 1.2, (maxZ - minZ) * 0.5),
    });
  }

  // 4. NavGrid (256x256): walkableMask U bridge_deck, river ford cost 1.6x, building dynamic obstacles
  const riverWater = config.water.find((w): w is RiverWaterConfig => w.type === 'plane') ?? null;
  const [navW, navH] = tCfg.walkable.resolution;
  const navOx = tCfg.walkable.originX;
  const navOz = tCfg.walkable.originZ;
  const navCell = tCfg.walkable.cellSize;

  const inMask = (wx: number, wz: number): boolean => {
    const gx = Math.floor((wx - navOx) / navCell);
    const gz = Math.floor((wz - navOz) / navCell);
    if (gx < 0 || gx >= navW || gz < 0 || gz >= navH) return false;
    return (walkableMask[gz * navW + gx] ?? 0) > 0;
  };
  const onDeck = (wx: number, wz: number): boolean =>
    bridgeSurface ? pointInPolygonXZ(wx, wz, bridgeSurface.polygon) : false;
  const inFord = (wx: number, wz: number): boolean =>
    riverWater !== null && inMask(wx, wz) && heightmap.getHeightAt(wx, wz) < riverWater.y;

  const inPlayableRiverBounds = (wx: number, wz: number): boolean =>
    !(Math.abs(wx) <= 17.0 && (wz < -17.6 || wz > 17.6));

  const isWalkableAt = (x: number, z: number): boolean =>
    inPlayableRiverBounds(x, z) && (inMask(x, z) || onDeck(x, z));

  const navGrid = new NavGrid({
    width: navW,
    height: navH,
    worldWidth: worldW,
    worldDepth: worldD,
    originX: navOx,
    originZ: navOz,
    walkableSampler: (wx, wz) => isWalkableAt(wx, wz),
    costSampler: (wx, wz) => (inFord(wx, wz) ? (riverWater?.navCost ?? 1.6) : 1.0),
  });

  for (const bld of config.placements) {
    if (!bld.footprint) continue;
    if (bld.footprint.type === 'circle') {
      navGrid.addDynamicObstacle({
        id: bld.id,
        x: bld.pos[0],
        z: bld.pos[2],
        radius: bld.footprint.r,
      });
    } else {
      // Base wall box approximated with aligned circular stamps along Z
      const halfD = bld.footprint.d * 0.5;
      const r = Math.max(1.2, bld.footprint.w * 0.65);
      for (let dz = -halfD; dz <= halfD; dz += r * 1.4) {
        navGrid.addDynamicObstacle({
          id: `${bld.id}:${dz.toFixed(1)}`,
          x: bld.pos[0],
          z: bld.pos[2] + dz,
          radius: r,
        });
      }
    }
  }

  // 5. Optional Walkable/Brush diagnostic WorldOverlay texture (toggleable in Map Inspector!)
  const overlayPixels = new Uint8Array(navW * navH * 4);
  for (let gz = 0; gz < navH; gz++) {
    const wz = navOz + (gz + 0.5) * navCell;
    for (let gx = 0; gx < navW; gx++) {
      const wx = navOx + (gx + 0.5) * navCell;
      const idx = (gz * navW + gx) * 4;
      const walkable = navGrid.isCellWalkable(gx, gz);
      const inBrush = config.brush.some((b) => pointInPolygonXZ(wx, wz, b.polygon));
      const deck = onDeck(wx, wz);
      overlayPixels[idx] = walkable ? 255 : 70; // R = visibility/walkable brightness
      overlayPixels[idx + 1] = inBrush ? 235 : 0; // G = highlight (brush zones)
      overlayPixels[idx + 2] = deck ? 245 : inFord(wx, wz) ? 140 : 0; // B = accent (bridge/ford)
      overlayPixels[idx + 3] = 255;
    }
  }
  const walkableOverlayTex = renderer.uploadTexture({
    id: 'sw:walkable-overlay',
    width: navW,
    height: navH,
    format: 'rgba8',
    data: overlayPixels,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  });

  const sampleGroundY = (x: number, z: number): number => {
    const h = heightmap.getHeightAt(x, z);
    if (bridgeSurface && pointInPolygonXZ(x, z, bridgeSurface.polygon)) {
      return Math.max(h, bridgeSurface.y);
    }
    return h;
  };

  const findNearestWalkablePoint = (
    targetX: number,
    targetZ: number,
    maxSearchCells: number = 36,
  ): { readonly x: number; readonly z: number } | null => {
    if (isWalkableAt(targetX, targetZ)) {
      const gx = navGrid.worldToCellX(targetX);
      const gz = navGrid.worldToCellZ(targetZ);
      if (navGrid.isCellWalkable(gx, gz)) return { x: targetX, z: targetZ };
    }
    const gx = navGrid.worldToCellX(targetX);
    const gz = navGrid.worldToCellZ(targetZ);
    const idx = navGrid.findNearestWalkableCell(gx, gz, maxSearchCells);
    if (idx < 0) return null;
    const cx = idx % navGrid.width;
    const cz = Math.floor(idx / navGrid.width);
    return {
      x: navGrid.originX + (cx + 0.5) * navGrid.cellSizeX,
      z: navGrid.originZ + (cz + 0.5) * navGrid.cellSizeZ,
    };
  };

  const chunkHandles = new Map<string, MeshHandle>();
  const identity = new Matrix4();
  const appendTerrainSubmissions = (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ): void => {
    terrain.update(cameraPos, frustum);
    for (const chunk of terrain.getVisibleChunks()) {
      const mesh = chunk.mesh;
      if (!mesh) continue;
      let handle = chunkHandles.get(mesh.id);
      if (!handle) {
        handle = renderer.uploadMesh(mesh);
        chunkHandles.set(mesh.id, handle);
      }
      out.push({
        mesh: handle,
        material: terrainMat,
        worldMatrix: identity,
        worldBounds: chunk.bounds,
        castShadow: true,
      });
    }
  };

  return {
    heightmap,
    terrain,
    navGrid,
    walkableMask,
    walkableOverlayTex,
    bridgeSurface,
    riverWater,
    sampleGroundY,
    isWalkableAt,
    findNearestWalkablePoint,
    appendTerrainSubmissions,
    dispose: () => {
      terrain.dispose();
    },
  };
}
