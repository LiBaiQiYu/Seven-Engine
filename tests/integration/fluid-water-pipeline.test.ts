import { PerspectiveCamera } from '@ure/camera';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { Matrix4, Vector3, degToRad } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  ForwardRenderer,
  Material,
  MockRenderBackend,
} from '@ure/renderer-core';
import { Heightmap } from '@ure/terrain';
import { WaterRippleField, WaterSurface, createWaterGridMesh } from '@ure/water';
import { describe, expect, it } from 'vitest';

describe('Integration: Fluid Ocean Pipeline (@ure/water + @ure/terrain + @ure/renderer-core)', () => {
  it('connects terrain shoreline baking, WaterRenderPass, soft-particle depth reuse, and UnderwaterPostProcess', () => {
    const heights = new Float32Array(9 * 9);
    for (let z = 0; z < 9; z++) {
      for (let x = 0; x < 9; x++) {
        // West bank dry (+2m), east lagoon deep (-4m)
        heights[z * 9 + x] = 2 - (x / 8) * 6;
      }
    }
    const heightmap = new Heightmap({
      widthSamples: 9,
      depthSamples: 9,
      worldWidth: 32,
      worldDepth: 32,
      heights,
      originX: -16,
      originZ: -16,
    });

    const ripples = new WaterRippleField({
      resolution: 32,
      minX: -16,
      minZ: -16,
      sizeX: 32,
      sizeZ: 32,
    });
    ripples.bakeShorelineFromHeightmap((x, z) => heightmap.getHeightAt(x, z), 0, 2.5);
    ripples.addImpulse(6, 0, 2, 0.8, 0.9);
    ripples.step(1 / 60);

    const water = new WaterSurface({ baseLevel: 0, preset: 'coastal', rippleField: ripples });
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const pixels = new Uint8Array(32 * 32 * 4);
    ripples.packInteractionTexture(pixels);
    const interTex = renderer.uploadTexture({
      id: 'int:water-inter',
      width: 32,
      height: 32,
      format: 'rgba8',
      data: pixels,
    });

    const waterMesh = renderer.uploadMesh(
      createWaterGridMesh({ id: 'int:ocean', width: 32, depth: 32, segmentsX: 16, segmentsZ: 16 }),
    );
    const waterMat = new Material({
      id: 'int:water-mat',
      shadingModel: 'water',
      water: { interactionTexture: interTex, interactionBounds: [-16, -16, 32, 32] },
    });
    if (waterMat.water) {
      water.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
    }

    const camera = new PerspectiveCamera({ fovY: degToRad(55), near: 0.1, far: 100 });
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    camera.applyViewport(vp);

    // 1. Above-water frame: WaterRenderPass + soft splash particles share ONE sceneCopy blit!
    camera.position.set(6, 3.5, 8);
    camera.lookAt(new Vector3(0, 0, 0));
    const splashData = new Float32Array(6 * BILLBOARD_INSTANCE_FLOATS);
    const aboveStats = renderer.renderFrame(
      camera.getViewSnapshot(),
      vp,
      [{ mesh: waterMesh, material: waterMat, worldMatrix: new Matrix4() }],
      undefined,
      0xffffffff,
      [
        {
          id: 'int:spray',
          instanceData: splashData,
          instanceCount: 6,
          blendMode: 'alpha',
          softFadeDistance: 0.8,
        },
      ],
    );

    expect(aboveStats.waterCalls).toBe(1);
    expect(backend.recordedWaterDraws).toBe(1);
    expect(backend.framebufferCopies).toBe(1);
    expect(backend.recordedSoftBillboardBatches).toBe(1);
    expect(backend.postProcessHadUnderwater).toBe(false);

    // 2. Underwater dive frame: camera drops below live Gerstner surface -> activates UnderwaterPostProcess
    camera.position.set(6, -1.8, 2);
    camera.lookAt(new Vector3(2, -0.5, 0));
    const subDepth = water.getSubmersionDepth(
      camera.position.x,
      camera.position.y,
      camera.position.z,
      0.5,
    );
    expect(subDepth).toBeGreaterThan(0.5);

    renderer.environment.underwater.enabled = true;
    renderer.environment.underwater.submersion = 1;
    renderer.environment.underwater.waterLevel = water.sampleHeightAt(6, 2, 0.5);

    renderer.renderFrame(camera.getViewSnapshot(), vp, [
      { mesh: waterMesh, material: waterMat, worldMatrix: new Matrix4() },
    ]);
    expect(backend.postProcessHadUnderwater).toBe(true);

    renderer.dispose();
    expect(backend.liveFramebuffers.size).toBe(0);
  });
});
