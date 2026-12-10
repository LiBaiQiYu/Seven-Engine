import { createBoxGeometry, createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { type Frustum, Matrix4, Quaternion, Vector3, clamp, smoothstep } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureDesc,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import { Heightmap, Terrain } from '@ure/terrain';
import { type WaterSurface, createEmptyWaterSample } from '@ure/water';

export interface FloatingProp {
  readonly id: string;
  readonly node: SceneNode;
  readonly position: Vector3;
  readonly velocity: Vector3;
  readonly anchorX: number;
  readonly anchorZ: number;
  readonly radius: number;
  readonly baseYaw: number;
  rippleTimer: number;
}

export interface CoveSceneData {
  readonly heightmap: Heightmap;
  readonly terrain: Terrain;
  readonly worldSize: number;
  readonly floatingProps: readonly FloatingProp[];
  readonly appendTerrainSubmissions: (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ) => void;
  readonly updateFloatingProps: (dt: number, time: number, water: WaterSurface) => void;
}

/**
 * Coastal Cove & Sunken Temple Lagoon bathymetry:
 * - Sweeping golden sandy beach & cliff headland in NW/West (`y = +0.5 .. +5.4m`)
 * - Sunlit shallow sandy lagoon (`y = -0.3 .. -2.6m`) showcasing shoreline surf & caustics
 * - Deep turquoise-to-navy seabed canyon in SE (`y = -3.0 .. -6.2m`) for RGB depth attenuation
 */
function evaluateCoveHeight(x: number, z: number): number {
  // Diagonal coastline curving gently around NW cove
  const coastDist = x * 0.62 + z * 0.78 + 8.5 + Math.sin(x * 0.17 - z * 0.12) * 3.4;

  // Beach slope descending smoothly from dry land (+3.8m) through shoreline (0m) into deep seabed (-5.4m)
  let h: number;
  if (coastDist < 0) {
    // Rising sandy beach -> rocky coastal headland
    const t = Math.min(1, -coastDist / 16);
    h = 0.25 + smoothstep(0, 0.42, t) * 1.65 + smoothstep(0.32, 1, t) * 3.2;
  } else {
    // Gently sloping sandy shelf -> deeper lagoon -> ocean drop-off
    const shallowShelf = smoothstep(0, 12, coastDist) * 2.55;
    const deepDrop = smoothstep(10, 28, coastDist) * 3.1;
    h = -(shallowShelf + deepDrop);
  }

  // Two protruding rocky reef islets creating dramatic shoreline foam rings & submerged reefs
  const reefA = Math.hypot(x - 7.5, z + 5.5);
  h += (1 - smoothstep(1.2, 4.8, reefA)) * 3.8;

  const reefB = Math.hypot(x + 6.5, z - 6.8);
  h += (1 - smoothstep(1.0, 4.4, reefB)) * 3.3;

  // Gentle submerged sandbar ridge inside lagoon so caustics dance at varied depths
  const sandbar = Math.hypot(x - 0.5, z - 1.5);
  h += (1 - smoothstep(2.0, 7.5, sandbar)) * 0.95;

  // Fine organic seabed ripples & coastal undulations
  const ripples = Math.sin(x * 0.42 + z * 0.28) * 0.14 + Math.cos(x * 0.85 - z * 0.72) * 0.06;
  return h + ripples;
}

function buildCoveTerrainTexture(heightmap: Heightmap): TextureDesc {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const normal = new Vector3();

  for (let py = 0; py < size; py++) {
    const wz = heightmap.originZ + ((py + 0.5) / size) * heightmap.worldDepth;
    for (let px = 0; px < size; px++) {
      const wx = heightmap.originX + ((px + 0.5) / size) * heightmap.worldWidth;
      const h = heightmap.getHeightAt(wx, wz);
      heightmap.getNormalAt(wx, wz, normal);

      const grain =
        Math.sin(wx * 3.1 + wz * 2.3) * 0.45 +
        Math.cos(wx * 5.7 - wz * 4.4) * 0.35 +
        Math.sin(wx * 11.3 + wz * 9.7) * 0.2;

      // Sunlit golden beach sand & natural limestone seabed
      let r = 210 + grain * 12;
      let g = 188 + grain * 10;
      let b = 138 + grain * 8;

      // Deeper seabed sand gets richer coral-limestone warmth
      const deepSandT = smoothstep(-0.5, -4.6, h);
      r = r + (142 - r) * deepSandT;
      g = g + (136 - g) * deepSandT;
      b = b + (112 - b) * deepSandT;

      // Wet shoreline darkening right around waterline (-0.18m .. +0.46m)
      const wetBand = (1 - smoothstep(0.06, 0.54, Math.abs(h - 0.06))) * 0.36;
      r *= 1 - wetBand;
      g *= 1 - wetBand * 0.92;
      b *= 1 - wetBand * 0.82;

      // Grassy headland above +1.25m
      const grassT = smoothstep(1.15, 2.25, h);
      r = r + (72 + grain * 8 - r) * grassT;
      g = g + (126 + grain * 9 - g) * grassT;
      b = b + (64 + grain * 6 - b) * grassT;

      // Steep coastal basalt rock faces
      const rockT = smoothstep(0.84, 0.62, normal.y);
      r = r + (82 + grain * 11 - r) * rockT;
      g = g + (85 + grain * 10 - g) * rockT;
      b = b + (92 + grain * 10 - b) * rockT;

      const idx = (py * size + px) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }

  return {
    id: 'fluid:cove-splat',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: true,
  };
}

export function buildCoastalCoveScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): CoveSceneData {
  const worldSize = 64;
  const cells = 128;
  const samples = cells + 1;
  const heights = new Float32Array(samples * samples);
  const origin = -worldSize * 0.5;
  const step = worldSize / cells;

  for (let gz = 0; gz < samples; gz++) {
    const wz = origin + gz * step;
    for (let gx = 0; gx < samples; gx++) {
      const wx = origin + gx * step;
      heights[gz * samples + gx] = evaluateCoveHeight(wx, wz);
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
    id: 'fluid-cove-terrain',
    heightmap,
    chunkCells: 16,
    maxLod: 2,
    lodDistances: [32, 58],
    lodHysteresis: 2.0,
  });

  const splatTex = renderer.uploadTexture(buildCoveTerrainTexture(heightmap));
  const terrainMat = new Material({
    id: 'mat:cove-terrain',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    baseColorTexture: splatTex,
    metallic: 0.03,
    roughness: 0.88,
    wetness: 0.14,
    wetPuddleScale: 0.35,
    ssrIntensity: 0.35,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(terrainMat.id, terrainMat);

  const chunkHandles = new Map<string, MeshHandle>();
  const identityMat = new Matrix4();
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
        worldMatrix: identityMat,
        worldBounds: chunk.bounds,
        castShadow: true,
      });
    }
  };

  // Sunken Ancient Temple Archway & Seabed Columns (visible both refracted from above & bathed in caustics underwater!)
  const pillarMesh = createCylinderGeometry({
    radiusTop: 0.44,
    radiusBottom: 0.54,
    height: 4.4,
    radialSegments: 12,
    id: 'fluid:ruin-pillar',
  });
  const lintelMesh = createBoxGeometry({
    width: 5.2,
    height: 0.65,
    depth: 1.15,
    id: 'fluid:ruin-lintel',
  });
  const coralMesh = createSphereGeometry({
    radius: 0.65,
    widthSegments: 12,
    heightSegments: 10,
    id: 'fluid:coral-dome',
  });
  const rockMesh = createSphereGeometry({
    radius: 1.1,
    widthSegments: 12,
    heightSegments: 9,
    id: 'fluid:sea-rock',
  });
  renderer.uploadMesh(pillarMesh);
  renderer.uploadMesh(lintelMesh);
  renderer.uploadMesh(coralMesh);
  renderer.uploadMesh(rockMesh);

  const ruinStoneMat = new Material({
    id: 'mat:ruin-stone',
    shadingModel: 'pbr',
    baseColor: { r: 0.76, g: 0.73, b: 0.64, a: 1 },
    metallic: 0.04,
    roughness: 0.78,
    castShadow: true,
    receiveShadow: true,
  });
  const coralOrangeMat = new Material({
    id: 'mat:coral-orange',
    shadingModel: 'pbr',
    baseColor: { r: 0.86, g: 0.38, b: 0.24, a: 1 },
    metallic: 0.02,
    roughness: 0.76,
    subsurface: {
      strength: 0.42,
      color: { r: 1.0, g: 0.52, b: 0.32, a: 1 },
    },
    castShadow: true,
    receiveShadow: true,
  });
  const coralTealMat = new Material({
    id: 'mat:coral-teal',
    shadingModel: 'pbr',
    baseColor: { r: 0.18, g: 0.68, b: 0.56, a: 1 },
    metallic: 0.02,
    roughness: 0.78,
    subsurface: {
      strength: 0.38,
      color: { r: 0.32, g: 0.92, b: 0.76, a: 1 },
    },
    castShadow: true,
    receiveShadow: true,
  });
  const seaRockMat = new Material({
    id: 'mat:sea-rock',
    shadingModel: 'pbr',
    baseColor: { r: 0.34, g: 0.37, b: 0.41, a: 1 },
    metallic: 0.05,
    roughness: 0.86,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(ruinStoneMat.id, ruinStoneMat);
  materials.set(coralOrangeMat.id, coralOrangeMat);
  materials.set(coralTealMat.id, coralTealMat);
  materials.set(seaRockMat.id, seaRockMat);

  // Sunken Twin-Pillar Archway breaking right through the turquoise lagoon
  const archPillars: readonly [number, number][] = [
    [-1.6, 1.8],
    [2.4, 2.2],
  ];
  for (let i = 0; i < archPillars.length; i++) {
    const pos = archPillars[i];
    if (!pos) continue;
    const py = heightmap.getHeightAt(pos[0], pos[1]);
    const node = scene.createNode({
      id: `ruin-arch-pillar-${i}`,
      name: `RuinPillar-${i}`,
      renderable: {
        meshId: pillarMesh.id,
        materialId: ruinStoneMat.id,
        localBounds: pillarMesh.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    node.transform.setPosition(pos[0], py + 1.9, pos[1]);
  }
  const archLintel = scene.createNode({
    id: 'ruin-arch-lintel',
    name: 'RuinArchLintel',
    renderable: {
      meshId: lintelMesh.id,
      materialId: ruinStoneMat.id,
      localBounds: lintelMesh.bounds,
      castShadow: true,
      receiveShadow: true,
    },
  });
  archLintel.transform.setPosition(0.4, 1.65, 2.0);
  archLintel.transform.rotation.fromAxisAngle(Vector3.UP, -0.1);
  archLintel.transform.markDirty();

  // Submerged broken seabed ruins & vibrant coral clusters (for dramatic underwater dive & refraction)
  const underwaterPillars: readonly [number, number, number][] = [
    [-4.2, 5.0, 0.65],
    [5.6, 5.2, 0.72],
    [1.0, 7.6, 0.55],
    [-2.5, -2.2, 0.48],
  ];
  for (let i = 0; i < underwaterPillars.length; i++) {
    const p = underwaterPillars[i];
    if (!p) continue;
    const gy = heightmap.getHeightAt(p[0], p[1]);
    const node = scene.createNode({
      id: `submerged-pillar-${i}`,
      name: `SubmergedPillar-${i}`,
      renderable: {
        meshId: pillarMesh.id,
        materialId: ruinStoneMat.id,
        localBounds: pillarMesh.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    node.transform.setPosition(p[0], gy + p[2] * 2.0, p[1]);
    node.transform.setScale(0.95, p[2], 0.95);
  }

  const coralClusters: readonly [number, number, number, boolean][] = [
    [-2.4, 5.2, 0.85, true],
    [2.6, 5.4, 0.82, false],
    [-4.2, 3.4, 0.92, false],
    [4.4, 1.4, 0.88, true],
    [-4.8, 0.8, 0.78, true],
    [0.8, -0.4, 0.65, false],
    [4.2, 7.2, 1.0, true],
    [-2.6, 7.8, 0.85, false],
  ];
  for (let i = 0; i < coralClusters.length; i++) {
    const c = coralClusters[i];
    if (!c) continue;
    const gy = heightmap.getHeightAt(c[0], c[1]);
    const node = scene.createNode({
      id: `coral-${i}`,
      name: `Coral-${i}`,
      renderable: {
        meshId: coralMesh.id,
        materialId: c[3] ? coralOrangeMat.id : coralTealMat.id,
        localBounds: coralMesh.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    node.transform.setPosition(c[0], gy + 0.35 * c[2], c[1]);
    node.transform.setScale(c[2] * 1.2, c[2] * 0.78, c[2] * 1.1);
  }

  // Coastal shoreline boulders & sea-stacks
  const seaRocks: readonly [number, number, number][] = [
    [7.5, -5.5, 1.55],
    [-9.5, 8.2, 1.35],
    [-9.2, -3.5, 1.25],
    [-3.8, -7.8, 1.15],
    [9.4, -2.2, 1.05],
  ];
  for (let i = 0; i < seaRocks.length; i++) {
    const r = seaRocks[i];
    if (!r) continue;
    const gy = heightmap.getHeightAt(r[0], r[1]);
    const node = scene.createNode({
      id: `sea-rock-${i}`,
      name: `SeaRock-${i}`,
      renderable: {
        meshId: rockMesh.id,
        materialId: seaRockMat.id,
        localBounds: rockMesh.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    node.transform.setPosition(r[0], gy + 0.35, r[1]);
    node.transform.setScale(r[2] * 1.25, r[2] * 0.75, r[2] * 1.05);
  }

  // Floating Buoyant Props riding live 3D Gerstner waves & emitting interactive ripples!
  const raftMesh = createBoxGeometry({ width: 2.2, height: 0.24, depth: 1.45, id: 'fluid:raft' });
  const buoyMesh = createCylinderGeometry({
    radiusTop: 0.32,
    radiusBottom: 0.44,
    height: 1.1,
    radialSegments: 12,
    id: 'fluid:buoy',
  });
  const crateMesh = createBoxGeometry({
    width: 0.85,
    height: 0.85,
    depth: 0.85,
    id: 'fluid:crate',
  });
  const raftHandle = renderer.uploadMesh(raftMesh);
  const buoyHandle = renderer.uploadMesh(buoyMesh);
  const crateHandle = renderer.uploadMesh(crateMesh);

  const woodMat = new Material({
    id: 'mat:float-wood',
    shadingModel: 'pbr',
    baseColor: { r: 0.64, g: 0.42, b: 0.24, a: 1 },
    metallic: 0.04,
    roughness: 0.78,
    castShadow: true,
    receiveShadow: true,
  });
  const buoyMat = new Material({
    id: 'mat:float-buoy',
    shadingModel: 'pbr',
    baseColor: { r: 0.94, g: 0.26, b: 0.18, a: 1 },
    emissiveColor: { r: 0.45, g: 0.14, b: 0.04, a: 1 },
    metallic: 0.2,
    roughness: 0.35,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(woodMat.id, woodMat);
  materials.set(buoyMat.id, buoyMat);

  const propSpecs: readonly {
    id: string;
    mesh: MeshHandle;
    mat: Material;
    x: number;
    z: number;
    radius: number;
    yaw: number;
  }[] = [
    {
      id: 'float-raft',
      mesh: raftHandle,
      mat: woodMat,
      x: -3.2,
      z: -1.2,
      radius: 0.75,
      yaw: 0.4,
    },
    {
      id: 'float-buoy',
      mesh: buoyHandle,
      mat: buoyMat,
      x: 4.2,
      z: -1.6,
      radius: 0.55,
      yaw: 0,
    },
    {
      id: 'float-crate',
      mesh: crateHandle,
      mat: woodMat,
      x: 1.4,
      z: -4.2,
      radius: 0.52,
      yaw: 0.9,
    },
  ];

  const floatingProps: FloatingProp[] = [];
  for (const spec of propSpecs) {
    const node = scene.createNode({
      id: spec.id,
      name: spec.id,
      renderable: {
        meshId: spec.mesh.id,
        materialId: spec.mat.id,
        castShadow: true,
        receiveShadow: true,
      },
    });
    node.transform.setPosition(spec.x, 0.1, spec.z);
    floatingProps.push({
      id: spec.id,
      node,
      position: new Vector3(spec.x, 0.1, spec.z),
      velocity: new Vector3(),
      anchorX: spec.x,
      anchorZ: spec.z,
      radius: spec.radius,
      baseYaw: spec.yaw,
      rippleTimer: 0,
    });
  }

  const sSample = createEmptyWaterSample();
  const sAcc = new Vector3();
  const sTiltAxis = new Vector3();
  const sTiltQuat = new Quaternion();
  const sYawQuat = new Quaternion();
  const sUp = new Vector3(0, 1, 0);

  const updateFloatingProps = (dt: number, time: number, water: WaterSurface): void => {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    for (let i = 0; i < floatingProps.length; i++) {
      const prop = floatingProps[i];
      if (!prop) continue;

      water.sampleBuoyancyAcceleration(
        prop.position,
        prop.velocity,
        prop.radius,
        time,
        sAcc,
        18.5,
        4.0,
        0.35,
      );
      // Gravity + gentle mooring tether back toward anchor so props never drift off-map
      const tetherX = (prop.anchorX - prop.position.x) * 1.4;
      const tetherZ = (prop.anchorZ - prop.position.z) * 1.4;
      prop.velocity.x += (sAcc.x + tetherX) * safeDt;
      prop.velocity.y += (sAcc.y - 9.81) * safeDt;
      prop.velocity.z += (sAcc.z + tetherZ) * safeDt;
      prop.position.x += prop.velocity.x * safeDt;
      prop.position.y += prop.velocity.y * safeDt;
      prop.position.z += prop.velocity.z * safeDt;

      // Tilt smoothly to match live Gerstner wave normal
      water.sampleSurfaceAt(prop.position.x, prop.position.z, time, sSample);
      sTiltAxis.crossVectors(sUp, sSample.normal);
      const sinA = sTiltAxis.length();
      const cosA = clamp(sUp.dot(sSample.normal), -1, 1);
      if (sinA > 1e-4) {
        sTiltAxis.scale(1 / sinA);
        sTiltQuat.fromAxisAngle(sTiltAxis, Math.atan2(sinA, cosA) * 0.78);
      } else {
        sTiltQuat.identity();
      }
      sYawQuat.fromAxisAngle(sUp, prop.baseYaw + Math.sin(time * 0.6 + i) * 0.12);
      prop.node.transform.setPosition(prop.position.x, prop.position.y, prop.position.z);
      prop.node.transform.rotation.multiplyQuaternions(sTiltQuat, sYawQuat);
      prop.node.transform.markDirty();

      // Emit physically scaled wakes from actual body motion (zero periodic circular jelly dents)
      prop.rippleTimer += safeDt;
      if (prop.rippleTimer >= 0.16 && water.rippleField) {
        prop.rippleTimer = 0;
        const speed = Math.hypot(prop.velocity.x, prop.velocity.y, prop.velocity.z);
        if (speed > 0.18) {
          water.rippleField.applyBodyInteraction({
            x: prop.position.x,
            z: prop.position.z,
            radius: prop.radius * 0.95,
            submergedVolume: prop.radius * prop.radius * 0.55,
            vx: prop.velocity.x,
            vy: prop.velocity.y,
            vz: prop.velocity.z,
            deltaTime: 0.16,
          });
        }
      }
    }
  };

  return {
    heightmap,
    terrain,
    worldSize,
    floatingProps,
    appendTerrainSubmissions,
    updateFloatingProps,
  };
}
