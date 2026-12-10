/**
 * GLSL ES 3.00 3D Light Probe Volume & Spherical Harmonics GI sampling chunk (ADR-0021).
 *
 * Trilinearly interpolates 8 bounding corner probes from the compact 4-texel-per-probe RGBA8
 * perceptual atlas (`L0` sqrt HDR up to 6.0, signed `L1x/y/z`, vertical zonal `L2_0`, and
 * indoor `skyVisibility` for realistic specular IBL occlusion).
 */
export const LIGHT_PROBE_GI_CHUNK = `
uniform int u_giEnabled;
uniform sampler2D u_giAtlas;
uniform vec3 u_giBoundsMin;
uniform vec3 u_giBoundsInvSize;
uniform vec3 u_giGridDims;
uniform float u_giIntensity;
uniform float u_giSpecOcclusion;

void fetchGiProbe(
  ivec3 coord,
  int gridY,
  out vec3 l0,
  out vec3 l1x,
  out vec3 l1y,
  out vec3 l1z,
  out vec3 l2,
  out float skyVis
) {
  int row = coord.y + coord.z * gridY;
  int bx = coord.x * 4;
  vec4 t0 = texelFetch(u_giAtlas, ivec2(bx, row), 0);
  vec4 t1 = texelFetch(u_giAtlas, ivec2(bx + 1, row), 0);
  vec4 t2 = texelFetch(u_giAtlas, ivec2(bx + 2, row), 0);
  vec4 t3 = texelFetch(u_giAtlas, ivec2(bx + 3, row), 0);
  l0 = t0.rgb * t0.rgb * 6.0;
  l1x = (vec3(t0.a, t1.rg) - 0.5) * 12.0;
  l1y = (vec3(t1.ba, t2.r) - 0.5) * 12.0;
  l1z = (t2.gba - 0.5) * 12.0;
  l2 = (t3.rgb - 0.5) * 12.0;
  skyVis = t3.a;
}

vec3 sampleLightProbeGi(vec3 worldPos, vec3 N, out float outSkyVis) {
  vec3 uvw = clamp((worldPos - u_giBoundsMin) * u_giBoundsInvSize, vec3(0.0), vec3(1.0));
  vec3 maxIdx = max(u_giGridDims - vec3(1.0), vec3(1.0));
  vec3 gp = uvw * maxIdx;
  ivec3 c0 = ivec3(floor(gp));
  ivec3 c1 = min(c0 + ivec3(1), ivec3(u_giGridDims) - ivec3(1));
  vec3 f = fract(gp);
  int gy = int(u_giGridDims.y);

  vec3 l0Acc = vec3(0.0);
  vec3 l1xAcc = vec3(0.0);
  vec3 l1yAcc = vec3(0.0);
  vec3 l1zAcc = vec3(0.0);
  vec3 l2Acc = vec3(0.0);
  float skyAcc = 0.0;

  for (int dz = 0; dz <= 1; dz++) {
    float wz = dz == 0 ? (1.0 - f.z) : f.z;
    int iz = dz == 0 ? c0.z : c1.z;
    for (int dy = 0; dy <= 1; dy++) {
      float wy = dy == 0 ? (1.0 - f.y) : f.y;
      int iy = dy == 0 ? c0.y : c1.y;
      for (int dx = 0; dx <= 1; dx++) {
        float w = (dx == 0 ? (1.0 - f.x) : f.x) * wy * wz;
        int ix = dx == 0 ? c0.x : c1.x;
        vec3 p0, px, py, pz, p2;
        float sv;
        fetchGiProbe(ivec3(ix, iy, iz), gy, p0, px, py, pz, p2, sv);
        l0Acc += p0 * w;
        l1xAcc += px * w;
        l1yAcc += py * w;
        l1zAcc += pz * w;
        l2Acc += p2 * w;
        skyAcc += sv * w;
      }
    }
  }

  outSkyVis = clamp(skyAcc, 0.0, 1.0);
  vec3 irr = l0Acc + l1xAcc * N.x + l1yAcc * N.y + l1zAcc * N.z + l2Acc * (3.0 * N.y * N.y - 1.0);
  return max(irr, vec3(0.0)) * u_giIntensity;
}
`;
