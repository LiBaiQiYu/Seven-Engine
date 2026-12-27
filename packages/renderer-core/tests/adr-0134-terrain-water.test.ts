import { describe, expect, it, vi } from 'vitest';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { Frustum, Matrix3, Matrix4, Vector3 } from '@ure/math';
import {
  Material,
  RenderQueue,
  ScreenSpaceDataPipeline,
  WaterRenderPass,
  createDefaultEnvironment,
  createDefaultWaterMaterialParams,
  createEmptyFrameStats,
  createTerrainAtlasTextures,
  createTerrainSplatParams,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
  type CsmFrameData,
  type IRenderBackend,
  type MeshHandle,
  type RenderPassContext,
  type ShadowMapHandle,
} from '../src';

describe('ADR-0134 terrain aspect, shoreline wetness, river-cobble preset & lit water', () => {
  it('defaults and clamps new TerrainSplatParams and WaterMaterialParams fields', () => {
    const defSplat = createTerrainSplatParams();
    expect(defSplat.layerTileAspect).toEqual([1, 1]);
    expect(defSplat.shoreWetLevel).toBe(0);
    expect(defSplat.shoreWetBandHeight).toBe(0);
    expect(defSplat.shoreWetStrength).toBe(0);

    const clampedSplat = createTerrainSplatParams({
      layerTileAspect: [0, -2],
      shoreWetLevel: -0.3,
      shoreWetBandHeight: -1,
      shoreWetStrength: 2.5,
    });
    expect(clampedSplat.layerTileAspect).toEqual([0.05, 0.05]);
    expect(clampedSplat.shoreWetLevel).toBe(-0.3);
    expect(clampedSplat.shoreWetBandHeight).toBe(0);
    expect(clampedSplat.shoreWetStrength).toBe(1);

    const defWater = createDefaultWaterMaterialParams();
    expect(defWater.reflectionTint).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(defWater.reflectionIntensity).toBe(1);
    expect(defWater.shoreEdgeDarken).toBe(0);
    expect(defWater.shoreDarkenWidth).toBe(0.65);

    const riverWater = createDefaultWaterMaterialParams({
      reflectionTint: { r: 0.56, g: 0.74, b: 0.8, a: 1 },
      reflectionIntensity: 0.82,
      shoreEdgeDarken: 0.42,
      shoreDarkenWidth: 0.72,
    });
    expect(riverWater.reflectionTint).toEqual({ r: 0.56, g: 0.74, b: 0.8, a: 1 });
    expect(riverWater.reflectionIntensity).toBe(0.82);
    expect(riverWater.shoreEdgeDarken).toBe(0.42);
    expect(riverWater.shoreDarkenWidth).toBe(0.72);
  });

  it('generates valid river-cobble samples and enables maxAnisotropy=8 on terrain atlases', () => {
    expect(getPresetNormalStrength('river-cobble')).toBe(3.2);
    const s = { r: 0, g: 0, b: 0, metallic: 0, roughness: 0, height: 0 };
    const heights: number[] = [];
    for (let i = 0; i < 8; i++) {
      evaluateProceduralMaterialSample('river-cobble', i * 0.13, i * 0.19, s);
      expect(s.r).toBeGreaterThanOrEqual(0);
      expect(s.r).toBeLessThanOrEqual(255);
      expect(s.roughness).toBeGreaterThanOrEqual(0.44);
      expect(s.roughness).toBeLessThanOrEqual(0.96);
      expect(s.height).toBeGreaterThanOrEqual(0.05);
      expect(s.height).toBeLessThanOrEqual(0.98);
      heights.push(s.height);
    }
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.15);

    const atlas = createTerrainAtlasTextures(
      'adr0134-test',
      ['moss-grass', 'packed-dirt', 'stone-flagstone', 'river-cobble'],
      16,
    );
    expect(atlas.albedoAtlas.maxAnisotropy).toBe(8);
    expect(atlas.normalHeightAtlas.maxAnisotropy).toBe(8);
  });

  it('forwards csm, localShadowMap, and localShadows from WaterRenderPass', () => {
    const drawMeshPrimitive = vi.fn();
    const backend = {
      setPipelineState: vi.fn(),
      drawMeshPrimitive,
    } as unknown as IRenderBackend;
    const queue = new RenderQueue();
    const mesh: MeshHandle = {
      id: 'water-mesh',
      primitiveCount: 1,
      vertexCount: 4,
      triangleCount: 2,
    };
    const mat = new Material({ id: 'w', shadingModel: 'water', receiveShadow: true });
    const vp = new Matrix4();
    const camera = {
      viewMatrix: new Matrix4(),
      projectionMatrix: vp,
      viewProjectionMatrix: vp,
      frustum: new Frustum().setFromViewProjection(vp),
      worldPosition: Vector3.ZERO,
      near: 0.1,
      far: 100,
    };
    queue.submit({ mesh, material: mat, worldMatrix: new Matrix4(), castShadow: false }, camera);
    const shadowMap: ShadowMapHandle = { id: 'csm-map', resolution: 1024 };
    const localShadowMap: ShadowMapHandle = { id: 'local-map', resolution: 512 };
    const csm: CsmFrameData = {
      cascadeCount: 3,
      cascadeMatrices: [new Matrix4(), new Matrix4(), new Matrix4(), new Matrix4()],
      matrices: new Float32Array(64),
      splitDepths: new Float32Array([12, 32, 88, 120]),
      blendFraction: 0.14,
      atlasResolution: 1024,
    };
    const stats = createEmptyFrameStats();
    const screenSpace = new ScreenSpaceDataPipeline();
    screenSpace.beginFrame(backend, stats, {
      sceneTarget: null,
      sceneCopyTarget: null,
      distortionTarget: null,
      hasSceneSurfaceAttachment: false,
      hasSceneDepthCopy: false,
      sceneColorPyramidEnabled: false,
      sceneColorPyramidMips: 0,
    });
    const ctx: RenderPassContext = {
      backend,
      camera,
      unjitteredCamera: camera,
      jitterNdcX: 0,
      jitterNdcY: 0,
      taaFrameIndex: 0,
      viewport: computeViewportMetrics(
        { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
        QUALITY_PRESETS.balanced,
      ),
      environment: createDefaultEnvironment(),
      queue,
      stats,
      scratchNormalMatrix: new Matrix3(),
      shadowMap,
      lightViewProjection: vp,
      csm,
      localShadowMap,
      localShadows: null,
      sceneTarget: null,
      sceneCopyTarget: null,
      hasSceneDepthCopy: false,
      sceneDepthCopyValid: false,
      waterRendered: false,
      distortionTarget: null,
      activeDistortion: null,
      activeOverlay: null,
      acquireTransientTarget: () => {
        throw new Error('unused');
      },
      screenSpace,
      applyOutputEncodingInMainPass: true,
      decals: [],
      billboardBatches: [],
      ribbonBatches: [],
      grassBatches: [],
      instancedMeshBatches: [],
      debugLines: null,
    };

    new WaterRenderPass().execute(ctx);
    expect(drawMeshPrimitive).toHaveBeenCalledTimes(1);
    const cmd = drawMeshPrimitive.mock.calls[0]?.[0];
    expect(cmd.csm).toBe(csm);
    expect(cmd.localShadowMap).toBe(localShadowMap);
  });
});
