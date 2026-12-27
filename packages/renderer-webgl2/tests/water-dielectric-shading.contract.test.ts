import { describe, expect, it } from 'vitest';
import { WATER_DEBUG_VIEWS } from '@ure/renderer-core';
import { WATER_NOISE_AND_CAUSTICS_CHUNK } from '../src/water-chunks';
import { WATER_LIGHTING_CHUNK } from '../src/water-lighting-chunk';
import { WATER_FRAGMENT_SHADER } from '../src/water-shader';

describe('WebGL2 dielectric water shading & local debug view contract', () => {
  it('weights solar and dynamic specular by Schlick Fresnel instead of ad-hoc reflectance', () => {
    expect(WATER_NOISE_AND_CAUSTICS_CHUNK).toContain('waterFresnelSchlick');
    expect(WATER_NOISE_AND_CAUSTICS_CHUNK).toContain('evaluateWaterSpecularFresnelGGX');
    expect(WATER_LIGHTING_CHUNK).toContain('evaluateWaterSpecularFresnelGGX');
    expect(WATER_LIGHTING_CHUNK).toContain('out vec3 outSpecular');
    expect(WATER_LIGHTING_CHUNK).not.toContain('(0.38 + 0.62 * fresnel)');
    // Warm point-light reflection stays broad/liquid and scatters around elevated lamps by horizontal footprint.
    expect(WATER_LIGHTING_CHUNK).toContain('clamp(specRough * 1.8, 0.16, 0.28)');
    expect(WATER_LIGHTING_CHUNK).toContain('float horizDist = length(pr.xz - worldPos.xz);');
    expect(WATER_LIGHTING_CHUNK).toContain('exp(-max(horizDist - 0.6, 0.0) * 0.16)');
    expect(WATER_LIGHTING_CHUNK).toContain('float vertFalloff =');
    expect(WATER_FRAGMENT_SHADER).toContain('vec3 dynScatter =');
    expect(WATER_FRAGMENT_SHADER).toContain(
      'float nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2);',
    );
    expect(WATER_FRAGMENT_SHADER).toContain(
      'evaluateWaterSpecularFresnelGGX(N, V, L, specRough, effF0)',
    );
    expect(WATER_FRAGMENT_SHADER).not.toContain('(0.28 + 0.72 * effFresnel)');
    // Physical water F0≈0.02 at normal incidence, rising toward 1 only at grazing.
    expect(WATER_FRAGMENT_SHADER).toContain(
      'iorF0 = pow((waterIor - 1.0) / (waterIor + 1.0), 2.0)',
    );
    expect(WATER_FRAGMENT_SHADER).toContain('effF0 = mix(u_fresnelF0, iorF0, 0.85)');
  });

  it('filters multi-scale normals and varies roughness with slope/distance', () => {
    expect(WATER_NOISE_AND_CAUSTICS_CHUNK).toContain('exp(-camDist * 0.06)');
    expect(WATER_NOISE_AND_CAUSTICS_CHUNK).toContain('mapNA.xy * 0.64 + mapNB.xy * 0.36');
    expect(WATER_NOISE_AND_CAUSTICS_CHUNK).toContain('0.82 / max(length(outN.xy), 1e-4)');
    expect(WATER_FRAGMENT_SHADER).toContain(
      'float camDistM = camDist / max(u_unitsPerMeter, 1e-4);',
    );
    expect(WATER_FRAGMENT_SHADER).toContain(
      'mapFade = 1.0 - smoothstep(20.0, 64.0, camDistM) * 0.45',
    );
    expect(WATER_FRAGMENT_SHADER).toContain('smoothstep(6.0, 48.0, camDistM)');
    expect(WATER_FRAGMENT_SHADER).toContain('waveRough * 0.22');
  });

  it('declares the local debug view uniform and all nine branches', () => {
    expect(WATER_FRAGMENT_SHADER).toContain('uniform int u_waterDebugView;');
    for (const view of WATER_DEBUG_VIEWS.slice(1)) {
      expect(view.length).toBeGreaterThan(0);
    }
    expect(WATER_FRAGMENT_SHADER).toContain('if (u_waterDebugView > 0)');
    expect(WATER_FRAGMENT_SHADER).toContain('applyWaterDebugView(');
    expect(WATER_FRAGMENT_SHADER).toContain('if (view == 1)');
    expect(WATER_FRAGMENT_SHADER).toContain('view == 8');
    expect(WATER_FRAGMENT_SHADER).toContain('Water is a dielectric: metallic = 0');
    expect(WATER_FRAGMENT_SHADER).toContain('vec3 directSpec = sunGlitter + dynSpecular;');
    // Debug payloads stay linear HDR during post; encode directly when post-processing is off.
    expect(WATER_FRAGMENT_SHADER).toContain(
      'if (u_applyOutputEncoding == 1) dbgCol = applyToneMappingAndGamma(',
    );
    expect(WATER_FRAGMENT_SHADER).toContain('dbgCol = nEnc * nEnc;');
    expect(WATER_FRAGMENT_SHADER).not.toContain('linearToSrgb(clamp(reflectCol');
    expect(WATER_FRAGMENT_SHADER).not.toContain('linearToSrgb(directSpec');
  });
});
