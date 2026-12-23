import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOOM_LEVEL_DECAY,
  bloomLevelSize,
  createDefaultPostProcessConfig,
  resolveBloomLevelCount,
} from '@ure/renderer-core';
import { GlBloomPass } from '../src/gl-bloom-pass';
import type { GlBuiltInResources } from '../src/gl-programs';

interface RecordedDraw {
  readonly width: number;
  readonly height: number;
  readonly programId: string;
  readonly texture: object | null;
}

interface FakeGl {
  readonly gl: WebGL2RenderingContext;
  readonly drawCount: () => number;
  readonly draws: RecordedDraw[];
  readonly blendWeights: number[];
  readonly liveTextures: Set<object>;
  readonly framebufferSizes: () => { width: number; height: number }[];
}

function createFakeGl(): FakeGl {
  const draws: RecordedDraw[] = [];
  const blendWeights: number[] = [];
  const liveTextures = new Set<object>();
  const sizes: { width: number; height: number }[] = [];
  let curW = 0;
  let curH = 0;
  let curProg = '';
  let curTex: object | null = null;
  const base: Record<string, unknown> = {
    FRAMEBUFFER: 0x8d40,
    TEXTURE_2D: 0x0de1,
    COLOR_ATTACHMENT0: 0x8ce0,
    RGBA16F: 0x881a,
    HALF_FLOAT: 0x140b,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE0: 0x84c0,
    TRIANGLES: 4,
    BLEND: 0x0be2,
    CONSTANT_ALPHA: 0x8003,
    ONE: 1,
    ZERO: 0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    getParameter: (pname: number) => (pname === 0x8cdf ? 8 : 4),
    getExtension: () => ({}),
    createFramebuffer: () => ({}),
    bindFramebuffer: () => {},
    createTexture: () => {
      const texture = {};
      liveTextures.add(texture);
      return texture;
    },
    deleteTexture: (texture: object) => {
      liveTextures.delete(texture);
    },
    bindTexture: (_target: number, texture: object | null) => {
      curTex = texture;
    },
    texImage2D: () => {},
    texParameteri: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    drawBuffers: () => {},
    createRenderbuffer: () => ({}),
    bindRenderbuffer: () => {},
    renderbufferStorage: () => {},
    framebufferRenderbuffer: () => {},
    deleteFramebuffer: () => {},
    deleteRenderbuffer: () => {},
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    viewport: (_x: number, _y: number, width: number, height: number) => {
      curW = width;
      curH = height;
      sizes.push({ width, height });
    },
    useProgram: (program: { id?: string }) => {
      curProg = program.id ?? '';
    },
    activeTexture: () => {},
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    drawArrays: () => {
      draws.push({ width: curW, height: curH, programId: curProg, texture: curTex });
    },
    enable: () => {},
    disable: () => {},
    blendColor: (_r: number, _g: number, _b: number, a: number) => {
      blendWeights.push(a);
    },
    blendFunc: () => {},
    getUniformLocation: (_p: object, name: string) => ({ name }),
  };
  const gl = new Proxy(base, {
    get(target, prop) {
      if (typeof prop === 'string' && prop in target) return target[prop];
      if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return 1;
      return () => {};
    },
  }) as unknown as WebGL2RenderingContext;
  return {
    gl,
    drawCount: () => draws.length,
    draws,
    blendWeights,
    liveTextures,
    framebufferSizes: () => sizes,
  };
}

function stubBuiltIn(): GlBuiltInResources {
  return {
    fullscreenVao: {},
    bloomExtractProgram: { id: 'extract', program: { id: 'extract' }, uniforms: new Map() },
    bloomDownsampleProgram: {
      id: 'downsample',
      program: { id: 'downsample' },
      uniforms: new Map(),
    },
    bloomBlurProgram: { id: 'blur', program: { id: 'blur' }, uniforms: new Map() },
  } as unknown as GlBuiltInResources;
}

describe('WebGL2 multi-scale bloom pyramid (ADR-0128)', () => {
  it('resolves level counts and dimensions from viewport size', () => {
    expect(resolveBloomLevelCount(undefined, 800, 600)).toBe(1);
    expect(resolveBloomLevelCount(3, 800, 600)).toBe(3);
    expect(resolveBloomLevelCount(9, 800, 600)).toBe(5);
    expect(resolveBloomLevelCount(5, 8, 8)).toBe(2);
    expect(resolveBloomLevelCount(5, 2, 2)).toBe(1);
    expect(bloomLevelSize(0, 801, 603)).toEqual([400, 301]);
    expect(bloomLevelSize(1, 801, 603)).toEqual([200, 150]);
    expect(DEFAULT_BLOOM_LEVEL_DECAY).toBeLessThan(1);
  });

  it('keeps the single-level path at 3 passes and upgrades to progressive downsample/upsample', () => {
    const fake = createFakeGl();
    const builtIn = stubBuiltIn();
    const pass = new GlBloomPass();
    const sceneTex = {} as WebGLTexture;
    const single = {
      ...createDefaultPostProcessConfig(),
      bloomEnabled: true,
      bloomIntensity: 0.5,
      bloomThreshold: 1,
      bloomRadius: 1.25,
      bloomLevels: 1,
    };
    const r1 = pass.execute(fake.gl, builtIn, sceneTex, 801, 603, single, true);
    expect(r1.targetSwitches).toBe(3);
    expect(r1.texture).not.toBeNull();
    expect(fake.drawCount()).toBe(3);
    expect(fake.blendWeights).toEqual([]);
    expect(fake.liveTextures.size).toBe(2);

    fake.draws.length = 0;
    const multi = { ...single, bloomLevels: 3 };
    const r3 = pass.execute(fake.gl, builtIn, sceneTex, 801, 603, multi, true);
    expect(r3.targetSwitches).toBe(11); // 3 levels * 3 passes + 2 progressive upsamples
    expect(r3.texture).toBe(r1.texture);
    expect(fake.liveTextures.size).toBe(6);
    // Only level 0 extracts from the full-res scene; deeper levels downsample the prior level.
    const extractDraws = fake.draws.filter((d) => d.programId === 'extract');
    expect(extractDraws).toHaveLength(1);
    expect(extractDraws[0]?.texture).toBe(sceneTex);
    const downsampleDraws = fake.draws.filter((d) => d.programId === 'downsample');
    expect(downsampleDraws).toHaveLength(4); // 2 downsamples + 2 progressive upsamples
    expect(downsampleDraws[0]?.texture).not.toBe(sceneTex);
    expect(downsampleDraws[1]?.texture).not.toBe(sceneTex);
    // Progressive upsample explicitly restores dst viewport (200x150 then 400x301).
    expect(downsampleDraws[2]).toMatchObject({ width: 200, height: 150 });
    expect(downsampleDraws[3]).toMatchObject({ width: 400, height: 301 });
    // Geometric decay is applied per upsample stage plus final reset.
    expect(fake.blendWeights).toEqual([DEFAULT_BLOOM_LEVEL_DECAY, 0]);
    expect(fake.framebufferSizes().some((s) => s.width === 400 && s.height === 301)).toBe(true);
    expect(fake.framebufferSizes().some((s) => s.width === 100 && s.height === 75)).toBe(true);

    // Resize reallocates targets and shrinking the pyramid frees extra levels.
    pass.execute(fake.gl, builtIn, sceneTex, 400, 300, multi, true);
    expect(fake.liveTextures.size).toBe(6);
    pass.execute(fake.gl, builtIn, sceneTex, 400, 300, single, true);
    expect(fake.liveTextures.size).toBe(2);

    pass.dispose(fake.gl);
    expect(fake.liveTextures.size).toBe(0);
  });
});
