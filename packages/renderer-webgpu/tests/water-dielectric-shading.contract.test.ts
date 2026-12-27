import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from '@ure/math';
import {
  Material,
  createDefaultEnvironment,
  waterDebugViewToInt,
  type DrawPrimitiveCommand,
  type RenderCameraView,
} from '@ure/renderer-core';
import { WaterUniforms } from '../src/water-uniforms';
import { WGSL_WATER } from '../src/wgsl-water';
import { WGSL_WATER_DETAIL } from '../src/wgsl-water-detail';
import { WGSL_WATER_LIGHTING } from '../src/wgsl-water-lighting';

describe('WebGPU dielectric water shading & local debug view contract', () => {
  it('matches WebGL2 Fresnel-weighted specular, normal filtering and roughness variation', () => {
    expect(WGSL_WATER_DETAIL).toContain('fn waterFresnelSchlick');
    expect(WGSL_WATER_DETAIL).toContain('fn evaluateWaterSpecularFresnelGGX');
    expect(WGSL_WATER_LIGHTING).toContain('WaterDynamicLightResult');
    expect(WGSL_WATER_LIGHTING).toContain('evaluateWaterSpecularFresnelGGX');
    expect(WGSL_WATER_LIGHTING).not.toContain('(0.38+0.62*fresnel)');
    expect(WGSL_WATER_LIGHTING).toContain('clamp(specRough*1.8,0.16,0.28)');
    expect(WGSL_WATER_LIGHTING).toContain('let horizDist=length(pr.xz-pos.xz);');
    expect(WGSL_WATER_LIGHTING).toContain('let vertFalloff=');
    expect(WGSL_WATER).toContain('let dynScatter =');
    expect(WGSL_WATER).toContain(
      'let nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2);',
    );
    expect(WGSL_WATER).toContain('evaluateWaterSpecularFresnelGGX(N, V, L, specRough, effF0)');
    expect(WGSL_WATER).not.toContain('(0.28+0.72*effFresnel)');
    expect(WGSL_WATER_DETAIL).toContain('exp(-camDist * 0.06)');
    expect(WGSL_WATER).toContain('let camDistM = camDist / max(u.params[2].w, 1e-4);');
    expect(WGSL_WATER).toContain('mapNA.xy * 0.64 + mapNB.xy * 0.36');
    expect(WGSL_WATER).toContain('mapFade = 1.0 - smoothstep(20.0, 64.0, camDistM) * 0.45');
    expect(WGSL_WATER).toContain('smoothstep(6.0, 48.0, camDistM)');
    expect(WGSL_WATER).toContain('waveRough * 0.22');
  });

  it('packs the debug view code into the existing 288-float uniform block and exposes all branches', () => {
    expect(WGSL_WATER).toContain('let debugView = i32(u.riverC.z + 0.5);');
    expect(WGSL_WATER).toContain('if (debugView > 0)');
    expect(WGSL_WATER).toContain('debugView == 1');
    expect(WGSL_WATER).toContain('debugView == 8');
    expect(WGSL_WATER).toContain('vec3f(0.0)');
    expect(WGSL_WATER).toContain('let directSpec = sunGlitter + dynSpecular;');
    expect(WGSL_WATER).toContain('vec4f(encode(dbgCol), 1.0)');
    expect(WGSL_WATER).toContain('packSurface(N, specRough, 0.0)');
    expect(WGSL_WATER).toContain('dbgCol = nEnc * nEnc;');
    expect(WGSL_WATER).not.toContain('linearToSrgb(clamp(reflectCol');
    expect(WGSL_WATER).not.toContain('linearToSrgb(directSpec');

    const env = createDefaultEnvironment();
    const vp = new Matrix4();
    const camera = {
      viewMatrix: new Matrix4(),
      projectionMatrix: vp,
      viewProjectionMatrix: vp,
      worldPosition: new Vector3(0, 4, 8),
      near: 0.1,
      far: 200,
    } as unknown as RenderCameraView;
    const material = new Material({
      id: 'water-debug-test',
      shadingModel: 'water',
      water: { debugView: 'environment-reflection' },
    });
    const water = material.water;
    if (!water) throw new Error('Expected water params');
    const cmd = {
      material,
      environment: env,
      camera,
      modelMatrix: new Matrix4(),
      applyOutputEncoding: false,
    } as unknown as DrawPrimitiveCommand;
    const data = new WaterUniforms().pack(cmd, water, false, false, false, false, false, false);
    expect(data.length).toBe(288);
    expect(data[284]).toBeCloseTo(water.sunGlitterIntensity, 5);
    expect(data[285]).toBeCloseTo(water.turbidity, 5);
    expect(data[286]).toBe(waterDebugViewToInt('environment-reflection'));
    expect(data[287]).toBe(0);

    water.debugView = 'normal';
    const normalData = new WaterUniforms().pack(
      cmd,
      water,
      false,
      false,
      false,
      false,
      false,
      false,
    );
    expect(normalData[286]).toBe(waterDebugViewToInt('normal'));
  });
});
