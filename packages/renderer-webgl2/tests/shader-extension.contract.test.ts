import { describe, expect, it, vi } from 'vitest';
import {
  SHADER_EXT_FRAGMENT_VARS,
  SHADER_EXT_REFRACTION_FRAGMENT_VARS,
  SHADER_EXT_VERTEX_VARS,
  createDefaultEnvironment,
  createShaderExtension,
  type BackendPrewarmPlan,
} from '@ure/renderer-core';
import {
  GLSL_EXT_FS_HEADER_MARKER,
  GLSL_EXT_FS_HOOK_MARKER,
  GLSL_EXT_VS_HEADER_MARKER,
  GLSL_EXT_VS_HOOK_MARKER,
  GlShaderExtensionCache,
  patchGlslFragmentShader,
  patchGlslInstancedVertexShader,
  patchGlslRefractionFragmentShader,
  patchGlslShadowVertexShader,
  patchGlslUnlitFragmentShader,
  patchGlslVertexShader,
} from '../src/gl-shader-ext';
import { REFRACTION_FRAGMENT_SHADER } from '../src/refraction-shader';
import { selectBuiltInProgramKeysForPlan } from '../src/gl-prewarm-plan';
import { INSTANCED_MESH_VERTEX_SHADER } from '../src/instanced-mesh-shader';
import { PBR_FRAGMENT_SHADER, SHARED_VERTEX_SHADER, UNLIT_FRAGMENT_SHADER } from '../src/shaders';
import {
  SHADOW_DEPTH_FRAGMENT_SHADER,
  SHADOW_DEPTH_VERTEX_SHADER,
} from '../src/postprocess-shaders';
import { SKINNING_UBO_BINDING, SKINNING_UBO_FLOATS } from '../src/gl-skinning-ubo';
import { uploadSkinningUniforms } from '../src/gl-uniforms';
import { Material } from '@ure/renderer-core';

function createFakeGl() {
  let nextId = 1;
  const createdPrograms: object[] = [];
  const deletedPrograms: object[] = [];
  const uniform4fvCalls: Array<{ loc: object; data: Float32Array }> = [];
  const boundBlocks: Array<{ prog: object; index: number; binding: number }> = [];
  const fakeLoc = { locId: 99 };

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    INVALID_INDEX: 0xffffffff,
    createShader: vi.fn(() => ({ id: nextId++ })),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ''),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => {
      const p = { id: nextId++ };
      createdPrograms.push(p);
      return p;
    }),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    deleteProgram: vi.fn((p: object) => deletedPrograms.push(p)),
    getUniformLocation: vi.fn((_p: object, name: string) => (name === 'u_ext[0]' ? fakeLoc : null)),
    uniform4fv: vi.fn((loc: object, data: Float32Array) => uniform4fvCalls.push({ loc, data })),
    getUniformBlockIndex: vi.fn(() => 0),
    uniformBlockBinding: vi.fn((prog: object, index: number, binding: number) =>
      boundBlocks.push({ prog, index, binding }),
    ),
  } as unknown as WebGL2RenderingContext;

  return { gl, createdPrograms, deletedPrograms, uniform4fvCalls, boundBlocks };
}

describe('WebGL2 MaterialShaderExtension contract (ADR-0112)', () => {
  it('patches GLSL vertex, shadow, and PBR fragment shaders and recomputes F0', () => {
    const ext = createShaderExtension({
      id: 'demo.sway-fur',
      glsl: {
        vertexHeader: 'float swayFn(float x) { return x * x; }',
        vertexTransform: 'extWorldPos.y += swayFn(extWorldPos.x) * u_ext[0].x;',
        fragmentHeader: 'vec3 tintFn(vec2 uv) { return vec3(uv, 0.5); }',
        fragmentSurface:
          'extAlbedo *= tintFn(extUv);\nextMetallic = 0.8;\nextRoughness = 0.25;\nextEmissive += vec3(0.2);',
      },
    });

    const vs = patchGlslVertexShader(SHARED_VERTEX_SHADER, ext);
    expect(vs).not.toContain(GLSL_EXT_VS_HEADER_MARKER);
    expect(vs).not.toContain(GLSL_EXT_VS_HOOK_MARKER);
    expect(vs).toContain('float swayFn(float x)');
    expect(vs).toContain('worldPos.xyz = extWorldPos;');

    const sh = patchGlslShadowVertexShader(SHADOW_DEPTH_VERTEX_SHADER, ext);
    expect(sh).not.toContain(GLSL_EXT_VS_HEADER_MARKER);
    expect(sh).not.toContain(GLSL_EXT_VS_HOOK_MARKER);
    expect(sh).toContain('mat4 extModel = u_model;');
    expect(sh).toContain('float swayFn(float x)');
    expect(sh).toContain('worldPos.xyz = extWorldPos;');

    const fs = patchGlslFragmentShader(PBR_FRAGMENT_SHADER, ext);
    expect(fs).not.toContain(GLSL_EXT_FS_HEADER_MARKER);
    expect(fs).not.toContain(GLSL_EXT_FS_HOOK_MARKER);
    expect(fs).toContain('vec3 tintFn(vec2 uv)');
    expect(fs).toContain('if (extAlpha < u_alphaCutoff) discard;');
    expect(fs).toContain('roughness = clamp(extRoughness, 0.04, 1.0);');
    expect(fs).toContain('metallic = clamp(extMetallic, 0.0, 1.0);');
    expect(fs).toContain('N = normalize(extNormal);');
    expect(fs).toContain('F0 = mix(vec3(mix(0.04, 0.075, wetMask)), albedo.rgb, metallic);');
  });

  it('caches compiled programs by kind:id, uploads u_ext[0], prewarms, and cleans up safely', () => {
    const { gl, createdPrograms, deletedPrograms, uniform4fvCalls, boundBlocks } = createFakeGl();
    const cache = new GlShaderExtensionCache();

    const swayExt = createShaderExtension({
      id: 'gl.sway',
      affectsShadow: true,
      uniforms: [0.1, 0.2, 0.3, 0.4],
      glsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
    });
    const eyeExt = createShaderExtension({
      id: 'gl.eye',
      affectsShadow: false,
      glsl: { fragmentSurface: 'extEmissive += vec3(0.5);' },
    });

    const p1 = cache.getMeshProgram(gl, 'pbr', SHARED_VERTEX_SHADER, PBR_FRAGMENT_SHADER, swayExt);
    const p2 = cache.getMeshProgram(gl, 'pbr', SHARED_VERTEX_SHADER, PBR_FRAGMENT_SHADER, swayExt);
    expect(p1).toBe(p2);
    expect(boundBlocks).toHaveLength(2); // SceneBlock (2) + LightsBlock (0) bound for PBR extension

    cache.uploadUniforms(gl, p1, swayExt);
    expect(uniform4fvCalls).toHaveLength(1);
    expect(uniform4fvCalls[0]?.data.length).toBe(32);
    expect(uniform4fvCalls[0]?.data[0]).toBeCloseTo(0.1);

    // Prewarm plan compiles unlit, pbr (cached), and shadow (only for affectsShadow:true).
    const plan: BackendPrewarmPlan = {
      meshes: [
        {
          mesh: { id: 'm1', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'm1', shadingModel: 'pbr', shaderExtension: swayExt }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: true,
        },
        {
          mesh: { id: 'm2', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'm2', shadingModel: 'pbr', shaderExtension: eyeExt }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: true,
        },
        {
          mesh: { id: 'm3', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'm3', shadingModel: 'unlit', shaderExtension: swayExt }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
      ],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: createDefaultEnvironment(),
      useHdrSceneTarget: true,
      useSurfaceMrt: true,
      sampleCount: 1,
      includeShadows: true,
      includePostProcess: false,
      includeSky: false,
    };
    const count = cache.prewarmPlan(gl, plan);
    expect(count).toBe(3); // gl.sway shadow + gl.eye pbr + gl.sway unlit
    expect(createdPrograms).toHaveLength(4);

    // Context loss clears without calling deleteProgram.
    cache.clearWithoutDelete();
    expect(deletedPrograms).toHaveLength(0);

    // Recompile and verify dispose(gl) deletes all live programs.
    cache.getShadowProgram(gl, SHADOW_DEPTH_VERTEX_SHADER, SHADOW_DEPTH_FRAGMENT_SHADER, swayExt);
    cache.getMeshProgram(gl, 'unlit', SHARED_VERTEX_SHADER, UNLIT_FRAGMENT_SHADER, swayExt);
    cache.dispose(gl);
    expect(deletedPrograms).toHaveLength(2);
  });

  it('patches and caches instanced unlit/PBR extension programs for GPU flame parity', () => {
    const ext = createShaderExtension({
      id: 'gl.flame-body',
      affectsShadow: false,
      glsl: {
        vertexHeader: 'float flameBend(float h) { return h * h; }',
        vertexTransform:
          'extWorldPos = (extModel * vec4(extLocalPos + vec3(0.0, flameBend(extLocalPos.y), 0.0), 1.0)).xyz;',
        fragmentHeader: 'float flameNoise(vec2 uv) { return fract(uv.x + uv.y); }',
        fragmentSurface: 'extEmissive = vec3(flameNoise(extUv)); extAlpha = 0.5;',
      },
    });
    const vs = patchGlslInstancedVertexShader(INSTANCED_MESH_VERTEX_SHADER, ext);
    expect(vs).not.toContain(GLSL_EXT_VS_HEADER_MARKER);
    expect(vs).not.toContain(GLSL_EXT_VS_HOOK_MARKER);
    expect(vs).toContain('mat4 extModel = instModel;');
    expect(vs).toContain('localNorm = extLocalNormal;');
    expect(vs).toContain('worldPos.xyz = extWorldPos;');
    expect(vs).toContain('float flameBend(float h)');

    const { gl } = createFakeGl();
    const cache = new GlShaderExtensionCache();
    const p1 = cache.getInstancedMeshProgram(gl, 'unlit', ext);
    const p2 = cache.getInstancedMeshProgram(gl, 'unlit', ext);
    expect(p1).toBe(p2);
    const p3 = cache.getInstancedMeshProgram(gl, 'pbr', ext);
    expect(p3).not.toBe(p1);

    const plan: BackendPrewarmPlan = {
      meshes: [
        {
          mesh: { id: 'flame.outer', primitiveCount: 1, triangleCount: 300, vertexCount: 180 },
          material: new Material({
            id: 'flame.mat',
            shadingModel: 'unlit',
            alphaMode: 'blend',
            blendMode: 'premultiplied',
            depthWrite: false,
            shaderExtension: ext,
          }),
          skinned: false,
          instanced: true,
          instancedEmissive: false,
          castShadow: false,
        },
      ],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: createDefaultEnvironment(),
      useHdrSceneTarget: true,
      useSurfaceMrt: true,
      sampleCount: 1,
      includeShadows: false,
      includePostProcess: false,
      includeSky: false,
    };
    expect(cache.prewarmPlan(gl, plan)).toBe(0); // cached instanced-unlit from above

    const plainUnlitInstPlan: BackendPrewarmPlan = {
      ...plan,
      meshes: [
        {
          mesh: { id: 'plain.unlit', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'plain.unlit.mat', shadingModel: 'unlit' }),
          skinned: false,
          instanced: true,
          instancedEmissive: false,
          castShadow: false,
        },
      ],
    };
    expect(selectBuiltInProgramKeysForPlan(plainUnlitInstPlan)).toContain('instancedPbrProgram');
  });

  it('binds SkinPalette UBO to binding point 1 with an 8192-byte buffer even for unskinned draws', () => {
    const bufferDataCalls: Array<{ target: number; size: number }> = [];
    const bindBufferBaseCalls: Array<{ target: number; index: number; buffer: object | null }> = [];
    const blockBindings: Array<{ prog: object; index: number; binding: number }> = [];
    const ubo = { id: 'skin-ubo' };
    const gl = {
      UNIFORM_BUFFER: 0x8a11,
      DYNAMIC_DRAW: 0x88e8,
      INVALID_INDEX: 0xffffffff,
      getUniformLocation: vi.fn(() => null),
      uniform1i: vi.fn(),
      getUniformBlockIndex: vi.fn((_p: object, name: string) => (name === 'SkinPalette' ? 2 : -1)),
      uniformBlockBinding: vi.fn((prog: object, index: number, binding: number) =>
        blockBindings.push({ prog, index, binding }),
      ),
      createBuffer: vi.fn(() => ubo),
      bindBuffer: vi.fn(),
      bufferData: vi.fn((target: number, size: number) => bufferDataCalls.push({ target, size })),
      bindBufferBase: vi.fn((target: number, index: number, buffer: object | null) =>
        bindBufferBaseCalls.push({ target, index, buffer }),
      ),
      bufferSubData: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const prog = {
      id: 'ure.pbr.ext:branch',
      program: { p: 1 },
      uniforms: new Map(),
      samplerUnits: new Map(),
      lastOverlayFrameId: -1,
      lastSkinEnabled: -1,
    };
    uploadSkinningUniforms(gl, prog, false, null);

    expect(blockBindings).toEqual([
      { prog: prog.program, index: 2, binding: SKINNING_UBO_BINDING },
    ]);
    expect(bufferDataCalls).toEqual([{ target: 0x8a11, size: SKINNING_UBO_FLOATS * 4 }]);
    expect(bindBufferBaseCalls).toEqual([
      { target: 0x8a11, index: SKINNING_UBO_BINDING, buffer: ubo },
    ]);
  });

  it('exposes every canonical vertex/fragment hook variable including unlit v_localY (ADR-0143)', () => {
    const probe = createShaderExtension({
      id: 'gl.parity-probe',
      glsl: { vertexTransform: '/*__VS__*/', fragmentSurface: '/*__FS__*/' },
    });
    const verts = [
      ['shared', patchGlslVertexShader(SHARED_VERTEX_SHADER, probe)],
      ['instanced', patchGlslInstancedVertexShader(INSTANCED_MESH_VERTEX_SHADER, probe)],
      ['shadow', patchGlslShadowVertexShader(SHADOW_DEPTH_VERTEX_SHADER, probe)],
    ] as const;
    for (const [label, src] of verts) {
      for (const v of SHADER_EXT_VERTEX_VARS) {
        expect(src, `WebGL2 ${label} missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
      }
      expect(src, `WebGL2 ${label} missing u_ext`).toContain('u_ext');
    }
    const frags = [
      ['pbr', patchGlslFragmentShader(PBR_FRAGMENT_SHADER, probe)],
      ['unlit', patchGlslUnlitFragmentShader(UNLIT_FRAGMENT_SHADER, probe)],
      ['refraction', patchGlslRefractionFragmentShader(REFRACTION_FRAGMENT_SHADER, probe)],
    ] as const;
    for (const [label, src] of frags) {
      for (const v of SHADER_EXT_FRAGMENT_VARS) {
        expect(src, `WebGL2 ${label} missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
      }
      expect(src, `WebGL2 ${label} missing extVertexColor`).toContain('extVertexColor');
      expect(src, `WebGL2 ${label} missing u_ext`).toContain('u_ext');
    }
    expect(UNLIT_FRAGMENT_SHADER).toContain('in float v_localY;');
    expect(patchGlslUnlitFragmentShader(UNLIT_FRAGMENT_SHADER, probe)).toContain(
      'float extLocalY = v_localY;',
    );
  });

  it('patches, caches, prewarms, and disposes refractive GLSL extension programs (ADR-0149)', () => {
    const ext = createShaderExtension({
      id: 'gl.refract-volume',
      glsl: {
        vertexTransform: 'extWorldPos.y += u_ext[0].x;',
        fragmentHeader: 'float refFn(float x) { return clamp(x, 0.0, 1.0); }',
        fragmentSurface:
          'extTransmission = refFn(u_ext[0].y);\nextThickness = 0.5;\nextEmissive += vec3(0.2);',
      },
    });
    const fs = patchGlslRefractionFragmentShader(REFRACTION_FRAGMENT_SHADER, ext);
    expect(fs).not.toContain(GLSL_EXT_FS_HEADER_MARKER);
    expect(fs).not.toContain(GLSL_EXT_FS_HOOK_MARKER);
    for (const v of SHADER_EXT_REFRACTION_FRAGMENT_VARS) {
      expect(fs, `WebGL2 refraction missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
    }
    expect(fs).toContain('if (extAlpha <= 0.001) discard;');
    expect(fs).toContain('float refFn(float x)');

    const { gl, createdPrograms, deletedPrograms } = createFakeGl();
    const cache = new GlShaderExtensionCache();
    const r1 = cache.getRefractionProgram(gl, ext);
    const r2 = cache.getRefractionProgram(gl, ext);
    expect(r1).toBe(r2);
    const d1 = cache.getDepthPrePassProgram(gl, ext);
    const d2 = cache.getDepthPrePassProgram(gl, ext);
    expect(d1).toBe(d2);
    expect(createdPrograms).toHaveLength(2);

    const plan: BackendPrewarmPlan = {
      meshes: [
        {
          mesh: { id: 'rx', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({
            id: 'rx.mat',
            shadingModel: 'pbr',
            transmission: 0.72,
            refractionDepthPrePass: true,
            shaderExtension: ext,
          }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
      ],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: createDefaultEnvironment(),
      useHdrSceneTarget: true,
      useSurfaceMrt: true,
      sampleCount: 1,
      includeShadows: false,
      includePostProcess: false,
      includeSky: false,
    };
    const keys = selectBuiltInProgramKeysForPlan(plan);
    expect(keys).not.toContain('refractionProgram');
    expect(keys).not.toContain('depthPrePassProgram');
    expect(cache.prewarmPlan(gl, plan)).toBe(0);
    cache.dispose(gl);
    expect(deletedPrograms).toHaveLength(2);
  });
});
