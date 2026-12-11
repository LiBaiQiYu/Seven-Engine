import { createSphereGeometry } from '@ure/geometry';
import { Vector3, clamp } from '@ure/math';
import { type IParticleSystem, ParticleEmitter } from '@ure/particles';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type TextureDesc,
  type TextureHandle,
  createProceduralPbrTextures,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { Heightmap } from '@ure/terrain';
import {
  WaterRippleField,
  WaterSurface,
  createWaterGridMesh,
  createWaterfallMesh,
} from '@ure/water';
import type { RiverWaterConfig, SevenWorldSceneConfig, WaterfallConfig } from './scene-schema';

export interface SevenWorldWaterSystem {
  readonly waterSurface: WaterSurface | null;
  readonly rippleField: WaterRippleField | null;
  readonly waterMat: Material | null;
  readonly update: (dt: number, time: number) => void;
  readonly appendBillboards: (out: InstancedBillboardBatch[]) => void;
}

function createMistParticleTexture(): TextureDesc {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = clamp(1 - Math.hypot((x - half) / half, (y - half) / half), 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 224;
      data[idx + 1] = 242;
      data[idx + 2] = 248;
      data[idx + 3] = Math.round(a * a * 215);
    }
  }
  return {
    id: 'sw:waterfall-mist',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  };
}

export function buildSevenWorldWater(
  config: SevenWorldSceneConfig,
  heightmap: Heightmap,
  scene: Scene,
  renderer: ForwardRenderer,
  particles: IParticleSystem,
  materials: Map<string, Material>,
): SevenWorldWaterSystem {
  const riverCfg = config.water.find((w): w is RiverWaterConfig => w.type === 'plane') ?? null;
  const fallCfg = config.water.find((w): w is WaterfallConfig => w.type === 'fall') ?? null;

  let waterSurface: WaterSurface | null = null;
  let rippleField: WaterRippleField | null = null;
  let plungeRippleField: WaterRippleField | null = null;
  let waterMat: Material | null = null;
  let waterfallCoreMat: Material | null = null;
  let waterfallVeilMat: Material | null = null;
  let plungePoolMat: Material | null = null;
  let interactionPixels: Uint8Array | null = null;
  let plungePixels: Uint8Array | null = null;

  // Dota 2 Wandering Waters calm deep-jade bathymetry (zero distracting caustics!)
  const shallowCol = { r: 0.058, g: 0.215, b: 0.235, a: 1 };
  const deepCol = { r: 0.014, g: 0.062, b: 0.095, a: 1 };

  if (riverCfg) {
    const minX = riverCfg.bounds[0][0];
    const minZ = riverCfg.bounds[0][1];
    const maxX = riverCfg.bounds[1][0];
    const maxZ = riverCfg.bounds[1][1];
    const width = maxX - minX;
    const depth = maxZ - minZ;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;

    const rippleRes = 128;
    rippleField = new WaterRippleField({
      resolution: rippleRes,
      minX: -18,
      minZ: -26,
      sizeX: 36,
      sizeZ: 46,
      waveStiffness: 0.22,
      damping: 0.942,
      foamDecay: 2.2,
    });
    rippleField.bakeShorelineFromHeightmap(
      (wx, wz) => heightmap.getHeightAt(wx, wz),
      riverCfg.y,
      2.6,
    );

    interactionPixels = new Uint8Array(rippleRes * rippleRes * 4);
    rippleField.packInteractionTexture(interactionPixels);
    const interTex = renderer.uploadTexture({
      id: 'sw:river-interaction',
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

    waterSurface = new WaterSurface({
      baseLevel: riverCfg.y,
      preset: 'stylizedRiver',
      chopScale: 0.045,
      shoreWaveDamping: 0.94,
      rippleField,
    });

    const riverMesh = createWaterGridMesh({
      id: 'sw:river-mesh',
      width,
      depth,
      segmentsX: 48,
      segmentsZ: 140,
      maxWaveHeightMargin: 1.5,
    });
    renderer.uploadMesh(riverMesh);

    waterMat = new Material({
      id: 'mat:sw-river',
      name: 'SevenWorldRiver',
      shadingModel: 'water',
      ssrIntensity: 0.95,
      water: {
        shallowColor: shallowCol,
        deepColor: deepCol,
        absorptionRgb: [0.58, 0.25, 0.175],
        ior: 1.333,
        fresnelF0: 0.042,
        fresnelPower: 4.4,
        refractionStrength: 0.18,
        chromaticDispersion: 0.015,
        normalDetailScaleA: 0.54,
        normalDetailScaleB: 1.24,
        normalDetailStrength: 0.115,
        normalScrollA: [
          riverCfg.flowDir[0] * riverCfg.flowSpeed * 0.22,
          riverCfg.flowDir[2] * riverCfg.flowSpeed * 0.34,
        ],
        normalScrollB: [
          riverCfg.flowDir[0] * riverCfg.flowSpeed * 0.16 - 0.02,
          riverCfg.flowDir[2] * riverCfg.flowSpeed * 0.48,
        ],
        causticsScale: 0.78,
        causticsIntensity: 0.0,
        causticsSpeed: 0.65,
        causticsDepthFade: 0.76,
        foamCrestThreshold: 0.84,
        foamCrestIntensity: 0.06,
        foamShoreWidth: 0.24,
        foamShoreIntensity: 0.32,
        foamNoiseScale: 1.2,
        shoreWaveDamping: 0.94,
        interactionTexture: interTex,
        interactionBounds: [-18, -26, 36, 46],
      },
    });
    if (waterMat.water) {
      waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
    }
    materials.set(waterMat.id, waterMat);

    const riverNode = scene.createNode({
      id: 'sw:river-surface',
      name: 'RiverSurface',
      renderable: {
        meshId: riverMesh.id,
        materialId: waterMat.id,
        localBounds: riverMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    riverNode.transform.setPosition(cx, riverCfg.y, cz);
    riverNode.transform.markDirty();
  }

  let mistEmitter: ParticleEmitter | null = null;
  let sprayEmitter: ParticleEmitter | null = null;
  let mistTexHandle: TextureHandle | null = null;
  const boilNodes: { node: SceneNode; baseY: number; baseScale: number; phase: number }[] = [];
  let plungeRippleAccum = 0;

  if (fallCfg) {
    const fallW = fallCfg.x[1] - fallCfg.x[0];
    const fallH = fallCfg.topY - fallCfg.bottomY;
    const fallCx = (fallCfg.x[0] + fallCfg.x[1]) * 0.5;
    const poolY = fallCfg.bottomY + 0.55;

    // 1A. Core 3D Sculpted Volumetric Fluid Waterfall (7 fluted water jets + wrapped 3D side thickness)
    const coreMesh = createWaterfallMesh({
      id: 'sw:waterfall-core',
      width: fallW + 0.4,
      height: fallH + 0.45,
      throwDistance: 2.3,
      lipLead: 0.32,
      columnCount: 7,
      columnDepth: 0.64,
      edgeWrapDepth: 0.85,
      segmentsX: 48,
      segmentsY: 28,
    });
    renderer.uploadMesh(coreMesh);

    waterfallCoreMat = new Material({
      id: 'mat:sw-waterfall-core',
      name: 'SevenWorldFluidWaterfallCore',
      shadingModel: 'water',
      alphaMode: 'blend',
      doubleSided: true,
      ssrIntensity: 0.42,
      water: {
        waterfallMode: true,
        waterfallFlowSpeed: 2.35,
        waterfallFoamIntensity: 0.72,
        shallowColor: shallowCol,
        deepColor: deepCol,
        absorptionRgb: [0.58, 0.25, 0.175],
        ior: 1.333,
        refractionStrength: 0.85,
        foamColor: { r: 0.82, g: 0.86, b: 0.84, a: 1 },
      },
      castShadow: false,
      receiveShadow: false,
    });
    materials.set(waterfallCoreMat.id, waterfallCoreMat);

    const coreNode = scene.createNode({
      id: 'sw:waterfall-core-node',
      name: 'WaterfallCoreCascade',
      renderable: {
        meshId: coreMesh.id,
        materialId: waterfallCoreMat.id,
        localBounds: coreMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    coreNode.transform.setPosition(fallCx, fallCfg.topY - 0.01, fallCfg.z);
    coreNode.transform.markDirty();

    // 1B. Outer Translucent Aerated Spray Veil (+0.38m forward for genuine 3D stereo parallax!)
    const veilMesh = createWaterfallMesh({
      id: 'sw:waterfall-veil',
      width: fallW - 0.6,
      height: fallH + 0.35,
      throwDistance: 2.85,
      lipLead: 0.12,
      columnCount: 5,
      columnDepth: 0.72,
      edgeWrapDepth: 0.6,
      segmentsX: 36,
      segmentsY: 22,
    });
    renderer.uploadMesh(veilMesh);

    waterfallVeilMat = new Material({
      id: 'mat:sw-waterfall-veil',
      name: 'SevenWorldFluidWaterfallVeil',
      shadingModel: 'water',
      alphaMode: 'blend',
      doubleSided: true,
      ssrIntensity: 0.2,
      water: {
        waterfallMode: true,
        waterfallFlowSpeed: 3.1,
        waterfallFoamIntensity: 0.58,
        shallowColor: shallowCol,
        deepColor: deepCol,
        absorptionRgb: [0.58, 0.25, 0.175],
        ior: 1.333,
        refractionStrength: 0.55,
        foamColor: { r: 0.84, g: 0.88, b: 0.86, a: 1 },
      },
      castShadow: false,
      receiveShadow: false,
    });
    materials.set(waterfallVeilMat.id, waterfallVeilMat);

    const veilNode = scene.createNode({
      id: 'sw:waterfall-veil-node',
      name: 'WaterfallSprayVeil',
      renderable: {
        meshId: veilMesh.id,
        materialId: waterfallVeilMat.id,
        localBounds: veilMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    veilNode.transform.setPosition(fallCx, fallCfg.topY - 0.06, fallCfg.z + 0.24);
    veilNode.transform.markDirty();

    // 2. Sculpted Wet Cliff Divider Boulders along the waterfall brink (breaks rectangular silhouette!)
    const rockMesh = createSphereGeometry({
      id: 'sw:waterfall-brink-rock',
      radius: 1.0,
      widthSegments: 10,
      heightSegments: 8,
    });
    renderer.uploadMesh(rockMesh);
    const cliffRockPack = createProceduralPbrTextures('sw:wf-rock', 'cliff-rock', 128);
    const cliffRockMat = new Material({
      id: 'mat:sw-wf-rock',
      shadingModel: 'pbr',
      baseColor: { r: 0.68, g: 0.72, b: 0.7, a: 1 },
      baseColorTexture: renderer.uploadTexture(cliffRockPack.albedo),
      normalTexture: renderer.uploadTexture(cliffRockPack.normal),
      metallicRoughnessTexture: renderer.uploadTexture(cliffRockPack.metallicRoughness),
      metallic: 0.05,
      roughness: 0.48,
      wetness: 0.72,
      stylized: { triplanarScale: 0.55 },
      castShadow: true,
      receiveShadow: true,
    });
    materials.set(cliffRockMat.id, cliffRockMat);

    const brinkBoulders: readonly [number, number, number, number, number, number][] = [
      [-11.8, fallCfg.topY - 0.2, fallCfg.z + 0.2, 2.3, 1.5, 1.8],
      [-5.2, fallCfg.topY - 0.45, fallCfg.z + 0.15, 1.45, 0.95, 1.25],
      [3.6, fallCfg.topY - 0.4, fallCfg.z + 0.1, 1.65, 1.05, 1.35],
      [11.9, fallCfg.topY - 0.18, fallCfg.z + 0.25, 2.4, 1.55, 1.85],
      [-10.8, poolY - 0.3, fallCfg.z + 2.8, 2.2, 1.4, 2.0],
      [10.9, poolY - 0.25, fallCfg.z + 2.9, 2.3, 1.45, 2.1],
    ];
    brinkBoulders.forEach((b, idx) => {
      const rn = scene.createNode({
        id: `sw:wf-boulder:${idx}`,
        name: `WaterfallBoulder_${idx}`,
        renderable: {
          meshId: rockMesh.id,
          materialId: cliffRockMat.id,
          localBounds: rockMesh.bounds,
          castShadow: true,
          receiveShadow: true,
        },
      });
      rn.transform.setPosition(b[0], b[1], b[2]);
      rn.transform.setScale(b[3], b[4], b[5]);
      rn.transform.rotation.fromAxisAngle(Vector3.UP, idx * 1.15);
      rn.transform.markDirty();
    });

    // 3. 3D Churning Plunge Foam Rollers along impact line (hides sharp sheet-to-pool intersection!)
    const boilMat = new Material({
      id: 'mat:sw-wf-boil',
      shadingModel: 'pbr',
      alphaMode: 'blend',
      depthWrite: false,
      baseColor: { r: 0.74, g: 0.8, b: 0.78, a: 0.58 },
      emissiveColor: { r: 0.06, g: 0.1, b: 0.1, a: 1 },
      metallic: 0.0,
      roughness: 0.86,
      castShadow: false,
      receiveShadow: false,
    });
    materials.set(boilMat.id, boilMat);
    const boilCount = 9;
    for (let i = 0; i < boilCount; i++) {
      const u = (i + 0.5) / boilCount;
      const bx = fallCx + (u - 0.5) * (fallW - 2.0);
      const bz = fallCfg.z + 2.4 + Math.sin(i * 1.9) * 0.45;
      const baseScale = 1.45 + (i % 3) * 0.28;
      const bn = scene.createNode({
        id: `sw:wf-boil:${i}`,
        name: `WaterfallBoil_${i}`,
        renderable: {
          meshId: rockMesh.id,
          materialId: boilMat.id,
          localBounds: rockMesh.bounds,
          castShadow: false,
          receiveShadow: false,
        },
      });
      bn.transform.setPosition(bx, poolY - 0.15, bz);
      bn.transform.setScale(baseScale * 1.35, baseScale * 0.42, baseScale * 0.95);
      bn.transform.markDirty();
      boilNodes.push({ node: bn, baseY: poolY - 0.15, baseScale, phase: i * 1.1 });
    }

    // 4. Real Fluid Plunge Pool with live turbulent impact ripple field
    const plungeRes = 64;
    plungeRippleField = new WaterRippleField({
      resolution: plungeRes,
      minX: fallCx - 16,
      minZ: fallCfg.z,
      sizeX: 32,
      sizeZ: 28,
      waveStiffness: 0.24,
      damping: 0.935,
      foamDecay: 2.0,
    });
    plungeRippleField.bakeShorelineFromHeightmap(
      (wx, wz) => heightmap.getHeightAt(wx, wz),
      poolY,
      2.6,
    );
    plungePixels = new Uint8Array(plungeRes * plungeRes * 4);
    plungeRippleField.packInteractionTexture(plungePixels);
    const plungeInterTex = renderer.uploadTexture({
      id: 'sw:plunge-interaction',
      width: plungeRes,
      height: plungeRes,
      format: 'rgba8',
      data: plungePixels,
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
    });

    const poolMesh = createWaterGridMesh({
      id: 'sw:waterfall-pool-grid',
      width: fallW + 8,
      depth: 26,
      segmentsX: 28,
      segmentsZ: 32,
      maxWaveHeightMargin: 1.2,
    });
    renderer.uploadMesh(poolMesh);

    plungePoolMat = new Material({
      id: 'mat:sw-waterfall-pool',
      name: 'SevenWorldFluidPlungePool',
      shadingModel: 'water',
      ssrIntensity: 0.8,
      water: {
        shallowColor: shallowCol,
        deepColor: deepCol,
        absorptionRgb: [0.58, 0.25, 0.175],
        ior: 1.333,
        fresnelF0: 0.042,
        fresnelPower: 4.4,
        refractionStrength: 0.24,
        chromaticDispersion: 0.015,
        normalDetailScaleA: 0.54,
        normalDetailScaleB: 1.32,
        normalDetailStrength: 0.22,
        normalScrollA: [0.04, 0.36],
        normalScrollB: [-0.05, 0.48],
        causticsScale: 0.72,
        causticsIntensity: 0.0,
        causticsSpeed: 0.8,
        causticsDepthFade: 0.7,
        foamCrestThreshold: 0.7,
        foamCrestIntensity: 0.26,
        foamShoreWidth: 0.65,
        foamShoreIntensity: 0.65,
        foamNoiseScale: 1.15,
        shoreWaveDamping: 0.88,
        interactionTexture: plungeInterTex,
        interactionBounds: [fallCx - 16, fallCfg.z, 32, 28],
      },
      castShadow: false,
      receiveShadow: false,
    });
    if (waterSurface && plungePoolMat.water) {
      waterSurface.packUniforms(
        plungePoolMat.water.gerstnerWaves,
        plungePoolMat.water.gerstnerParams,
      );
    }
    materials.set(plungePoolMat.id, plungePoolMat);

    const poolNode = scene.createNode({
      id: 'sw:waterfall-plunge-pool',
      name: 'WaterfallPlungePool',
      renderable: {
        meshId: poolMesh.id,
        materialId: plungePoolMat.id,
        localBounds: poolMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    poolNode.transform.setPosition(fallCx, poolY, fallCfg.z + 13.5);
    poolNode.transform.markDirty();

    // 5. Dual Particle Layers: Falling Airborne Water Spray + Rising Plunge Mist Clouds
    mistTexHandle = renderer.uploadTexture(createMistParticleTexture());
    mistEmitter = new ParticleEmitter({
      id: 'sw:waterfall-mist-emitter',
      maxParticles: 180,
      position: { x: fallCx, y: poolY + 0.55, z: fallCfg.z + 2.65 },
      emissionRate: 48,
      minLifetime: 1.2,
      maxLifetime: 2.5,
      minSpeed: 1.2,
      maxSpeed: 2.8,
      velocityDirection: { x: 0, y: 0.72, z: 0.68 },
      velocitySpread: 0.72,
      acceleration: { x: 0, y: 0.35, z: 0.32 },
      drag: 0.58,
      minSize: 2.0,
      maxSize: 4.4,
      shape: { kind: 'box', halfExtents: { x: fallW * 0.45, y: 0.45, z: 0.9 } },
      blendMode: 'alpha',
      colorOverLifetime: [
        { time: 0, color: { r: 0.76, g: 0.82, b: 0.8, a: 0.0 } },
        { time: 0.25, color: { r: 0.8, g: 0.86, b: 0.84, a: 0.36 } },
        { time: 0.72, color: { r: 0.75, g: 0.81, b: 0.8, a: 0.18 } },
        { time: 1, color: { r: 0.7, g: 0.76, b: 0.76, a: 0.0 } },
      ],
    });
    sprayEmitter = new ParticleEmitter({
      id: 'sw:waterfall-spray-emitter',
      maxParticles: 140,
      position: { x: fallCx, y: fallCfg.topY - 0.4, z: fallCfg.z + 1.35 },
      emissionRate: 52,
      minLifetime: 0.55,
      maxLifetime: 1.05,
      minSpeed: 2.2,
      maxSpeed: 4.4,
      velocityDirection: { x: 0, y: -0.82, z: 0.57 },
      velocitySpread: 0.36,
      acceleration: { x: 0, y: -9.5, z: 0.4 },
      drag: 0.15,
      minSize: 0.35,
      maxSize: 0.95,
      shape: { kind: 'box', halfExtents: { x: fallW * 0.44, y: 0.2, z: 0.45 } },
      blendMode: 'alpha',
      colorOverLifetime: [
        { time: 0, color: { r: 0.82, g: 0.87, b: 0.85, a: 0.0 } },
        { time: 0.18, color: { r: 0.86, g: 0.9, b: 0.88, a: 0.5 } },
        { time: 0.82, color: { r: 0.78, g: 0.84, b: 0.82, a: 0.28 } },
        { time: 1, color: { r: 0.74, g: 0.8, b: 0.78, a: 0.0 } },
      ],
    });
    particles.addEmitter(mistEmitter);
    particles.addEmitter(sprayEmitter);
  }

  return {
    waterSurface,
    rippleField,
    waterMat,
    update: (dt: number, time: number) => {
      if (rippleField && waterSurface && waterMat?.water && interactionPixels) {
        rippleField.step(dt);
        rippleField.packInteractionTexture(interactionPixels);
        renderer.updateTexture('sw:river-interaction', interactionPixels);
        waterMat.water.time = time;
        waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
      }
      if (waterfallCoreMat?.water) waterfallCoreMat.water.time = time;
      if (waterfallVeilMat?.water) waterfallVeilMat.water.time = time;
      if (plungePoolMat?.water) plungePoolMat.water.time = time;

      // Animate 3D plunge boil rollers
      for (let i = 0; i < boilNodes.length; i++) {
        const b = boilNodes[i];
        if (!b) continue;
        const pulse = Math.sin(time * 4.4 + b.phase);
        const s = b.baseScale * (1 + pulse * 0.14);
        b.node.transform.position.y = b.baseY + Math.cos(time * 3.8 + b.phase) * 0.12;
        b.node.transform.setScale(s * 1.35, s * 0.42, s * 0.95);
        b.node.transform.markDirty();
      }

      // Continuously inject plunging water wakes radiating across the lower basin!
      if (plungeRippleField && plungePixels && fallCfg) {
        plungeRippleAccum += dt;
        if (plungeRippleAccum >= 0.16) {
          plungeRippleAccum = 0;
          const fallW = fallCfg.x[1] - fallCfg.x[0];
          const fallCx = (fallCfg.x[0] + fallCfg.x[1]) * 0.5;
          const rx = fallCx + Math.sin(time * 5.7) * (fallW * 0.38);
          plungeRippleField.applyBodyInteraction({
            x: rx,
            z: fallCfg.z + 2.6,
            radius: 1.5,
            submergedVolume: 1.8,
            vy: -3.6,
            energy: 1.25,
          });
        }
        plungeRippleField.step(dt);
        plungeRippleField.packInteractionTexture(plungePixels);
        renderer.updateTexture('sw:plunge-interaction', plungePixels);
      }
    },
    appendBillboards: (out: InstancedBillboardBatch[]) => {
      if (mistEmitter && mistEmitter.activeCount > 0) {
        out.push({
          id: 'sw:waterfall-mist-batch',
          instanceData: mistEmitter.getActiveInstanceSlice(),
          instanceCount: mistEmitter.activeCount,
          texture: mistTexHandle,
          blendMode: 'alpha',
          softFadeDistance: 1.6,
        });
      }
      if (sprayEmitter && sprayEmitter.activeCount > 0) {
        out.push({
          id: 'sw:waterfall-spray-batch',
          instanceData: sprayEmitter.getActiveInstanceSlice(),
          instanceCount: sprayEmitter.activeCount,
          texture: mistTexHandle,
          blendMode: 'alpha',
          softFadeDistance: 0.9,
        });
      }
    },
  };
}
