import { describe, expect, it } from 'vitest';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  SURFACE_STRAND_FLOATS,
  createDefaultEnvironment,
  createShaderExtension,
  packSurfaceStrand,
} from '@ure/renderer-core';
import { GlSurfaceStrandsPass } from '../src/gl-surface-strands';
import { GlStateAndResources } from '../src/gl-state';
import {
  SURFACE_STRAND_VERTEX_SHADER,
  patchGlslStrandVertexShader,
} from '../src/surface-strand-shader';

function makeCamera() {
  const position = new Vector3(0, 1, 3);
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(45), 16 / 9, 0.05, 50);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.05,
    far: 50,
  };
}

describe('GlSurfaceStrandsPass (ADR-0133)', () => {
  it('uploads compact instance buffer once, binds divisor=1 attributes, supports extension & disposes cleanly', () => {
    const liveBuffers = new Set<object>();
    const liveVaos = new Set<object>();
    const livePrograms = new Set<object>();
    const divisors: Array<{ loc: number; div: number }> = [];
    const drawCounts: Array<{ mode: number; count: number; instances: number }> = [];
    let bufferUploads = 0;

    const gl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      TRIANGLES: 0x0004,
      DEPTH_TEST: 0x0b71,
      LESS: 0x0201,
      BLEND: 0x0be2,
      CULL_FACE: 0x0b44,
      TEXTURE5: 0x84c5,
      TEXTURE_2D: 0x0de1,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader: () => {},
      createProgram: () => {
        const p = {};
        livePrograms.add(p);
        return p;
      },
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      getProgramInfoLog: () => '',
      deleteProgram: (p: object) => livePrograms.delete(p),
      useProgram: () => {},
      getUniformLocation: (_p: object, name: string) => ({ name }),
      uniform1i: () => {},
      uniform1f: () => {},
      uniform3f: () => {},
      uniform3fv: () => {},
      uniform4f: () => {},
      uniform4fv: () => {},
      uniformMatrix4fv: () => {},
      createVertexArray: () => {
        const v = {};
        liveVaos.add(v);
        return v;
      },
      deleteVertexArray: (v: object) => liveVaos.delete(v),
      bindVertexArray: () => {},
      createBuffer: () => {
        const b = {};
        liveBuffers.add(b);
        return b;
      },
      deleteBuffer: (b: object) => liveBuffers.delete(b),
      bindBuffer: () => {},
      bufferData: () => {
        bufferUploads++;
      },
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      vertexAttribDivisor: (loc: number, div: number) => divisors.push({ loc, div }),
      enable: () => {},
      disable: () => {},
      depthFunc: () => {},
      depthMask: () => {},
      activeTexture: () => {},
      bindTexture: () => {},
      drawArraysInstanced: (mode: number, _first: number, count: number, instances: number) => {
        drawCounts.push({ mode, count, instances });
      },
    } as unknown as WebGL2RenderingContext;

    const pass = new GlSurfaceStrandsPass();
    const store = new GlStateAndResources();
    const ext = createShaderExtension({
      id: 'test.sway',
      glsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
    });
    ext.uniforms[0] = 0.25;

    const data = new Float32Array(10 * SURFACE_STRAND_FLOATS);
    for (let i = 0; i < 10; i++) {
      packSurfaceStrand(data, i, i * 0.1, 0, 0, 0.02, 0, 1, 0, 0.001, 0.1, 0.3, 0.05, 1.3);
    }
    const batch = {
      id: 'moss',
      instanceData: data,
      instanceCount: 10,
      shaderExtension: ext,
      version: 1,
    };
    const cam = makeCamera();
    const env = createDefaultEnvironment();
    const white = {
      id: 'w',
      texture: {} as WebGLTexture,
      width: 1,
      height: 1,
      format: 'rgba8' as const,
      isSrgb: false,
      mipmapped: false,
    };

    pass.draw(
      gl,
      store,
      {
        batch,
        activeCount: 6,
        camera: cam,
        environment: env,
        viewportPhysicalHeight: 800,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      white,
    );
    pass.draw(
      gl,
      store,
      {
        batch,
        activeCount: 10,
        camera: cam,
        environment: env,
        viewportPhysicalHeight: 800,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      white,
    );

    expect(bufferUploads).toBe(1);
    expect(drawCounts).toEqual([
      { mode: 0x0004, count: 3, instances: 6 },
      { mode: 0x0004, count: 3, instances: 10 },
    ]);
    expect(divisors).toEqual([
      { loc: 0, div: 1 },
      { loc: 1, div: 1 },
      { loc: 2, div: 1 },
    ]);
    expect(patchGlslStrandVertexShader(SURFACE_STRAND_VERTEX_SHADER, ext)).toContain(
      'extWorldPos.y += u_ext[0].x;',
    );

    pass.dispose(gl);
    expect(liveBuffers.size).toBe(0);
    expect(liveVaos.size).toBe(0);
    expect(livePrograms.size).toBe(0);
  });
});
