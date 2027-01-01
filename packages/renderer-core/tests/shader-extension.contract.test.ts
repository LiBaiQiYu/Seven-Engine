import { describe, expect, it } from 'vitest';
import {
  CoreMaterial,
  Material,
  SHADER_EXT_FRAGMENT_VARS,
  SHADER_EXT_REFRACTION_FRAGMENT_VARS,
  SHADER_EXT_UNIFORM_FLOATS,
  SHADER_EXT_VEC4_COUNT,
  assertShaderExtensionParity,
  auditShaderExtension,
  cloneShaderExtension,
  coreMaterialToMaterialOptions,
  createShaderExtension,
  promoteCoreMaterial,
} from '../src';

describe('MaterialShaderExtension contract (ADR-0112)', () => {
  it('allocates a 32-float (8xvec4) uniform buffer and rejects empty ids', () => {
    expect(SHADER_EXT_VEC4_COUNT).toBe(8);
    expect(SHADER_EXT_UNIFORM_FLOATS).toBe(32);

    expect(() => createShaderExtension({ id: '' })).toThrow(/non-empty id/);
    expect(() => createShaderExtension({ id: '   ' })).toThrow(/non-empty id/);

    const ext = createShaderExtension({
      id: '  demo.shell-fur  ',
      uniforms: [1, 2, 3, 4, 5],
      glsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
      wgsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
    });
    expect(ext.id).toBe('demo.shell-fur');
    expect(ext.affectsShadow).toBe(true);
    expect(ext.uniforms).toBeInstanceOf(Float32Array);
    expect(ext.uniforms.length).toBe(32);
    expect(Array.from(ext.uniforms.slice(0, 6))).toEqual([1, 2, 3, 4, 5, 0]);
  });

  it('deep-clones uniforms while sharing shader cache id on cloneShaderExtension and Material.clone', () => {
    const ext = createShaderExtension({
      id: 'demo.sway',
      affectsShadow: false,
      uniforms: [0.25, 0.5, 0.75, 1.0],
    });
    const clonedExt = cloneShaderExtension(ext);
    expect(clonedExt.id).toBe(ext.id);
    expect(clonedExt.affectsShadow).toBe(false);
    expect(clonedExt.uniforms).not.toBe(ext.uniforms);
    clonedExt.uniforms[0] = 9.0;
    expect(ext.uniforms[0]).toBe(0.25);

    const mat = new Material({
      id: 'branch.mat',
      shadingModel: 'pbr',
      shaderExtension: ext,
    });
    const matClone = mat.clone();
    expect(matClone.shaderExtension).toBeDefined();
    expect(matClone.shaderExtension?.id).toBe('demo.sway');
    expect(matClone.shaderExtension?.affectsShadow).toBe(false);
    expect(matClone.shaderExtension?.uniforms).not.toBe(ext.uniforms);
    if (matClone.shaderExtension) {
      matClone.shaderExtension.uniforms[1] = -3.0;
    }
    expect(ext.uniforms[1]).toBe(0.5);
  });
});

describe('MaterialShaderExtension parity audit (ADR-0143)', () => {
  it('passes balanced GLSL/WGSL extensions and ignores comments', () => {
    const ext = createShaderExtension({
      id: 'audit.ok',
      glsl: {
        vertexTransform: '// u_ext[9] extAlbedo\nextWorldPos.y += u_ext[0].x;',
        fragmentSurface: '/* extLocalPos */ extEmissive += u_ext[2].xyz * extLocalY;',
      },
      wgsl: {
        vertexTransform: 'extWorldPos.y += u_ext[0].x;',
        fragmentSurface: 'extEmissive += u_ext[2].xyz * extLocalY;',
      },
    });
    const res = auditShaderExtension(ext);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.glslVertexSlots).toEqual([0]);
    expect(res.wgslVertexSlots).toEqual([0]);
    expect(res.glslFragmentSlots).toEqual([2]);
    expect(res.wgslFragmentSlots).toEqual([2]);
    expect(() => assertShaderExtensionParity(ext)).not.toThrow();
  });

  it('flags empty extensions, missing stages, out-of-range slots, slot mismatches, and stage variable misuse', () => {
    expect(auditShaderExtension(createShaderExtension({ id: 'e.empty' })).errors[0]?.code).toBe(
      'EMPTY_EXTENSION',
    );

    const missingStage = auditShaderExtension(
      createShaderExtension({
        id: 'e.stage',
        glsl: { vertexTransform: 'extLocalPos.x += u_ext[0].x;' },
        wgsl: { fragmentSurface: 'extAlpha = 1.0;' },
      }),
    );
    expect(missingStage.errors.filter((e) => e.code === 'STAGE_PARITY_MISMATCH').length).toBe(2);

    const outOfRange = auditShaderExtension(
      createShaderExtension({
        id: 'e.range',
        glsl: { fragmentSurface: 'extAlpha = u_ext[8].x;' },
        wgsl: { fragmentSurface: 'extAlpha = u_ext[8].x;' },
      }),
    );
    expect(outOfRange.errors.some((e) => e.code === 'UNIFORM_SLOT_OUT_OF_RANGE')).toBe(true);

    const slotMismatch = auditShaderExtension(
      createShaderExtension({
        id: 'e.slots',
        glsl: { fragmentSurface: 'extAlpha = u_ext[0].x;' },
        wgsl: { fragmentSurface: 'extAlpha = u_ext[1].x;' },
      }),
    );
    expect(slotMismatch.errors.some((e) => e.code === 'UNIFORM_SLOT_PARITY_MISMATCH')).toBe(true);
    expect(() =>
      assertShaderExtensionParity(
        createShaderExtension({
          id: 'e.slots',
          glsl: { fragmentSurface: 'extAlpha = u_ext[0].x;' },
          wgsl: { fragmentSurface: 'extAlpha = u_ext[1].x;' },
        }),
      ),
    ).toThrow(/UNIFORM_SLOT_PARITY_MISMATCH/);

    const misuse = auditShaderExtension(
      createShaderExtension({
        id: 'e.misuse',
        glsl: {
          vertexTransform: 'extLocalPos.x += extAlbedo.r;',
          fragmentSurface: 'extAlpha = extLocalPos.y;',
        },
        wgsl: {
          vertexTransform: 'extLocalPos.x += extAlbedo.r;',
          fragmentSurface: 'extAlpha = extLocalPos.y;',
        },
      }),
    );
    expect(misuse.errors.filter((e) => e.code === 'STAGE_VARIABLE_MISUSE').length).toBe(4);
  });

  it('includes optical refraction fragment vars in SHADER_EXT_REFRACTION_FRAGMENT_VARS and rejects them in vertex stages (ADR-0149)', () => {
    for (const v of SHADER_EXT_FRAGMENT_VARS) {
      expect(SHADER_EXT_REFRACTION_FRAGMENT_VARS).toContain(v);
    }
    for (const v of [
      'extVertexColor',
      'extTransmission',
      'extThickness',
      'extSceneDepth',
      'extFragDepth',
      'extScreenUv',
    ]) {
      expect(SHADER_EXT_REFRACTION_FRAGMENT_VARS).toContain(v);
    }
    const optMisuse = auditShaderExtension(
      createShaderExtension({
        id: 'e.opt-misuse',
        glsl: { vertexTransform: 'extLocalPos.x += extSceneDepth + extTransmission;' },
        wgsl: { vertexTransform: 'extLocalPos.x += extFragDepth + extThickness;' },
      }),
    );
    expect(optMisuse.errors.filter((e) => e.code === 'STAGE_VARIABLE_MISUSE').length).toBe(4);
  });
});

describe('Core -> Full material promotion bridge (ADR-0143)', () => {
  it('promotes CoreMaterial losslessly without mutating source state', () => {
    const baseTex = { id: 'tex.base', width: 4, height: 4 };
    const normTex = { id: 'tex.norm', width: 4, height: 4 };
    const core = new CoreMaterial({
      id: 'core.hero',
      shadingModel: 'pbr',
      alphaMode: 'mask',
      alphaCutoff: 0.35,
      alphaToCoverage: true,
      doubleSided: true,
      baseColor: { r: 0.2, g: 0.4, b: 0.6, a: 0.9 },
      emissive: { r: 0.8, g: 0.3, b: 0.1, a: 1 },
      metallic: 0.75,
      roughness: 0.28,
      uvScale: [2, 3],
      uvOffset: [0.1, 0.2],
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 2,
      baseColorTexture: baseTex,
      normalTexture: normTex,
      castShadow: false,
      receiveShadow: true,
    });

    const opts = coreMaterialToMaterialOptions(core);
    expect(opts.emissiveColor).toEqual({ r: 0.8, g: 0.3, b: 0.1, a: 1 });
    expect(opts.uvScale).toEqual([2, 3]);
    expect(opts.baseColorTexture).toBe(baseTex);

    const promoted = promoteCoreMaterial(core, { roughness: 0.55 });
    expect(promoted).toBeInstanceOf(Material);
    expect(promoted.id).toBe('core.hero');
    expect(promoted.cullMode).toBe('none');
    expect(promoted.alphaToCoverage).toBe(true);
    expect(promoted.alphaCutoff).toBe(0.35);
    expect(promoted.baseColor.r).toBeCloseTo(0.2, 6);
    expect(promoted.emissiveColor.r).toBeCloseTo(0.8, 6);
    expect(promoted.metallic).toBeCloseTo(0.75, 6);
    expect(promoted.roughness).toBeCloseTo(0.55, 6);
    expect(promoted.polygonOffsetFactor).toBe(1.5);
    expect(promoted.polygonOffsetUnits).toBe(2);
    expect(promoted.normalTexture).toBe(normTex);
    expect(promoted.castShadow).toBe(false);

    promoted.baseColor.r = 1;
    promoted.uvScale[0] = 9;
    expect(core.baseColor.r).toBeCloseTo(0.2, 6);
    expect(core.uvScale[0]).toBe(2);
  });
});
