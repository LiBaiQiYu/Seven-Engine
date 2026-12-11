import { MAX_FORWARD_LIGHTS, type RenderEnvironment } from '@ure/renderer-core';

interface Vec3Ref {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Unified 32-Light (`PointLight` + `SpotLight`) WebGL2 `std140` Uniform Buffer Object (`LightsBlock`)
 * shared across PBR, Instanced PBR, and 4-Layer Terrain Splat shaders with 1 upload per frame (ADR-0026).
 */

export const LIGHTS_UBO_BINDING = 0;

// Layout: vec4 meta + 4 × vec4[32] = 4 + 512 = 516 floats (2064 bytes)
const LIGHTS_UBO_FLOATS = 4 + MAX_FORWARD_LIGHTS * 16;
const OFF_POS_RANGE = 4;
const OFF_COLOR_INT = OFF_POS_RANGE + MAX_FORWARD_LIGHTS * 4;
const OFF_SPOT_DIR_OUTER = OFF_COLOR_INT + MAX_FORWARD_LIGHTS * 4;
const OFF_SPOT_INNER = OFF_SPOT_DIR_OUTER + MAX_FORWARD_LIGHTS * 4;

export const LIGHTS_UBO_CHUNK = `
#define MAX_FORWARD_LIGHTS 32

layout(std140) uniform LightsBlock {
  vec4 u_lightMeta;
  vec4 u_lightPosRange[MAX_FORWARD_LIGHTS];
  vec4 u_lightColorIntensity[MAX_FORWARD_LIGHTS];
  vec4 u_lightSpotDirOuter[MAX_FORWARD_LIGHTS];
  vec4 u_lightSpotInner[MAX_FORWARD_LIGHTS];
};

vec3 evaluateDynamicLights(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  vec3 albedo,
  float metallic,
  float roughness,
  vec3 F0,
  bool evalSss
) {
  int lightCount = int(u_lightMeta.x + 0.5);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < MAX_FORWARD_LIGHTS; i++) {
    if (i >= lightCount) break;
    vec4 pr = u_lightPosRange[i];
    vec3 toLight = pr.xyz - worldPos;
    float distSq = dot(toLight, toLight);
    float range = max(pr.w, 0.001);
    if (distSq >= range * range) continue;
    float dist = sqrt(max(distSq, 0.0001));
    vec3 L = toLight / dist;

    float spotAtten = 1.0;
    vec4 spotDirOuter = u_lightSpotDirOuter[i];
    if (spotDirOuter.w > -1.5) {
      float cosTheta = dot(-L, spotDirOuter.xyz);
      float outerCos = spotDirOuter.w;
      float innerCos = max(u_lightSpotInner[i].x, outerCos + 0.002);
      spotAtten = smoothstep(outerCos, innerCos, cosTheta);
      if (spotAtten <= 0.001) continue;
    }

    float ratio = dist / range;
    float r2 = ratio * ratio;
    float window = clamp(1.0 - r2 * r2, 0.0, 1.0);
    float atten = ((window * window) / (distSq + 1.0)) * spotAtten;
    vec4 ci = u_lightColorIntensity[i];
    vec3 radiance = ci.rgb * (ci.a * atten);
    acc += evaluateDirectPbr(N, V, L, radiance, albedo, metallic, roughness, F0);
    if (evalSss) {
      acc += evaluateSubsurfaceBounce(N, V, L, radiance, albedo);
    }
  }
  return acc;
}
`;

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
  score: number;
}

/**
 * Persistent WebGL2 Uniform Buffer uploading up to 32 active Point + Spot lights once per frame
 * with zero per-frame allocations and automatic camera-proximity prioritization when > 32 lights exist.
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
  ): void {
    if (this.uploadedThisFrame || !this.buffer) return;
    this.uploadedThisFrame = true;

    let count = 0;
    const pts = env.pointLights;
    const spots = env.spotLights;
    const totalRaw = pts.length + spots.length;

    if (totalRaw <= MAX_FORWARD_LIGHTS) {
      for (let i = 0; i < pts.length && count < MAX_FORWARD_LIGHTS; i++) {
        const l = pts[i];
        if (!l || l.enabled === false || l.intensity <= 0) continue;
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
        );
      }
      for (let i = 0; i < spots.length && count < MAX_FORWARD_LIGHTS; i++) {
        const s = spots[i];
        if (!s || s.enabled === false || s.intensity <= 0) continue;
        const len = Math.hypot(s.direction.x, s.direction.y, s.direction.z);
        const inv = len > 1e-5 ? 1 / len : 0;
        const dx = inv > 0 ? s.direction.x * inv : 0;
        const dy = inv > 0 ? s.direction.y * inv : -1;
        const dz = inv > 0 ? s.direction.z * inv : 0;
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
          dx,
          dy,
          dz,
          Math.cos(s.outerConeAngle),
          Math.cos(s.innerConeAngle),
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
      ): void => {
        const ex = px - cameraPos.x;
        const ey = py - cameraPos.y;
        const ez = pz - cameraPos.z;
        const score = (intensity * range) / (ex * ex + ey * ey + ez * ez + 4);
        let slot = this.candidates[candCount];
        if (!slot) {
          slot = {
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
            score,
          };
          this.candidates.push(slot);
        } else {
          slot.px = px;
          slot.py = py;
          slot.pz = pz;
          slot.range = range;
          slot.r = r;
          slot.g = g;
          slot.b = b;
          slot.intensity = intensity;
          slot.dx = dx;
          slot.dy = dy;
          slot.dz = dz;
          slot.outerCos = outerCos;
          slot.innerCos = innerCos;
          slot.score = score;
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
        );
      }
    }

    this.data[0] = count;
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
    if (gl && this.buffer) {
      gl.deleteBuffer(this.buffer);
    }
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
    this.data[OFF_SPOT_INNER + o + 1] = 0;
    this.data[OFF_SPOT_INNER + o + 2] = 0;
    this.data[OFF_SPOT_INNER + o + 3] = 0;
  }
}
