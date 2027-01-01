import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/** Maximum number of texture image units tracked by `GlFrameStateCache`. */
export const MAX_CACHED_TEXTURE_UNITS = 24;

const UNSET = Symbol('unset');
type CachedTex = WebGLTexture | null | typeof UNSET;

/**
 * Per-frame WebGL2 texture-unit binding cache preventing redundant `activeTexture`/`bindTexture`
 * state transitions across consecutive mesh draws while remaining safe across raw-GL sub-passes.
 */
export class GlFrameStateCache {
  public frameId = 0;

  private activeUnit = -1;
  private readonly bound2D: CachedTex[] = new Array<CachedTex>(MAX_CACHED_TEXTURE_UNITS).fill(
    UNSET,
  );
  private readonly boundCube: CachedTex[] = new Array<CachedTex>(MAX_CACHED_TEXTURE_UNITS).fill(
    UNSET,
  );
  private readonly bound3D: CachedTex[] = new Array<CachedTex>(MAX_CACHED_TEXTURE_UNITS).fill(
    UNSET,
  );

  public beginFrame(): void {
    this.frameId++;
    this.invalidateTextures();
  }

  public invalidateTextures(): void {
    this.activeUnit = -1;
    this.bound2D.fill(UNSET);
    this.boundCube.fill(UNSET);
    this.bound3D.fill(UNSET);
  }

  public resetAll(): void {
    this.invalidateTextures();
    this.frameId++;
  }

  public bindTexture2D(gl: WebGL2RenderingContext, unit: number, tex: WebGLTexture | null): void {
    if (unit >= 0 && unit < MAX_CACHED_TEXTURE_UNITS) {
      if (this.bound2D[unit] === tex) return;
      this.activate(gl, unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      this.bound2D[unit] = tex;
      return;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    this.activeUnit = -1;
  }

  public bindTextureCube(gl: WebGL2RenderingContext, unit: number, tex: WebGLTexture | null): void {
    if (unit >= 0 && unit < MAX_CACHED_TEXTURE_UNITS) {
      if (this.boundCube[unit] === tex) return;
      this.activate(gl, unit);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
      this.boundCube[unit] = tex;
      return;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
    this.activeUnit = -1;
  }

  public bindTexture3D(gl: WebGL2RenderingContext, unit: number, tex: WebGLTexture | null): void {
    if (unit >= 0 && unit < MAX_CACHED_TEXTURE_UNITS) {
      if (this.bound3D[unit] === tex) return;
      this.activate(gl, unit);
      gl.bindTexture(gl.TEXTURE_3D, tex);
      this.bound3D[unit] = tex;
      return;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_3D, tex);
    this.activeUnit = -1;
  }

  public unbindTexture2D(gl: WebGL2RenderingContext, unit: number): void {
    this.bindTexture2D(gl, unit, null);
  }

  public unbindTextureCube(gl: WebGL2RenderingContext, unit: number): void {
    this.bindTextureCube(gl, unit, null);
  }

  private activate(gl: WebGL2RenderingContext, unit: number): void {
    if (this.activeUnit !== unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      this.activeUnit = unit;
    }
  }
}

/**
 * Upload a sampler uniform integer only once per compiled WebGL2 program when its unit changes.
 * Safe with minimal mock program objects lacking `samplerUnits`.
 */
export function setSamplerUnit(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  name: string,
  unit: number,
): void {
  setCachedUniform1i(gl, prog, name, unit);
}

/**
 * Upload an integer uniform on a compiled WebGL2 program only when its cached value differs.
 * Safe with minimal mock program objects lacking `samplerUnits`.
 */
export function setCachedUniform1i(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  name: string,
  value: number,
): void {
  const map = prog.samplerUnits as Map<string, number> | undefined;
  if (!map) {
    gl.uniform1i(getCachedUniformLocation(gl, prog, name), value);
    return;
  }
  if (map.get(name) === value) return;
  gl.uniform1i(getCachedUniformLocation(gl, prog, name), value);
  map.set(name, value);
}
