import {
  type LocalShadowFrameData,
  MAX_EXTRA_DIRECTIONAL_LIGHTS,
  MAX_FORWARD_LIGHTS,
  MAX_LOCAL_SHADOW_TILES,
  type RenderEnvironment,
} from '@ure/renderer-core';
export { LIGHTS_UBO_CHUNK } from './gl-lights-shader';

interface Vec3Ref {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Unified 32-Light (`PointLight` + `SpotLight`) + 3 Extra Directional Lights + 8-Tile Local
 * Shadow Atlas WebGL2 `std140` UBO (`LightsBlock`, ADR-0026, ADR-0123, ADR-0124).
 */
export const LIGHTS_UBO_BINDING = 0;

const OFF_POS_RANGE = 4;
const OFF_COLOR_INT = OFF_POS_RANGE + MAX_FORWARD_LIGHTS * 4;
const OFF_SPOT_DIR_OUTER = OFF_COLOR_INT + MAX_FORWARD_LIGHTS * 4;
const OFF_SPOT_INNER = OFF_SPOT_DIR_OUTER + MAX_FORWARD_LIGHTS * 4;
const OFF_EXTRA_DIR_META = OFF_SPOT_INNER + MAX_FORWARD_LIGHTS * 4;
const OFF_EXTRA_DIR_DIRS = OFF_EXTRA_DIR_META + 4;
const OFF_EXTRA_DIR_COLORS = OFF_EXTRA_DIR_DIRS + MAX_EXTRA_DIRECTIONAL_LIGHTS * 4;
const OFF_LOCAL_SHADOW_META = OFF_EXTRA_DIR_COLORS + MAX_EXTRA_DIRECTIONAL_LIGHTS * 4;
const OFF_LOCAL_SHADOW_VP = OFF_LOCAL_SHADOW_META + 4;
const OFF_VOXEL_BOUNDS_MIN = OFF_LOCAL_SHADOW_VP + MAX_LOCAL_SHADOW_TILES * 16;
const LIGHTS_UBO_FLOATS = OFF_VOXEL_BOUNDS_MIN + 12;

export function bindLightsUboBlock(gl: WebGL2RenderingContext, program: WebGLProgram): void {
  if (
    typeof gl.getUniformBlockIndex !== 'function' ||
    typeof gl.uniformBlockBinding !== 'function'
  ) {
    return;
  }
  const blockIndex = gl.getUniformBlockIndex(program, 'LightsBlock');
  const invalid = gl.INVALID_INDEX ?? 0xffffffff;
  if (blockIndex !== invalid && blockIndex >= 0) {
    gl.uniformBlockBinding(program, blockIndex, LIGHTS_UBO_BINDING);
  }
}

interface CandidateLight {
  px: number;
  py: number;
  pz: number;
  range: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  dx: number;
  dy: number;
  dz: number;
  outerCos: number;
  innerCos: number;
  shadowSlot: number;
  shadowBias: number;
  isPoint: number;
  score: number;
}

import type { GlShadowMapRecord } from './gl-targets';
import type { GlTextureRecord } from './gl-resources';
import { type GlFrameStateCache, setSamplerUnit } from './gl-frame-cache';
import type { CompiledGlProgram } from './gl-utils';

export function bindLocalShadowSampler(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  shadowRec: GlShadowMapRecord | null,
  fallbackWhite: GlTextureRecord,
  texCache?: GlFrameStateCache,
): void {
  const tex = shadowRec ? shadowRec.depthTexture : fallbackWhite.texture;
  if (texCache) {
    texCache.bindTexture2D(gl, 15, tex);
  } else {
    gl.activeTexture(gl.TEXTURE0 + 15);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }
  setSamplerUnit(gl, prog, 'u_localShadowMap', 15);
}

/**
 * Persistent WebGL2 Uniform Buffer uploading dynamic lights, extra directional lights, and
 * local shadow atlas matrices once per frame with zero steady-state allocations.
 */
export class GlLightsUbo {
  private buffer: WebGLBuffer | null = null;
  private readonly data = new Float32Array(LIGHTS_UBO_FLOATS);
  private readonly candidates: CandidateLight[] = [];
  private uploadedThisFrame = false;

  public initialize(gl: WebGL2RenderingContext): void {
    this.dispose(gl);
    const uboTarget = gl.UNIFORM_BUFFER ?? 0x8a11;
    const buf = gl.createBuffer();
    if (!buf) return;
    this.buffer = buf;
    gl.bindBuffer(uboTarget, buf);
    gl.bufferData(uboTarget, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(uboTarget, null);
    if (typeof gl.bindBufferBase === 'function') {
      gl.bindBufferBase(uboTarget, LIGHTS_UBO_BINDING, buf);
    }
    this.uploadedThisFrame = false;
  }

  public beginFrame(): void {
    this.uploadedThisFrame = false;
  }

  public ensureUploaded(
    gl: WebGL2RenderingContext,
    env: RenderEnvironment,
    cameraPos: Vec3Ref,
    localShadows?: LocalShadowFrameData | null,
  ): void {
    if (this.uploadedThisFrame || !this.buffer) return;
    this.uploadedThisFrame = true;

    let count = 0;
    const pts = env.pointLights;
    const spots = env.spotLights;
    const totalRaw = pts.length + spots.length;
    const slotMap = localShadows?.slotMap ?? null;

    if (totalRaw <= MAX_FORWARD_LIGHTS) {
      for (let i = 0; i < pts.length && count < MAX_FORWARD_LIGHTS; i++) {
        const l = pts[i];
        if (!l || l.enabled === false || l.intensity <= 0) continue;
        const slot = slotMap?.get(l) ?? -1;
        this.writeSlot(
          count++,
          l.position.x,
          l.position.y,
          l.position.z,
          l.range,
          l.color.r,
          l.color.g,
          l.color.b,
          l.intensity,
          0,
          -1,
          0,
          -2.0,
          -2.0,
          slot,
          l.shadowBias ?? 0.004,
          1,
        );
      }
      for (let i = 0; i < spots.length && count < MAX_FORWARD_LIGHTS; i++) {
        const s = spots[i];
        if (!s || s.enabled === false || s.intensity <= 0) continue;
        const len = Math.hypot(s.direction.x, s.direction.y, s.direction.z);
        const inv = len > 1e-5 ? 1 / len : 0;
        const slot = slotMap?.get(s) ?? -1;
        this.writeSlot(
          count++,
          s.position.x,
          s.position.y,
          s.position.z,
          s.range,
          s.color.r,
          s.color.g,
          s.color.b,
          s.intensity,
          inv > 0 ? s.direction.x * inv : 0,
          inv > 0 ? s.direction.y * inv : -1,
          inv > 0 ? s.direction.z * inv : 0,
          Math.cos(s.outerConeAngle),
          Math.cos(s.innerConeAngle),
          slot,
          s.shadowBias ?? 0.0025,
          0,
        );
      }
    } else {
      let candCount = 0;
      const pushCand = (
        px: number,
        py: number,
        pz: number,
        range: number,
        r: number,
        g: number,
        b: number,
        intensity: number,
        dx: number,
        dy: number,
        dz: number,
        outerCos: number,
        innerCos: number,
        shadowSlot: number,
        shadowBias: number,
        isPoint: number,
      ): void => {
        const ex = px - cameraPos.x;
        const ey = py - cameraPos.y;
        const ez = pz - cameraPos.z;
        const score = (intensity * range) / (ex * ex + ey * ey + ez * ez + 4);
        let c = this.candidates[candCount];
        if (!c) {
          c = {
            px,
            py,
            pz,
            range,
            r,
            g,
            b,
            intensity,
            dx,
            dy,
            dz,
            outerCos,
            innerCos,
            shadowSlot,
            shadowBias,
            isPoint,
            score,
          };
          this.candidates.push(c);
        } else {
          Object.assign(c, {
            px,
            py,
            pz,
            range,
            r,
            g,
            b,
            intensity,
            dx,
            dy,
            dz,
            outerCos,
            innerCos,
            shadowSlot,
            shadowBias,
            isPoint,
            score,
          });
        }
        candCount++;
      };
      for (let i = 0; i < pts.length; i++) {
        const l = pts[i];
        if (!l || l.enabled === false || l.intensity <= 0) continue;
        pushCand(
          l.position.x,
          l.position.y,
          l.position.z,
          l.range,
          l.color.r,
          l.color.g,
          l.color.b,
          l.intensity,
          0,
          -1,
          0,
          -2.0,
          -2.0,
          slotMap?.get(l) ?? -1,
          l.shadowBias ?? 0.004,
          1,
        );
      }
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        if (!s || s.enabled === false || s.intensity <= 0) continue;
        const len = Math.hypot(s.direction.x, s.direction.y, s.direction.z);
        const inv = len > 1e-5 ? 1 / len : 0;
        pushCand(
          s.position.x,
          s.position.y,
          s.position.z,
          s.range,
          s.color.r,
          s.color.g,
          s.color.b,
          s.intensity,
          inv > 0 ? s.direction.x * inv : 0,
          inv > 0 ? s.direction.y * inv : -1,
          inv > 0 ? s.direction.z * inv : 0,
          Math.cos(s.outerConeAngle),
          Math.cos(s.innerConeAngle),
          slotMap?.get(s) ?? -1,
          s.shadowBias ?? 0.0025,
          0,
        );
      }
      this.candidates.length = candCount;
      this.candidates.sort((a, b) => b.score - a.score);
      const limit = Math.min(candCount, MAX_FORWARD_LIGHTS);
      for (let i = 0; i < limit; i++) {
        const c = this.candidates[i];
        if (!c) continue;
        this.writeSlot(
          count++,
          c.px,
          c.py,
          c.pz,
          c.range,
          c.r,
          c.g,
          c.b,
          c.intensity,
          c.dx,
          c.dy,
          c.dz,
          c.outerCos,
          c.innerCos,
          c.shadowSlot,
          c.shadowBias,
          c.isPoint,
        );
      }
    }

    this.data[0] = count;
    const dirs = env.directionalLights;
    let dirCount = 0;
    if (dirs) {
      for (let i = 0; i < dirs.length && dirCount < MAX_EXTRA_DIRECTIONAL_LIGHTS; i++) {
        const d = dirs[i];
        if (!d || d.intensity <= 0) continue;
        const len = Math.hypot(d.direction.x, d.direction.y, d.direction.z);
        const inv = len > 1e-6 ? 1 / len : 0;
        const o = dirCount * 4;
        this.data[OFF_EXTRA_DIR_DIRS + o] = inv > 0 ? d.direction.x * inv : 0;
        this.data[OFF_EXTRA_DIR_DIRS + o + 1] = inv > 0 ? d.direction.y * inv : 1;
        this.data[OFF_EXTRA_DIR_DIRS + o + 2] = inv > 0 ? d.direction.z * inv : 0;
        this.data[OFF_EXTRA_DIR_DIRS + o + 3] = 0;
        this.data[OFF_EXTRA_DIR_COLORS + o] = d.color.r;
        this.data[OFF_EXTRA_DIR_COLORS + o + 1] = d.color.g;
        this.data[OFF_EXTRA_DIR_COLORS + o + 2] = d.color.b;
        this.data[OFF_EXTRA_DIR_COLORS + o + 3] = d.intensity;
        dirCount++;
      }
    }
    this.data[OFF_EXTRA_DIR_META] = dirCount;

    const tileCount = localShadows?.tileCount ?? 0;
    this.data[OFF_LOCAL_SHADOW_META] = tileCount;
    this.data[OFF_LOCAL_SHADOW_META + 1] =
      localShadows && localShadows.atlasResolution > 0 ? 1 / localShadows.atlasResolution : 0;
    this.data[OFF_LOCAL_SHADOW_META + 2] = localShadows?.pcfEnabled ? 1 : 0;
    this.data[OFF_LOCAL_SHADOW_META + 3] = 0;
    if (localShadows && tileCount > 0) {
      this.data.set(localShadows.matrices.subarray(0, tileCount * 16), OFF_LOCAL_SHADOW_VP);
    }

    const vox = env.iblShadows;
    const voxOn = Boolean(vox && vox.enabled && vox.voxelTexture);
    if (vox && voxOn) {
      const bMin = vox.boundsMin;
      const bMax = vox.boundsMax;
      this.data[OFF_VOXEL_BOUNDS_MIN] = bMin.x;
      this.data[OFF_VOXEL_BOUNDS_MIN + 1] = bMin.y;
      this.data[OFF_VOXEL_BOUNDS_MIN + 2] = bMin.z;
      this.data[OFF_VOXEL_BOUNDS_MIN + 3] = 1;
      this.data[OFF_VOXEL_BOUNDS_MIN + 4] = 1 / Math.max(1e-4, bMax.x - bMin.x);
      this.data[OFF_VOXEL_BOUNDS_MIN + 5] = 1 / Math.max(1e-4, bMax.y - bMin.y);
      this.data[OFF_VOXEL_BOUNDS_MIN + 6] = 1 / Math.max(1e-4, bMax.z - bMin.z);
      this.data[OFF_VOXEL_BOUNDS_MIN + 7] = vox.strength;
      this.data[OFF_VOXEL_BOUNDS_MIN + 8] = vox.maxSteps;
      this.data[OFF_VOXEL_BOUNDS_MIN + 9] = vox.stepScale;
      this.data[OFF_VOXEL_BOUNDS_MIN + 10] = vox.biasVoxels;
      this.data[OFF_VOXEL_BOUNDS_MIN + 11] = vox.specularStrength;
    } else {
      this.data[OFF_VOXEL_BOUNDS_MIN + 3] = 0;
    }

    const uboTarget = gl.UNIFORM_BUFFER ?? 0x8a11;
    gl.bindBuffer(uboTarget, this.buffer);
    gl.bufferSubData(uboTarget, 0, this.data);
    gl.bindBuffer(uboTarget, null);
    if (typeof gl.bindBufferBase === 'function') {
      gl.bindBufferBase(uboTarget, LIGHTS_UBO_BINDING, this.buffer);
    }
  }

  public clearWithoutDelete(): void {
    this.buffer = null;
    this.uploadedThisFrame = false;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl && this.buffer) gl.deleteBuffer(this.buffer);
    this.clearWithoutDelete();
  }

  private writeSlot(
    index: number,
    px: number,
    py: number,
    pz: number,
    range: number,
    r: number,
    g: number,
    b: number,
    intensity: number,
    dx: number,
    dy: number,
    dz: number,
    outerCos: number,
    innerCos: number,
    shadowSlot: number,
    shadowBias: number,
    isPoint: number,
  ): void {
    const o = index * 4;
    this.data[OFF_POS_RANGE + o] = px;
    this.data[OFF_POS_RANGE + o + 1] = py;
    this.data[OFF_POS_RANGE + o + 2] = pz;
    this.data[OFF_POS_RANGE + o + 3] = Math.max(0.1, range);
    this.data[OFF_COLOR_INT + o] = r;
    this.data[OFF_COLOR_INT + o + 1] = g;
    this.data[OFF_COLOR_INT + o + 2] = b;
    this.data[OFF_COLOR_INT + o + 3] = intensity;
    this.data[OFF_SPOT_DIR_OUTER + o] = dx;
    this.data[OFF_SPOT_DIR_OUTER + o + 1] = dy;
    this.data[OFF_SPOT_DIR_OUTER + o + 2] = dz;
    this.data[OFF_SPOT_DIR_OUTER + o + 3] = outerCos;
    this.data[OFF_SPOT_INNER + o] = innerCos;
    this.data[OFF_SPOT_INNER + o + 1] = shadowSlot;
    this.data[OFF_SPOT_INNER + o + 2] = shadowBias;
    this.data[OFF_SPOT_INNER + o + 3] = isPoint;
  }
}
