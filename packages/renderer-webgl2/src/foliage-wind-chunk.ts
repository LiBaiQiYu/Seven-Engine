import type { Material, RenderEnvironment } from '@ure/renderer-core';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Shared GLSL ES 3.00 3-Tier Hierarchical Foliage Vertex Wind Chunk (ADR-0023).
 *
 * Included identically by BOTH `SHARED_VERTEX_SHADER` (main pass) and `SHADOW_DEPTH_VERTEX_SHADER`
 * (CSM shadow pass) so dynamic tree canopies cast wind-synchronized real-time ground shadows.
 */
export const FOLIAGE_WIND_VERTEX_CHUNK = `
uniform int u_foliageWindEnabled;
uniform vec3 u_windDir;
uniform vec4 u_windParams;      // x=speed, y=gustStrength, z=gustFreq, w=time
uniform vec4 u_foliageParams;   // x=trunkStrength, y=branchStrength, z=flutterStrength, w=treeHeight
uniform float u_foliagePhase;
uniform vec4 u_windImpulses[2]; // xyz=center, w=radius
uniform vec2 u_windImpData[2];  // x=strength, y=progress

vec3 computeFoliageWindOffset(vec3 localPos, vec3 worldPos, vec3 treeOrigin) {
  if (u_foliageWindEnabled == 0) return vec3(0.0);

  float speed = u_windParams.x;
  float gustStr = u_windParams.y;
  float gustFreq = u_windParams.z;
  float t = u_windParams.w;

  float treeH = max(u_foliageParams.w, 0.5);
  float hFrac = clamp(localPos.y / treeH, 0.0, 1.35);
  float radial = length(localPos.xz);

  vec3 wDir = normalize(u_windDir + vec3(1e-4, 0.0, 0.0));
  vec3 wPerp = vec3(-wDir.z, 0.0, wDir.x);

  // Traveling gust wave moving coherently across the world
  float along = dot(treeOrigin.xz, wDir.xz);
  float gustWave = 0.5 + 0.5 * sin(along * 0.18 - t * (1.5 + speed * 0.22) * gustFreq + u_foliagePhase);
  float windMag = (speed * 0.14) * (1.0 + (gustWave - 0.35) * gustStr);

  // Tier 1: Primary trunk/bough bend scaling smoothly as height^1.8
  float bendW = pow(hFrac, 1.8) * u_foliageParams.x;
  float swayOsc = sin(t * (1.6 + speed * 0.14) + u_foliagePhase + along * 0.12);
  vec3 disp = wDir * (bendW * windMag * (0.72 + 0.38 * swayOsc))
            + wPerp * (bendW * windMag * 0.24 * cos(t * 1.15 + u_foliagePhase * 1.7));

  // Tier 2: Secondary branch-tip radial bend & vertical bob
  float branchPhase = dot(localPos.xz, vec2(1.9, 2.3)) + u_foliagePhase * 2.1;
  float branchWave = sin(t * (2.8 + speed * 0.22) + branchPhase);
  float branchAmt = clamp(radial / max(treeH * 0.45, 0.5), 0.0, 1.5) * smoothstep(0.18, 0.72, hFrac) * u_foliageParams.y;
  disp += wDir * (branchAmt * windMag * 0.55 * branchWave);
  disp.y -= abs(disp.x) * 0.08 + abs(disp.z) * 0.08;

  // Tier 3: High-frequency leaf cluster flutter
  float flutterMask = smoothstep(0.24, 0.85, hFrac) * u_foliageParams.z;
  float flA = sin(worldPos.x * 4.3 + worldPos.z * 3.7 + t * (5.5 + speed * 0.45));
  float flB = cos(worldPos.y * 5.1 - worldPos.x * 3.2 + t * (4.8 + speed * 0.38));
  disp += vec3(flA, flB * 0.65, -flA * 0.7 + flB * 0.5) * (flutterMask * (0.12 + windMag * 0.35));

  // Localized radial shockwave wind impulses (up to 2 active simultaneously)
  for (int i = 0; i < 2; i++) {
    float r = u_windImpulses[i].w;
    float str = u_windImpData[i].x;
    if (r > 0.05 && str > 0.001) {
      vec3 d = worldPos - u_windImpulses[i].xyz;
      float dist = length(d);
      if (dist < r && dist > 1e-4) {
        float prog = u_windImpData[i].y;
        float front = prog * r;
        float offset = (dist - front) / max(r * 0.28, 0.25);
        float ring = exp(-offset * offset);
        float env = (1.0 - prog) * (1.0 - dist / r);
        float push = str * (0.35 * env + 0.75 * ring * (1.0 - prog)) * pow(hFrac, 1.35) * 0.14;
        disp += (d / dist) * push;
      }
    }
  }

  return disp;
}
`;

const IMP_POS_SCRATCH = new Float32Array(8);
const IMP_DATA_SCRATCH = new Float32Array(4);

/** Upload hierarchical foliage wind uniforms (shared by PBR and Shadow depth passes). */
export function uploadFoliageWindUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  env: RenderEnvironment | undefined,
  material: Material | undefined,
): void {
  const wind = env?.wind;
  const fw = material?.foliageWind ?? null;
  const active = Boolean(wind?.enabled && fw);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_foliageWindEnabled'), active ? 1 : 0);
  if (!active || !wind || !fw) return;

  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_windDir'),
    wind.direction.x,
    wind.direction.y,
    wind.direction.z,
  );
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_windParams'),
    wind.speed,
    wind.gustStrength,
    wind.gustFrequency,
    wind.time,
  );
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_foliageParams'),
    fw.trunkStrength,
    fw.branchStrength,
    fw.flutterStrength,
    fw.treeHeight,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_foliagePhase'), fw.phaseOffset);

  IMP_POS_SCRATCH.fill(0);
  IMP_DATA_SCRATCH.fill(0);
  const count = Math.min(2, wind.impulses.length);
  for (let i = 0; i < count; i++) {
    const imp = wind.impulses[i];
    if (!imp) continue;
    IMP_POS_SCRATCH[i * 4] = imp.x;
    IMP_POS_SCRATCH[i * 4 + 1] = imp.y;
    IMP_POS_SCRATCH[i * 4 + 2] = imp.z;
    IMP_POS_SCRATCH[i * 4 + 3] = imp.radius;
    IMP_DATA_SCRATCH[i * 2] = imp.strength;
    IMP_DATA_SCRATCH[i * 2 + 1] = imp.progress;
  }
  gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_windImpulses'), IMP_POS_SCRATCH);
  gl.uniform2fv(getCachedUniformLocation(gl, prog, 'u_windImpData'), IMP_DATA_SCRATCH);
}
