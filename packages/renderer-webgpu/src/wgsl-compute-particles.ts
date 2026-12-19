/**
 * WGSL compute + instanced billboard render shaders for GPU-resident particles (ADR-0104 / URE-0039).
 *
 * Particle layout (`COMPUTE_PARTICLE_FLOATS = 12`, 48 bytes):
 * - `[0..3]`  posLife:    xyz world position, w remaining life (seconds)
 * - `[4..7]`  velMaxLife: xyz velocity, w initial/respawn max life (seconds)
 * - `[8..11]` colorSize:  rgb linear HDR color, w world billboard half-size
 */

export const WGSL_COMPUTE_PARTICLES = /* wgsl */ `
struct Particle {
  posLife: vec4f,
  velMaxLife: vec4f,
  colorSize: vec4f,
}

struct SimParams {
  dtTime: vec4f,
  curl: vec4f,
  world: vec4f,
  attractors: array<vec4f, 4>,
  countPad: vec4u,
}

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read> src: array<Particle>;
@group(0) @binding(2) var<storage, read_write> dst: array<Particle>;

fn hash11(x: f32) -> f32 {
  let h = fract(sin(x * 127.1 + 311.7) * 43758.5453123);
  return h;
}

fn hashDir(seed: f32) -> vec3f {
  let u = hash11(seed * 1.13 + 0.7) * 2.0 - 1.0;
  let theta = hash11(seed * 2.71 + 1.9) * 6.2831853;
  let s = sqrt(max(0.0, 1.0 - u * u));
  return vec3f(s * cos(theta), u, s * sin(theta));
}

// Divergence-free trigonometric curl-noise field for swirling filaments with zero texture reads.
fn curlField(p: vec3f) -> vec3f {
  let sx = sin(p.y * 1.17 + 0.3) * cos(p.z * 0.93 + 1.1);
  let sy = sin(p.z * 1.23 + 2.4) * cos(p.x * 0.89 + 0.7);
  let sz = sin(p.x * 1.11 + 1.8) * cos(p.y * 0.97 + 3.1);
  let cx = -sin(p.y * 0.97 + 3.1) * sin(p.x * 1.11 + 1.8) * 0.97 - cos(p.z * 1.23 + 2.4) * cos(p.x * 0.89 + 0.7) * 1.23;
  let cy = -sin(p.z * 0.93 + 1.1) * sin(p.y * 1.17 + 0.3) * 0.93 - cos(p.x * 1.11 + 1.8) * cos(p.y * 0.97 + 3.1) * 1.11;
  let cz = -sin(p.x * 0.89 + 0.7) * sin(p.z * 1.23 + 2.4) * 0.89 - cos(p.y * 1.17 + 0.3) * cos(p.z * 0.93 + 1.1) * 1.17;
  return vec3f(cx + 0.25 * (sy - sz), cy + 0.25 * (sz - sx), cz + 0.25 * (sx - sy));
}

@compute @workgroup_size(64)
fn cs_particles(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= params.countPad.x) {
    return;
  }

  var p = src[idx];
  let dt = clamp(params.dtTime.x, 0.0, 0.05);
  let t = params.dtTime.y;
  let damping = max(params.dtTime.z, 0.0);
  let maxSpeed = max(params.dtTime.w, 0.1);
  let curlStrength = params.curl.x;
  let curlFreq = params.curl.y;
  let attractorCount = min(u32(max(params.curl.z, 0.0)), 4u);
  let softening2 = max(params.curl.w, 0.01);

  var pos = p.posLife.xyz;
  var vel = p.velMaxLife.xyz;
  var life = p.posLife.w - dt;
  let maxLife = max(p.velMaxLife.w, 0.25);

  if (life <= 0.0) {
    let fseed = f32(idx) * 0.0173 + f32(params.countPad.y) * 0.131 + t * 3.7;
    let dir = hashDir(fseed);
    let r = max(params.world.w, 0.2) * (0.2 + 0.8 * pow(hash11(fseed + 13.7), 0.5));
    pos = params.world.xyz + dir * r;
    let tangent = normalize(cross(dir, vec3f(0.0, 1.0, 0.05)) + vec3f(1e-4, 0.0, 0.0));
    vel = tangent * (0.25 * maxSpeed * (0.3 + 0.7 * hash11(fseed + 29.3)));
    life = maxLife * (0.65 + 0.35 * hash11(fseed + 41.1));
  } else {
    var acc = curlField(pos * curlFreq + vec3f(t * 0.21, -t * 0.17, t * 0.13)) * curlStrength;
    for (var i = 0u; i < attractorCount; i = i + 1u) {
      let a = params.attractors[i];
      let d = a.xyz - pos;
      let r2 = dot(d, d) + softening2;
      let invR = inverseSqrt(r2);
      acc = acc + d * (a.w * invR * invR * invR);
    }
    vel = (vel + acc * dt) * exp(-damping * dt);
    let spd = length(vel);
    if (spd > maxSpeed) {
      vel = vel * (maxSpeed / spd);
    }
    pos = pos + vel * dt;
  }

  p.posLife = vec4f(pos, life);
  p.velMaxLife = vec4f(vel, maxLife);
  dst[idx] = p;
}
`;

export const WGSL_COMPUTE_PARTICLE_RENDER = /* wgsl */ `
struct RenderParams {
  viewProj: mat4x4f,
  right: vec4f,
  up: vec4f,
}

@group(0) @binding(0) var<uniform> rp: RenderParams;

struct ParticleOut {
  @builtin(position) clip: vec4f,
  @location(0) local: vec2f,
  @location(1) color: vec3f,
  @location(2) fade: f32,
}

@vertex
fn vs_particle(
  @builtin(vertex_index) vid: u32,
  @location(0) posLife: vec4f,
  @location(1) velMaxLife: vec4f,
  @location(2) colorSize: vec4f,
) -> ParticleOut {
  let corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0),
    vec2f(1.0, -1.0),
    vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0),
    vec2f(1.0, 1.0),
    vec2f(-1.0, 1.0),
  );
  let uv = corners[vid];
  let ratio = clamp(posLife.w / max(velMaxLife.w, 0.001), 0.0, 1.0);
  let fade = sin(ratio * 3.14159265);
  let size = colorSize.w * (0.35 + 0.65 * fade);
  let world = posLife.xyz + (rp.right.xyz * uv.x + rp.up.xyz * uv.y) * size;
  return ParticleOut(rp.viewProj * vec4f(world, 1.0), uv, colorSize.rgb, fade);
}

fn shadeParticle(in: ParticleOut) -> vec4f {
  let d2 = dot(in.local, in.local);
  if (d2 > 1.0) {
    discard;
  }
  let glow = exp(-d2 * 4.5) * (1.0 - d2) * in.fade;
  return vec4f(in.color * glow, glow);
}

@fragment
fn fs_particle(in: ParticleOut) -> @location(0) vec4f {
  return shadeParticle(in);
}

struct ParticleMrtOut {
  @location(0) color: vec4f,
  @location(1) surface: vec4f,
}

@fragment
fn fs_particle_mrt(in: ParticleOut) -> ParticleMrtOut {
  return ParticleMrtOut(shadeParticle(in), vec4f(0.0));
}
`;
