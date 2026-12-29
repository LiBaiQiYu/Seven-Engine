import { describe, expect, it } from 'vitest';
import * as root from '@ure/renderer-core';
import * as contract from '@ure/renderer-core/contract';
import * as material from '@ure/renderer-core/material';
import * as pipeline from '@ure/renderer-core/pipeline';
import * as session from '@ure/renderer-core/session';
import * as procedural from '@ure/renderer-core/procedural';
import * as experimental from '@ure/renderer-core/experimental';

describe('@ure/renderer-core subpath boundaries & quarantine (ADR-0142)', () => {
  it('excludes single-example experimental exports from the root compatibility barrel', () => {
    const rootKeys = new Set(Object.keys(root));
    for (const quarantined of [
      'FEATHER_EXTENSION_TOKEN',
      'FEATHER_LIFT_COUNT',
      'FEATHER_PALETTE_COUNT',
      'FEATHER_SHADOW_FLOATS',
      'FEATHER_UNIFORM_FLOATS',
      'cloneFeatherParams',
      'createFeatherMaterial',
      'createFeatherParams',
      'getFeatherParams',
      'isFeatherMaterial',
      'packFeatherUniforms',
      'SEASCAPE_SKY_KEY',
      'SINGULARITY_SKY_KEY',
      'getSkySeascape',
      'getSkySingularity',
      'packDiskDensity',
      'packKerrVolume',
      'setSkySeascape',
      'setSkySingularity',
    ]) {
      expect(rootKeys.has(quarantined)).toBe(false);
    }
  });

  it('exposes scoped subpaths sharing class identity with root', () => {
    expect(contract.MockRenderBackend).toBe(root.MockRenderBackend);
    expect(material.Material).toBe(root.Material);
    expect(material.createMaterialExtensionToken).toBe(root.createMaterialExtensionToken);
    expect(pipeline.ForwardRenderer).toBe(root.ForwardRenderer);
    expect(pipeline.createDefaultSkyConfig).toBe(root.createDefaultSkyConfig);
    expect(session.GraphicsSession).toBe(root.GraphicsSession);
    expect(session.CoreMaterial).toBe(root.CoreMaterial);
    expect(procedural.createProceduralPbrTextures).toBe(root.createProceduralPbrTextures);
    expect(typeof experimental.createFeatherMaterial).toBe('function');
    expect(typeof experimental.setSkySeascape).toBe('function');
    expect(typeof experimental.setSkySingularity).toBe('function');
  });

  it('supports typed per-instance MaterialExtensionToken with deep-clone isolation', () => {
    interface CustomTag {
      label: string;
      weights: number[];
    }
    const token = material.createMaterialExtensionToken<CustomTag>('test.customTag', (v) => ({
      label: v.label,
      weights: [...v.weights],
    }));
    const mat = new material.Material({ id: 'ext-host' });
    expect(mat.hasExtension(token)).toBe(false);
    expect(mat.getExtension(token)).toBeNull();

    const value: CustomTag = { label: 'alpha', weights: [1, 2] };
    expect(mat.setExtension(token, value)).toBe(mat);
    expect(mat.hasExtension(token)).toBe(true);
    expect(mat.getExtension(token)?.label).toBe('alpha');

    const twin = mat.clone('ext-host-twin');
    const twinVal = twin.getExtension(token);
    expect(twinVal).not.toBeNull();
    expect(twinVal).not.toBe(value);
    if (twinVal) {
      twinVal.label = 'beta';
      twinVal.weights.push(3);
    }
    expect(mat.getExtension(token)).toEqual({ label: 'alpha', weights: [1, 2] });
    expect(twin.deleteExtension(token)).toBe(true);
    expect(twin.hasExtension(token)).toBe(false);
    expect(mat.hasExtension(token)).toBe(true);
  });

  it('round-trips and clears quarantined sky backdrops via SkyConfig.extensions', () => {
    const sky = pipeline.createDefaultSkyConfig();
    expect(experimental.getSkySeascape(sky)).toBeUndefined();
    expect(experimental.getSkySingularity(sky)).toBeUndefined();

    const sea: experimental.SeascapeConfig = {
      aspect: 16 / 9,
      horizon: 0.45,
      sunX: 0.6,
      sunHeight: 0.2,
      seconds: 1.5,
      drift: 0.3,
    };
    experimental.setSkySeascape(sky, sea);
    expect(experimental.getSkySeascape(sky)).toBe(sea);

    const lens: experimental.SingularitySkyConfig = {
      aspect: 1,
      centerX: 0.5,
      centerY: 0.5,
      radius: 0.15,
      angle: 0.1,
      seconds: 2,
      drift: 0.05,
      strength: 1,
    };
    experimental.setSkySingularity(sky, lens);
    expect(experimental.getSkySingularity(sky)).toBe(lens);

    experimental.setSkySeascape(sky, undefined);
    expect(experimental.getSkySeascape(sky)).toBeUndefined();
    expect(experimental.getSkySingularity(sky)).toBe(lens);

    experimental.setSkySingularity(sky, undefined);
    expect(experimental.getSkySingularity(sky)).toBeUndefined();
  });
});
