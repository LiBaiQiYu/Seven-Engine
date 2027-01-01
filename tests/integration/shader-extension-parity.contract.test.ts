import { describe, expect, it } from 'vitest';
import { assertShaderExtensionParity, auditShaderExtension } from '@ure/renderer-core/material';
import { createFlameShaderExtension } from '../../apps/seven-world/src/render/flame/flame-shader';
import { createCoreFluidShaderExtension } from '../../apps/seven-world/src/render/living-singularity/core-fluid-shader';
import { createWaveSheetShaderExtension } from '../../apps/seven-world/src/render/living-singularity/wave-sheet-shader';
import { createSingularityDiskShaderExtension } from '../../apps/seven-world/src/render/living-singularity/singularity-disk-shader';
import { createPhotonRingShaderExtension } from '../../apps/seven-world/src/render/living-singularity/photon-ring-shader';
import { createBhCoronaShaderExtension } from '../../apps/seven-world/src/render/living-singularity/bh-corona-shader';
import { createFluidMembraneShaderExtension } from '../../apps/seven-world/src/render/living-singularity/fluid-membrane-shader';
import { createVolumetricFluidShaderExtension } from '../../apps/seven-world/src/render/living-singularity/volumetric-fluid-shader';
import { createMountainAtmoExtension } from '../../apps/seven-world/src/render/env-assets/mountain-vista-library';
import { createCanyonCloudExtension } from '../../apps/seven-world/src/render/env-assets/canyon-cloud-system';
import { createVolcanicLavaFlowExtension } from '../../apps/seven-world/src/render/env-assets/volcanic-lava-system';
import { createWaterfallFlowExtension } from '../../apps/seven-world/src/render/env-assets/waterfall-system';
import { createSway } from '../../apps/examples/feather-bird/src/scene/sway';
import { buildForest } from '../../apps/examples/feather-bird/src/scene/forest';
import { buildRig } from '../../apps/examples/feather-bird/src/bird/rig';
import { MOUNTAIN_GEM } from '../../apps/examples/feather-bird/src/bird/species';
import { buildParts } from '../../apps/examples/feather-bird/src/bird/parts';

describe('Production MaterialShaderExtension dual-backend parity (ADR-0143)', () => {
  it('audits all production MaterialShaderExtension instances for GLSL/WGSL parity', () => {
    const sway = createSway();
    const forest = buildForest();
    const parts = buildParts(buildRig(MOUNTAIN_GEM));
    const eyeExt =
      parts.entries.find((e) => e.material.shaderExtension?.id === 'feather-bird.eye-glint')
        ?.material.shaderExtension ?? null;
    expect(eyeExt).not.toBeNull();
    expect(forest.material.shaderExtension).not.toBeNull();

    const extensions = [
      createFlameShaderExtension(),
      createCoreFluidShaderExtension(),
      createWaveSheetShaderExtension(),
      createSingularityDiskShaderExtension(),
      createPhotonRingShaderExtension(),
      createBhCoronaShaderExtension(),
      createFluidMembraneShaderExtension(),
      createVolumetricFluidShaderExtension(),
      createMountainAtmoExtension('sw.ext.mountainAtmo.near', 'near'),
      createCanyonCloudExtension(),
      createVolcanicLavaFlowExtension(),
      createWaterfallFlowExtension(),
      sway.createBranchSwayExtension('twig'),
      sway.createBranchFuzzExtension('twig', 0.5, 0.02),
      forest.material.shaderExtension,
      eyeExt,
    ];

    for (const ext of extensions) {
      expect(ext).not.toBeNull();
      if (!ext) continue;
      const result = auditShaderExtension(ext);
      expect(result.errors, `${ext.id}: ${JSON.stringify(result.errors)}`).toEqual([]);
      expect(() => assertShaderExtensionParity(ext)).not.toThrow();
    }
  });
});
