import {
  createBoxGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
} from '@ure/geometry';
import { clamp, type Ray, type Vector3 } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  type DecalDesc,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type TextureDesc,
  type TextureHandle,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';

export interface SanctuarySceneData {
  readonly initialDecals: DecalDesc[];
  readonly dustBatch: InstancedBillboardBatch;
  updateAnimatedObjects(dt: number, time: number): void;
}

// Shared top faces for geometry and picking, highest first along a descending ray.
const treads = [
  { id: 'altar-dais', y: 0.96, z: -5.4, width: 6.4, depth: 3.8, dark: false },
  { id: 'altar-step-3', y: 0.72, z: -3.1, width: 6.8, depth: 1, dark: true },
  { id: 'altar-step-2', y: 0.48, z: -2.2, width: 7.2, depth: 1, dark: false },
  { id: 'altar-step-1', y: 0.24, z: -1.3, width: 7.6, depth: 1, dark: true },
];
export function pickWalkableSurface(ray: Ray, out: Vector3): boolean {
  const { origin: o, direction: d } = ray;
  if (d.y >= -1e-4) return false;
  for (const step of treads) {
    const t = (step.y - o.y) / d.y;
    if (t <= 0.2 || t >= 85) continue;
    const x = o.x + d.x * t,
      z = o.z + d.z * t;
    if (Math.abs(x) <= step.width * 0.5 && Math.abs(z - step.z) <= step.depth * 0.5) {
      out.set(x, step.y, z);
      return true;
    }
  }
  const t = -o.y / d.y;
  if (t <= 0.2 || t >= 85) return false;
  const x = o.x + d.x * t,
    z = o.z + d.z * t;
  if (Math.abs(x) > 80 || Math.abs(z) > 80) return false;
  out.set(x, 0, z);
  return true;
}

function createSandstoneTextures(renderer: ForwardRenderer): {
  albedo: TextureHandle;
  normal: TextureHandle;
} {
  const size = 256;
  const albedoData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = (x / size) * 4;
      const v = (y / size) * 4;
      const row = Math.floor(v);
      const uOff = u + (row % 2) * 0.5;
      const fu = uOff - Math.floor(uOff);
      const fv = v - row;
      const blockId = Math.floor(uOff) * 11 + row * 19;
      const seam = fu < 0.032 || fu > 0.968 || fv < 0.036 || fv > 0.964;
      const grain =
        Math.sin(x * 0.27 + blockId) * Math.cos(y * 0.31 - blockId * 0.7) * 0.5 +
        Math.sin((x + y) * 0.13) * 0.25 +
        0.5;
      const tone = 0.86 + ((blockId * 37) % 13) * 0.014;
      const shade = seam ? 0.52 : (0.84 + grain * 0.18) * tone;

      albedoData[idx] = Math.round(clamp(162 * shade, 0, 255));
      albedoData[idx + 1] = Math.round(clamp(142 * shade, 0, 255));
      albedoData[idx + 2] = Math.round(clamp(116 * shade, 0, 255));
      albedoData[idx + 3] = 255;

      const nx = fu < 0.05 ? -0.45 : fu > 0.95 ? 0.45 : (grain - 0.5) * 0.1;
      const ny = fv < 0.05 ? -0.45 : fv > 0.95 ? 0.45 : (grain - 0.5) * 0.1;
      const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
      normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }

  const base: Omit<TextureDesc, 'id' | 'data'> = {
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
  };
  return {
    albedo: renderer.uploadTexture({ ...base, id: 'sanctuary-stone-albedo', data: albedoData }),
    normal: renderer.uploadTexture({ ...base, id: 'sanctuary-stone-normal', data: normalData }),
  };
}

export function buildSanctuaryScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): SanctuarySceneData {
  const stoneTex = createSandstoneTextures(renderer);

  const floorGeo = createPlaneGeometry({
    id: 'sanctuary-floor',
    width: 160,
    depth: 160,
    widthSegments: 1,
    depthSegments: 1,
  });
  const unitBoxGeo = createBoxGeometry({ id: 'sanctuary-box', width: 1, height: 1, depth: 1 });
  const pillarGeo = createCylinderGeometry({
    id: 'sanctuary-pillar',
    radiusTop: 0.52,
    radiusBottom: 0.6,
    height: 1,
    radialSegments: 18,
  });
  const orbGeo = createSphereGeometry({
    id: 'sanctuary-orb',
    radius: 0.72,
    widthSegments: 28,
    heightSegments: 20,
  });

  const floorMesh = renderer.uploadMesh(floorGeo);
  const unitBox = renderer.uploadMesh(unitBoxGeo);
  const pillarCyl = renderer.uploadMesh(pillarGeo);
  const orbMesh = renderer.uploadMesh(orbGeo);

  const regMat = (mat: Material): Material => {
    materials.set(mat.id, mat);
    return mat;
  };

  const floorMat = regMat(
    new Material({
      id: 'mat-sanctuary-floor',
      shadingModel: 'pbr',
      baseColor: { r: 0.78, g: 0.73, b: 0.66, a: 1 },
      baseColorTexture: stoneTex.albedo,
      normalTexture: stoneTex.normal,
      normalScale: 0.75,
      uvScale: [28, 28],
      roughness: 0.68,
      metallic: 0.04,
      ssrIntensity: 0.9,
    }),
  );

  const stoneMat = regMat(
    new Material({
      id: 'mat-sanctuary-stone',
      shadingModel: 'pbr',
      baseColor: { r: 0.76, g: 0.69, b: 0.59, a: 1 },
      baseColorTexture: stoneTex.albedo,
      normalTexture: stoneTex.normal,
      normalScale: 0.85,
      roughness: 0.74,
      metallic: 0.04,
    }),
  );

  const darkStoneMat = regMat(
    new Material({
      id: 'mat-dark-stone',
      shadingModel: 'pbr',
      baseColor: { r: 0.36, g: 0.34, b: 0.32, a: 1 },
      normalTexture: stoneTex.normal,
      normalScale: 0.9,
      roughness: 0.58,
      metallic: 0.08,
    }),
  );

  const bronzeMat = regMat(
    new Material({
      id: 'mat-ancient-bronze',
      shadingModel: 'pbr',
      baseColor: { r: 0.85, g: 0.64, b: 0.34, a: 1 },
      roughness: 0.24,
      metallic: 0.92,
    }),
  );

  const emberMat = regMat(
    new Material({
      id: 'mat-brazier-ember',
      shadingModel: 'pbr',
      baseColor: { r: 1.0, g: 0.45, b: 0.14, a: 1 },
      emissiveColor: { r: 3.4, g: 1.35, b: 0.35, a: 1 },
      roughness: 0.4,
      metallic: 0.0,
    }),
  );

  const addBox = (
    name: string,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    mat: Material,
    castShadow = true,
  ): SceneNode => {
    const n = scene.createNode({
      id: name,
      name,
      renderable: {
        meshId: unitBox.id,
        materialId: mat.id,
        localBounds: unitBoxGeo.bounds,
        castShadow,
        receiveShadow: true,
      },
    });
    n.transform.position.set(x, y, z);
    n.transform.scale.set(sx, sy, sz);
    return n;
  };

  // 1. Flagstone Courtyard Floor
  scene.createNode({
    id: 'courtyard-floor',
    name: 'courtyard-floor',
    renderable: {
      meshId: floorMesh.id,
      materialId: floorMat.id,
      localBounds: floorGeo.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });

  // 2. Left Solid Masonry Occlusion Wall (creates deep interior shadow contrast for God Rays!)
  addBox('west-wall-main', -8.4, 4.6, -1.0, 1.1, 9.2, 24.5, stoneMat);
  addBox('west-wall-buttress-1', -7.7, 4.3, -8.0, 0.9, 8.6, 1.3, darkStoneMat);
  addBox('west-wall-buttress-2', -7.7, 4.3, 0.0, 0.9, 8.6, 1.3, darkStoneMat);
  addBox('west-wall-buttress-3', -7.7, 4.3, 8.0, 0.9, 8.6, 1.3, darkStoneMat);

  // 3. Twin Colonnades (6 tall pillars each side with stepped plinths for Contact Shadows!)
  const pillarZs = [-10, -6, -2, 2, 6, 10];
  for (let i = 0; i < pillarZs.length; i++) {
    const pz = pillarZs[i] ?? 0;
    for (const side of [-1, 1] as const) {
      const px = side * 6.2;
      addBox(`plinth-${side}-${i}`, px, 0.28, pz, 1.68, 0.56, 1.68, darkStoneMat);
      addBox(`sub-plinth-${side}-${i}`, px, 0.68, pz, 1.38, 0.24, 1.38, stoneMat);
      const shaft = scene.createNode({
        id: `pillar-shaft-${side}-${i}`,
        name: `pillar-shaft-${side}-${i}`,
        renderable: {
          meshId: pillarCyl.id,
          materialId: stoneMat.id,
          localBounds: pillarGeo.bounds,
          castShadow: true,
          receiveShadow: true,
        },
      });
      shaft.transform.position.set(px, 4.5, pz);
      shaft.transform.scale.set(1, 7.4, 1);
      addBox(`capital-${side}-${i}`, px, 8.32, pz, 1.62, 0.42, 1.62, darkStoneMat);
    }
  }

  // 4. Upper Entablature & Clerestory Frieze Beams (East & West)
  addBox('east-entablature', 6.2, 8.85, 0.0, 1.5, 0.95, 22.8, stoneMat);
  addBox('west-entablature', -6.2, 8.85, 0.0, 1.5, 0.95, 22.8, stoneMat);
  addBox('east-clerestory-lip-1', 6.5, 7.65, -8.0, 0.75, 1.4, 2.2, darkStoneMat);
  addBox('east-clerestory-lip-2', 6.5, 7.65, -4.0, 0.75, 1.4, 2.2, darkStoneMat);
  addBox('east-clerestory-lip-3', 6.5, 7.65, 0.0, 0.75, 1.4, 2.2, darkStoneMat);
  addBox('east-clerestory-lip-4', 6.5, 7.65, 4.0, 0.75, 1.4, 2.2, darkStoneMat);
  addBox('east-clerestory-lip-5', 6.5, 7.65, 8.0, 0.75, 1.4, 2.2, darkStoneMat);

  // 5. Slotted Transverse Sanctuary Roof Beams -> Carves 5 Crisp Diagonal Sun Shafts!
  const beamZs = [-10.0, -6.0, -2.0, 2.0, 6.0, 10.0];
  for (let i = 0; i < beamZs.length; i++) {
    const bz = beamZs[i] ?? 0;
    addBox(`roof-rib-${i}`, -0.8, 9.25, bz, 15.8, 0.85, 2.15, darkStoneMat);
  }
  addBox('north-wall-left', -5.4, 4.4, -12.2, 5.4, 8.8, 1.2, stoneMat);
  addBox('north-wall-right', 5.0, 4.4, -12.2, 4.4, 8.8, 1.2, stoneMat);
  addBox('north-arch-lintel', 0.0, 7.8, -12.2, 6.2, 2.1, 1.35, darkStoneMat);

  // 6. Stepped Sanctuary Altar Stairs (4 treads: perfect multi-height target for Box Decals!)
  for (const step of treads)
    addBox(
      step.id,
      0,
      step.y / 2,
      step.z,
      step.width,
      step.y,
      step.depth,
      step.dark ? darkStoneMat : stoneMat,
    );
  addBox('altar-pedestal', 0, 1.46, -5.0, 1.65, 1.0, 1.65, darkStoneMat);

  // Contact-shadow showcase stones & fallen rubble blocks resting directly on courtyard floor
  addBox('rubble-block-1', 2.9, 0.28, -0.5, 0.95, 0.56, 0.78, stoneMat);
  addBox('rubble-block-2', 3.55, 0.17, 0.15, 0.55, 0.34, 0.55, darkStoneMat);
  addBox('rubble-block-3', -3.4, 0.22, 3.6, 0.82, 0.44, 0.66, stoneMat);
  addBox('rubble-block-4', -2.85, 0.14, 4.2, 0.46, 0.28, 0.44, darkStoneMat);

  // Twin Glowing Braziers flanking altar steps
  for (const bx of [-3.9, 3.9]) {
    addBox(`brazier-base-${bx}`, bx, 0.45, -1.2, 0.95, 0.9, 0.95, darkStoneMat);
    addBox(`brazier-bowl-${bx}`, bx, 1.02, -1.2, 1.15, 0.28, 1.15, bronzeMat);
    const ember = scene.createNode({
      id: `brazier-ember-${bx}`,
      name: `brazier-ember-${bx}`,
      renderable: {
        meshId: orbMesh.id,
        materialId: emberMat.id,
        localBounds: orbGeo.bounds,
        castShadow: false,
      },
    });
    ember.transform.position.set(bx, 1.24, -1.2);
    ember.transform.scale.set(0.55, 0.28, 0.55);
  }

  // Hovering Gilded Sacred Orb & Orbiting Bronze Shards over Altar
  const sacredOrb = scene.createNode({
    id: 'sacred-orb',
    name: 'sacred-orb',
    renderable: {
      meshId: orbMesh.id,
      materialId: bronzeMat.id,
      localBounds: orbGeo.bounds,
      castShadow: true,
      receiveShadow: true,
    },
  });
  sacredOrb.transform.position.set(0, 3.05, -5.0);

  const shards: SceneNode[] = [];
  for (let i = 0; i < 3; i++) {
    shards.push(addBox(`orbit-shard-${i}`, 0, 3.1, -5.0, 0.24, 0.82, 0.24, bronzeMat));
  }

  // 7. Distant Ruined Archways & Monoliths (z = -22m to -58m for 3-Cascade CSM showcase!)
  const distantArchZs = [-22, -35, -50];
  for (let i = 0; i < distantArchZs.length; i++) {
    const dz = distantArchZs[i] ?? -24;
    const xShift = (i - 1) * 4.2;
    addBox(`dist-pillar-l-${i}`, xShift - 4.2, 4.0, dz, 1.5, 8.0, 1.5, stoneMat);
    addBox(`dist-pillar-r-${i}`, xShift + 4.2, 4.0, dz, 1.5, 8.0, 1.5, stoneMat);
    addBox(`dist-lintel-${i}`, xShift, 8.2, dz, 10.6, 1.3, 1.7, darkStoneMat);
  }
  addBox('dist-obelisk-east', 15.5, 6.0, -28, 2.2, 12.0, 2.2, stoneMat);
  addBox('dist-obelisk-west', -16.0, 5.0, -32, 2.0, 10.0, 2.0, stoneMat);
  addBox('dist-citadel-spire', 3.5, 8.5, -58, 3.6, 17.0, 3.6, darkStoneMat);

  // 8. Pre-Placed Showcase Decals (Draped over stepped stairs, nave stone & SSR puddle)
  const initialDecals: DecalDesc[] = [
    {
      id: 'preset-rune-stairs',
      position: { x: 0, y: 0.55, z: -2.15 },
      size: { x: 4.6, y: 2.4, z: 4.6 },
      pattern: 'rune-circle',
      color: { r: 0.14, g: 0.12, b: 0.16, a: 1 },
      emissiveColor: { r: 1.0, g: 0.72, b: 0.24, a: 1 },
      emissiveIntensity: 2.35,
      opacity: 0.94,
      roughnessOverride: 0.14,
      wetnessBoost: 0.28,
      angleFade: 0.22,
      layerOrder: 10,
    },
    {
      id: 'preset-puddle-nave',
      position: { x: 1.85, y: 0.05, z: 3.1 },
      size: { x: 5.6, y: 1.2, z: 4.8 },
      pattern: 'puddle',
      color: { r: 0.06, g: 0.08, b: 0.1, a: 1 },
      opacity: 0.86,
      roughnessOverride: 0.042,
      wetnessBoost: 0.9,
      angleFade: 0.55,
      layerOrder: 1,
    },
    {
      id: 'preset-puddle-west',
      position: { x: -2.35, y: 0.05, z: 6.4 },
      size: { x: 3.4, y: 1.2, z: 3.0 },
      pattern: 'puddle',
      color: { r: 0.1, g: 0.12, b: 0.14, a: 1 },
      opacity: 0.78,
      roughnessOverride: 0.05,
      wetnessBoost: 0.74,
      angleFade: 0.55,
      layerOrder: 1,
    },
    {
      id: 'preset-scorch-nave',
      position: { x: -2.35, y: 0.05, z: 1.35 },
      size: { x: 3.2, y: 1.2, z: 3.2 },
      pattern: 'scorch',
      color: { r: 0.08, g: 0.06, b: 0.05, a: 1 },
      emissiveColor: { r: 1.0, g: 0.36, b: 0.08, a: 1 },
      emissiveIntensity: 2.1,
      opacity: 0.92,
      angleFade: 0.35,
      layerOrder: 5,
    },
    {
      id: 'preset-crack-rubble',
      position: { x: 2.8, y: 0.05, z: -0.35 },
      size: { x: 3.1, y: 1.2, z: 3.1 },
      pattern: 'crack',
      color: { r: 0.08, g: 0.07, b: 0.06, a: 1 },
      opacity: 0.88,
      angleFade: 0.3,
      layerOrder: 4,
    },
    {
      id: 'preset-impact-dais',
      position: { x: 0, y: 0.98, z: -5.0 },
      size: { x: 3.2, y: 1.4, z: 3.2 },
      pattern: 'impact-ring',
      color: { r: 0.15, g: 0.18, b: 0.22, a: 1 },
      emissiveColor: { r: 0.35, g: 0.82, b: 1.0, a: 1 },
      emissiveIntensity: 1.85,
      opacity: 0.9,
      angleFade: 0.35,
      layerOrder: 8,
    },
  ];

  // 9. Floating Golden Dust Motes drifting lazily inside the sunlit nave
  const moteCount = 96;
  const instanceData = new Float32Array(moteCount * BILLBOARD_INSTANCE_FLOATS);
  const dustBatch: InstancedBillboardBatch = {
    id: 'sanctuary-dust-motes',
    instanceData,
    instanceCount: moteCount,
    blendMode: 'additive',
    softFadeDistance: 0.65,
  };
  const moteSeeds = new Float32Array(moteCount * 4);
  for (let i = 0; i < moteCount; i++) {
    const s = i + 1;
    const rx = Math.sin(s * 12.9898) * 43758.5453;
    const ry = Math.sin(s * 78.233) * 43758.5453;
    const rz = Math.sin(s * 39.425) * 43758.5453;
    moteSeeds[i * 4] = (rx - Math.floor(rx) - 0.5) * 11.5;
    moteSeeds[i * 4 + 1] = 0.8 + (ry - Math.floor(ry)) * 6.8;
    moteSeeds[i * 4 + 2] = (rz - Math.floor(rz) - 0.5) * 18.0;
    moteSeeds[i * 4 + 3] = 0.5 + ((i * 17) % 10) * 0.11;
  }

  const up = { x: 0, y: 1, z: 0 };
  const updateAnimatedObjects = (_dt: number, time: number): void => {
    sacredOrb.transform.position.y = 3.05 + Math.sin(time * 1.45) * 0.22;
    sacredOrb.transform.rotation.fromAxisAngle(up, time * 0.45);
    for (let i = 0; i < shards.length; i++) {
      const sh = shards[i];
      if (!sh) continue;
      const a = time * 0.85 + (i * Math.PI * 2) / 3;
      sh.transform.position.set(
        Math.cos(a) * 1.35,
        3.05 + Math.sin(time * 1.8 + i * 2) * 0.26,
        -5.0 + Math.sin(a) * 1.35,
      );
      sh.transform.rotation.fromEuler(0.35 * Math.sin(time + i), a, 0.22);
    }

    for (let i = 0; i < moteCount; i++) {
      const bx = moteSeeds[i * 4] ?? 0;
      const by = moteSeeds[i * 4 + 1] ?? 2;
      const bz = moteSeeds[i * 4 + 2] ?? 0;
      const spd = moteSeeds[i * 4 + 3] ?? 1;
      const o = i * BILLBOARD_INSTANCE_FLOATS;
      instanceData[o] = bx + Math.sin(time * 0.28 * spd + i) * 0.65;
      instanceData[o + 1] = 0.6 + ((by + time * 0.12 * spd) % 7.2);
      instanceData[o + 2] = bz + Math.cos(time * 0.24 * spd + i * 1.7) * 0.65;
      instanceData[o + 3] = 0.055 + (i % 4) * 0.016;
      instanceData[o + 4] = 1.0;
      instanceData[o + 5] = 0.86;
      instanceData[o + 6] = 0.56;
      instanceData[o + 7] = 0.38 + 0.34 * Math.sin(time * 1.6 * spd + i * 3.1);
      instanceData[o + 8] = 0;
    }
  };

  updateAnimatedObjects(0, 0);
  return { initialDecals, dustBatch, updateAnimatedObjects };
}
