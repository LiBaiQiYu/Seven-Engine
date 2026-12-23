import { describe, expect, it, vi } from 'vitest';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createDefaultEnvironment } from '@ure/renderer-core';
import { GlPostProcessPipeline } from '../src/gl-postprocess';
import type { GlBuiltInResources } from '../src/gl-programs';
import type { GlStateAndResources } from '../src/gl-state';
import { POSTPROCESS_FRAGMENT_SHADER } from '../src/postprocess-shaders';

describe('WebGL2 dual-scene overlay & reveal shader contract (ADR-0111)', () => {
  it('declares overlay sampler, top-left CSS grid coordinates, and reveal mix uniforms', () => {
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('uniform sampler2D u_overlayMap;');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('uniform int u_overlayActive;');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('uniform float u_overlayReveal;');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('uniform int u_overlayPaperGrid;');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('u_viewportHeight - gl_FragCoord.y');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain(
      'finalSrgb = mix(sheet, finalSrgb, clamp(u_overlayReveal, 0.0, 1.0));',
    );
  });

  it('resolves MSAA overlay framebuffer before binding the composite target', () => {
    const events: string[] = [];
    const compositeTarget = null;
    const ovResolvedFbo = { name: 'ov-resolved' };
    const ovMsaaFbo = { name: 'ov-msaa' };
    const sceneColorTex = { name: 'scene-color' };
    const ovColorTex = { name: 'ov-color' };

    const gl = {
      FRAMEBUFFER: 0x8d40,
      READ_FRAMEBUFFER: 0x8ca8,
      DRAW_FRAMEBUFFER: 0x8ca9,
      COLOR_BUFFER_BIT: 0x4000,
      DEPTH_TEST: 0x0b71,
      CULL_FACE: 0x0b44,
      BLEND: 0x0be2,
      NEAREST: 0x2600,
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      TRIANGLES: 0x0004,
      disable: vi.fn(),
      depthMask: vi.fn(),
      viewport: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      bindVertexArray: vi.fn(),
      getUniformLocation: vi.fn(() => null),
      uniform1i: vi.fn(),
      uniform1f: vi.fn(),
      uniform2f: vi.fn(),
      uniform3f: vi.fn(),
      bindFramebuffer: vi.fn((target: number, fbo: object | null) => {
        if (target === 0x8d40) {
          events.push(`bindFramebuffer:${fbo ? 'non-null' : 'null'}`);
        } else if (target === 0x8ca9) {
          events.push(`bindDrawFbo:${fbo === ovResolvedFbo ? 'ov-resolved' : 'other'}`);
        }
      }),
      blitFramebuffer: vi.fn(() => events.push('blitOverlay')),
      drawArrays: vi.fn(() => events.push('drawComposite')),
    } as unknown as WebGL2RenderingContext;

    const framebuffers = new Map([
      [
        'scene',
        {
          id: 'scene',
          framebuffer: { name: 'scene-fbo' },
          colorTextures: [sceneColorTex],
          depthBuffer: null,
          depthTexture: null,
          width: 640,
          height: 360,
          hasColorMipmaps: false,
          sampleCount: 1,
          msaaFramebuffer: null,
          msaaColorBuffers: [],
          msaaDepthBuffer: null,
        },
      ],
      [
        'ov',
        {
          id: 'ov',
          framebuffer: ovResolvedFbo,
          colorTextures: [ovColorTex],
          depthBuffer: null,
          depthTexture: null,
          width: 640,
          height: 360,
          hasColorMipmaps: false,
          sampleCount: 4,
          msaaFramebuffer: ovMsaaFbo,
          msaaColorBuffers: [],
          msaaDepthBuffer: null,
        },
      ],
    ]);

    const store = {
      framebuffers,
      textures: new Map(),
      renderTargetSwitches: 0,
      activePipelineState: null,
      activeProgramId: null,
      boundFramebufferId: null,
    } as unknown as GlStateAndResources;

    const builtIn = {
      fullscreenVao: { name: 'fs-vao' },
      postProcessProgram: { id: 'post', program: { name: 'post' }, uniforms: new Map() },
      fallbackWhiteTex: { texture: { name: 'white' } },
    } as unknown as GlBuiltInResources;

    const cfg = {
      ...createDefaultEnvironment().postProcess,
      bloomEnabled: false,
      dofEnabled: false,
      fxaaEnabled: false,
    };
    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const pipeline = new GlPostProcessPipeline();
    pipeline.execute(
      gl,
      store,
      builtIn,
      { id: 'scene', width: 640, height: 360 },
      vp,
      cfg,
      true,
      null,
      null,
      null,
      null,
      null,
      {
        target: { id: 'ov', width: 640, height: 360 },
        reveal: 0,
        paperGrid: true,
        gridDpr: 1,
      },
    );

    const blitIdx = events.indexOf('blitOverlay');
    const bindCompIdx = events.indexOf(`bindFramebuffer:${compositeTarget ? 'non-null' : 'null'}`);
    const drawIdx = events.indexOf('drawComposite');
    expect(blitIdx).toBeGreaterThanOrEqual(0);
    expect(bindCompIdx).toBeGreaterThan(blitIdx);
    expect(drawIdx).toBeGreaterThan(bindCompIdx);
  });
});
