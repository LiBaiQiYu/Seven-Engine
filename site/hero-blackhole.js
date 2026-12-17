const O = Object.freeze({
  performance: Object.freeze({
    tier: "performance",
    maxDpr: 1.5,
    minRenderScale: 0.6,
    maxRenderScale: 1,
    defaultRenderScale: 0.85,
    targetFrameTimeMs: 33.33,
    shadowMapSize: 512,
    maxParticles: 256,
    postProcessEnabled: !1,
    ssrEnabled: !1,
    ssrHalfResolution: !0,
    ssrMaxSteps: 16,
    refractionQuality: "fallback",
    sceneColorPyramidEnabled: !1,
    maxRenderTargets: 2,
    volumetricSteps: 0,
    taaEnabled: !1,
    giEnabled: !0
  }),
  balanced: Object.freeze({
    tier: "balanced",
    maxDpr: 2,
    minRenderScale: 0.7,
    maxRenderScale: 1,
    defaultRenderScale: 1,
    targetFrameTimeMs: 16.67,
    shadowMapSize: 1024,
    maxParticles: 1024,
    postProcessEnabled: !0,
    ssrEnabled: !0,
    ssrHalfResolution: !0,
    ssrMaxSteps: 32,
    refractionQuality: "half",
    sceneColorPyramidEnabled: !0,
    maxRenderTargets: 6,
    volumetricSteps: 16,
    taaEnabled: !0,
    giEnabled: !0
  }),
  quality: Object.freeze({
    tier: "quality",
    maxDpr: 3,
    minRenderScale: 0.8,
    maxRenderScale: 1,
    defaultRenderScale: 1,
    targetFrameTimeMs: 16.67,
    shadowMapSize: 2048,
    maxParticles: 4096,
    postProcessEnabled: !0,
    ssrEnabled: !0,
    ssrHalfResolution: !1,
    ssrMaxSteps: 48,
    refractionQuality: "full",
    sceneColorPyramidEnabled: !0,
    maxRenderTargets: 10,
    volumetricSteps: 24,
    taaEnabled: !0,
    giEnabled: !0
  }),
  ultra: Object.freeze({
    tier: "ultra",
    maxDpr: 3,
    minRenderScale: 0.9,
    maxRenderScale: 1,
    defaultRenderScale: 1,
    targetFrameTimeMs: 16.67,
    shadowMapSize: 4096,
    maxParticles: 8192,
    postProcessEnabled: !0,
    ssrEnabled: !0,
    ssrHalfResolution: !1,
    ssrMaxSteps: 64,
    refractionQuality: "full",
    sceneColorPyramidEnabled: !0,
    maxRenderTargets: 14,
    volumetricSteps: 36,
    taaEnabled: !0,
    giEnabled: !0
  })
});
function X(a, e, m = e.defaultRenderScale) {
  const t = Math.max(1, Number.isFinite(a.logicalWidth) ? a.logicalWidth : 1), i = Math.max(1, Number.isFinite(a.logicalHeight) ? a.logicalHeight : 1), o = a.devicePixelRatio !== void 0 && Number.isFinite(a.devicePixelRatio) && a.devicePixelRatio > 0 ? a.devicePixelRatio : 1, d = Math.min(o, e.maxDpr), c = Math.min(
    e.maxRenderScale,
    Math.max(e.minRenderScale, m)
  ), u = Math.max(1, Math.round(t * d * c)), f = Math.max(1, Math.round(i * d * c)), n = t / i;
  let h;
  Math.abs(t - i) <= 1 ? h = "square" : h = t > i ? "landscape" : "portrait";
  const l = Object.freeze({
    top: Math.max(0, a.safeArea?.top ?? 0),
    right: Math.max(0, a.safeArea?.right ?? 0),
    bottom: Math.max(0, a.safeArea?.bottom ?? 0),
    left: Math.max(0, a.safeArea?.left ?? 0)
  }), D = Math.max(1, t - l.left - l.right), M = Math.max(1, i - l.top - l.bottom);
  return Object.freeze({
    logicalWidth: t,
    logicalHeight: i,
    devicePixelRatio: o,
    effectiveDpr: d,
    renderScale: c,
    physicalWidth: u,
    physicalHeight: f,
    aspectRatio: n,
    orientation: h,
    safeArea: l,
    safeWidth: D,
    safeHeight: M
  });
}
class A {
  state;
  constructor(e = 1831565813) {
    this.state = e >>> 0;
  }
  /** Return current internal 32-bit unsigned seed state for snapshot serialization. */
  getState() {
    return this.state;
  }
  /** Restore internal 32-bit unsigned seed state from a serialized snapshot. */
  setState(e) {
    return this.state = e >>> 0, this;
  }
  /** Create an independent copy at the exact current state. */
  clone() {
    return new A(this.state);
  }
  /** Next unsigned 32-bit integer in `[0, 0xFFFFFFFF]`. */
  nextUint32() {
    this.state = this.state + 1831565813 >>> 0;
    let e = this.state;
    return e = Math.imul(e ^ e >>> 15, e | 1), e ^= e + Math.imul(e ^ e >>> 7, e | 61), (e ^ e >>> 14) >>> 0;
  }
  /** Next floating-point number uniformly distributed in `[0, 1)`. */
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }
  /** Next floating-point number uniformly distributed in `[min, max)`. */
  nextRange(e, m) {
    return e + (m - e) * this.nextFloat();
  }
  /** Next integer uniformly distributed in inclusive `[min, max]`. */
  nextInt(e, m) {
    const t = Math.ceil(e), i = Math.floor(m);
    return i <= t ? t : t + Math.floor(this.nextFloat() * (i - t + 1));
  }
  /** Next boolean with given `trueProbability` in `[0, 1]`. */
  nextBool(e = 0.5) {
    return this.nextFloat() < e;
  }
  /** Next sign: `-1` or `1`. */
  nextSign() {
    return this.nextFloat() < 0.5 ? -1 : 1;
  }
}
const H = (
  /* wgsl */
  `
struct Uniforms {
  resTime : vec4<f32>,   // xy = render resolution, z = time (s), w = shadow radius (viewport heights)
  bhPos   : vec4<f32>,   // xy = base center, zw = star drift
  pointer : vec4<f32>,   // xy = normalized pointer [-0.5, 0.5], z = disk roll, w = unused
};

@group(0) @binding(0) var<uniform> u : Uniforms;

struct VsOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx : u32) -> VsOut {
  let x = f32((idx & 1u) << 2u) - 1.0;
  let y = f32((idx & 2u) << 1u) - 1.0;
  var out : VsOut;
  out.pos = vec4<f32>(x, y, 0.0, 1.0);
  out.uv = vec2<f32>(x * 0.5 + 0.5, 0.5 - y * 0.5);
  return out;
}

fn hash21(p : vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(234.34, 435.345));
  q += dot(q, q + 34.23);
  return fract(q.x * q.y);
}

fn vnoise(p : vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}

fn starLayer(uv : vec2<f32>, scale : f32, time : f32, boost : f32) -> vec3<f32> {
  let sp = uv * scale;
  let cell = floor(sp);
  let seed = hash21(cell);
  let density = smoothstep(0.54, 1.0, seed);
  if (density <= 0.001) {
    return vec3<f32>(0.0);
  }
  let jitter = vec2<f32>(
    hash21(cell + vec2<f32>(3.1, 1.7)),
    hash21(cell + vec2<f32>(8.3, 4.9)),
  );
  let delta = fract(sp) - 0.2 - 0.6 * jitter;
  let d2 = dot(delta, delta);
  let core = exp(-d2 * 520.0);
  let halo = exp(-d2 * 46.0) * 0.14;
  let bright = smoothstep(0.82, 1.0, seed);
  let spike = (
    exp(-abs(delta.x) * 42.0) * exp(-abs(delta.y) * 6.0)
    + exp(-abs(delta.y) * 42.0) * exp(-abs(delta.x) * 6.0)
  ) * bright * 0.28;
  let twinkle = 0.82 + 0.18 * sin(time * (0.9 + 2.6 * seed) + seed * 61.0);
  let temp = hash21(cell + vec2<f32>(19.7, 5.3));
  let tint = mix(
    vec3<f32>(0.72, 0.84, 1.0),
    mix(
      vec3<f32>(1.0, 0.96, 0.9),
      vec3<f32>(1.0, 0.78, 0.55),
      smoothstep(0.55, 1.0, temp),
    ),
    smoothstep(0.0, 0.6, temp),
  );
  return tint * ((core * 1.35 + halo + spike) * density * boost * twinkle);
}

fn deepSpace(p : vec2<f32>, time : f32) -> vec3<f32> {
  let q = vec2<f32>(p.x, p.y - 0.32 * p.x);
  let drift = vec2<f32>(time * 0.0024, -time * 0.0016);
  let n1 = vnoise((q + drift) * 2.4);
  let n2 = vnoise((q - drift * 0.6) * 5.8 + vec2<f32>(4.1, 1.7));
  let n3 = vnoise(q * 13.0 + drift * 1.4 + vec2<f32>(9.2, 3.6));
  let n4 = vnoise(q * 34.0 - drift * 2.0 + vec2<f32>(1.3, 7.4));
  let fog = n1 + 0.5 * n2 + 0.22 * n3 + 0.10 * n4;
  let bandCenter = 0.10 + 0.22 * (n1 - 0.55) + 0.04 * sin(q.x * 1.6 + time * 0.025);
  let bandDist = abs(q.y - bandCenter);
  let coreBand = exp(-bandDist * bandDist * 72.0);
  let haloBand = exp(-bandDist * 6.5);
  let ridge = pow(clamp(1.0 - abs(2.0 * n2 - 1.0), 0.0, 1.0), 3.0);
  let cloud = haloBand * (0.32 + 0.68 * fog) * (0.62 + 0.38 * ridge);
  var nebula = mix(
    vec3<f32>(0.045, 0.13, 0.34),
    vec3<f32>(0.045, 0.27, 0.31),
    smoothstep(0.32, 0.78, n3) * 0.7,
  );
  nebula = mix(nebula, vec3<f32>(0.34, 0.11, 0.42), smoothstep(0.52, 0.92, n2) * 0.55);
  nebula += vec3<f32>(0.46, 0.24, 0.08)
    * coreBand
    * smoothstep(0.58, 0.9, n3 + n4 * 0.35)
    * 0.5;
  let dustLane = smoothstep(0.42, 0.78, n2 * 0.55 + n3 * 0.55);
  nebula *= 1.0 - 0.5 * dustLane * haloBand;
  let baseline = vec3<f32>(0.0065, 0.013, 0.032) * (0.7 + 0.7 * fog);
  let driftStars = u.bhPos.zw;
  let stars = starLayer(p + driftStars * 0.30, 11.5, time, 1.0)
    + starLayer(p * 1.06 + driftStars * 0.55 + vec2<f32>(7.3, 3.1), 23.0, time, 0.85) * 0.34
    + starLayer(p * 0.92 + driftStars * 0.16 + vec2<f32>(19.4, 11.8), 5.8, time, 1.25) * 0.55;
  return baseline + nebula * cloud * 1.35 + vec3<f32>(0.57, 0.8, 1.0) * stars;
}

fn blackbodyPlasmaColor(temp : f32) -> vec3<f32> {
  let cCool = vec3<f32>(0.62, 0.07, 0.012);
  let cMid = vec3<f32>(1.55, 0.45, 0.06);
  let cHot = vec3<f32>(2.6, 1.6, 0.72);
  let cPeak = vec3<f32>(3.45, 3.15, 2.85);
  var col = mix(cCool, cMid, smoothstep(0.12, 0.48, temp));
  col = mix(col, cHot, smoothstep(0.46, 0.96, temp));
  col = mix(col, cPeak, smoothstep(0.98, 1.55, temp));
  return col;
}

fn sampleDisk(
  hitP : vec3<f32>,
  rDisk : f32,
  rInner : f32,
  rOuter : f32,
  rayDir : vec3<f32>,
  diskUp : vec3<f32>,
  diskRight : vec3<f32>,
  diskFwd : vec3<f32>,
  phase : f32,
) -> vec4<f32> {
  let u = clamp((rDisk - rInner) / max(rOuter - rInner, 0.01), 0.0, 1.0);
  let innerEdge = smoothstep(0.0, 0.065, u);
  let outerEdge = pow(1.0 - smoothstep(0.12, 1.0, u), 2.15);
  let radialProfile = innerEdge * outerEdge;
  if (radialProfile <= 0.002) {
    return vec4<f32>(0.0);
  }

  let phi = atan2(dot(hitP, diskFwd), dot(hitP, diskRight));
  let omega = phase * (0.85 + 1.65 * pow(1.0 - u, 1.35));
  let shear = log(max(rDisk, 0.05)) * 5.2;
  let a1 = phi + shear - omega;
  let a2 = phi * 2.0 - shear * 0.7 - omega * 1.45;
  let n1 = vnoise(
    vec2<f32>(cos(a1), sin(a1)) * (2.6 + u * 3.8) + vec2<f32>(u * 9.5, phase * 0.35),
  );
  let n2 = vnoise(
    vec2<f32>(cos(a2), sin(a2)) * (3.2 + u * 5.0) - vec2<f32>(u * 15.0, phase * 0.55),
  );
  let bands = 0.58 + 0.42 * sin(u * 26.0 - phase * 2.4 + n1 * 3.2);
  let filament = clamp((0.36 + 0.64 * n1) * (0.48 + 0.52 * n2) * bands, 0.0, 1.0);
  let iscoBoost = exp(-u * 9.5) * 0.95;
  let hotspot = exp(-pow((u - 0.16) / 0.06, 2.0))
    * pow(max(0.0, sin(phi - phase * 2.1)), 10.0);

  let tangent = normalize(cross(diskUp, hitP));
  let cosTheta = clamp(dot(tangent, -rayDir), -1.0, 1.0);
  let beta = clamp(0.54 * sqrt(rInner / max(rDisk, rInner)), 0.16, 0.62);
  let gamma = inverseSqrt(max(1.0 - beta * beta, 0.14));
  let doppler = 1.0 / max(gamma * (1.0 - beta * cosTheta), 0.24);
  let beaming = clamp(pow(doppler, 3.15), 0.14, 3.85);

  let temp = clamp(
    (1.05 - u * 0.76 + iscoBoost * 0.38 + hotspot * 0.25) * pow(doppler, 0.85),
    0.1,
    1.65,
  );
  let plasmaRgb = blackbodyPlasmaColor(temp);
  let density = clamp(
    radialProfile * (0.42 + 0.88 * filament + iscoBoost * 0.55 + hotspot * 0.35),
    0.0,
    1.0,
  );
  let radiance = plasmaRgb * ((0.48 + 0.98 * filament + iscoBoost + hotspot * 1.4) * beaming);
  return vec4<f32>(radiance, density * 0.92);
}

@fragment
fn fs_main(input : VsOut) -> @location(0) vec4<f32> {
  let aspect = u.resTime.x / max(u.resTime.y, 1.0);
  let time = u.resTime.z;
  let shadowRadius = u.resTime.w;
  let gm = shadowRadius / 2.598076;

  let p = vec2<f32>((input.uv.x - 0.5) * aspect, input.uv.y - 0.5);
  let bhRaw = u.bhPos.xy + vec2<f32>(u.pointer.x * 0.40, u.pointer.y * 0.30);
  let marginX = min(shadowRadius * 2.45, aspect * 0.5 - 0.01);
  let marginY = min(shadowRadius * 2.45, 0.49);
  let bh = clamp(
    bhRaw,
    vec2<f32>(-aspect * 0.5 + marginX, -0.5 + marginY),
    vec2<f32>(aspect * 0.5 - marginX, 0.5 - marginY),
  );
  let rel = p - bh;
  let r = length(rel);
  let dir = rel / max(r, 1e-5);

  // Analytic wide-field lensing of the deep-space background.
  let safeR = max(r, shadowRadius * 0.68);
  let einsteinR = shadowRadius * 1.62;
  let deflect = (einsteinR * einsteinR) / (safeR * safeR + shadowRadius * shadowRadius * 0.20);
  let lensedRel = rel - dir * (deflect * shadowRadius * 0.92);
  let swirlAngle = exp(-max(r - shadowRadius, 0.0) / (shadowRadius * 0.95)) * 0.55;
  let cs = cos(swirlAngle);
  let sn = sin(swirlAngle);
  let finalRel = vec2<f32>(
    cs * lensedRel.x - sn * lensedRel.y,
    sn * lensedRel.x + cs * lensedRel.y,
  );
  var cosmos = deepSpace(bh + finalRel, time);
  let lensRingDist = abs(r - shadowRadius * 1.22);
  cosmos *= 1.0 + 1.05 * exp(-(lensRingDist * lensRingDist) / (shadowRadius * shadowRadius * 0.12));

  // Tilted disk basis; pointer horizontally rolls the disk slightly.
  let tilt = u.pointer.z;
  let ct = cos(tilt);
  let st = sin(tilt);
  let nX = 0.16 * ct - 0.955 * st;
  let nY = 0.16 * st + 0.955 * ct;
  let diskUp = normalize(vec3<f32>(nX, nY, 0.26));
  let diskRight = normalize(cross(diskUp, vec3<f32>(0.0, 0.0, 1.0)));
  let diskFwd = cross(diskRight, diskUp);

  let s = rel / gm;
  let b = length(s);
  let bCrit = 2.598076;
  let rInner = 2.35;
  let rOuter = 6.0;
  let lensLimit = 7.2;

  var diskAccum = vec3<f32>(0.0);
  var opticalDepth = 0.0;
  var captured = false;

  if (b < lensLimit) {
    var pPos = vec3<f32>(s.x, s.y, 5.1);
    var pDir = vec3<f32>(0.0, 0.0, -1.0);
    let h2 = dot(s, s);
    var prevY = dot(pPos, diskUp);
    let phase = time * 0.9;
    for (var i = 0; i < 48; i++) {
      let rr = length(pPos);
      if (rr <= 1.05) {
        captured = true;
        break;
      }
      if (rr > 9.0 && dot(pPos, pDir) > 0.0) {
        break;
      }
      let stepLen = clamp(0.22 + (rr - 1.0) * 0.115, 0.16, 0.95);
      let invR = 1.0 / max(rr, 0.05);
      let invR2 = invR * invR;
      let accel = -1.5 * h2 * (invR2 * invR2 * invR) * pPos;
      let nextD = normalize(pDir + accel * stepLen);
      let nextP = pPos + (pDir + nextD) * (0.5 * stepLen);
      let currY = dot(nextP, diskUp);
      if (prevY * currY <= 0.0) {
        let frac = abs(prevY) / max(abs(prevY - currY), 1e-5);
        let hitP = mix(pPos, nextP, frac);
        let rDisk = length(hitP);
        if (rDisk >= rInner * 0.9 && rDisk <= rOuter) {
          let ds = sampleDisk(
            hitP,
            rDisk,
            rInner,
            rOuter,
            pDir,
            diskUp,
            diskRight,
            diskFwd,
            phase,
          );
          let trans = exp(-opticalDepth);
          diskAccum += ds.rgb * (ds.a * trans);
          opticalDepth += ds.a * 1.05;
        }
      }
      pPos = nextP;
      pDir = nextD;
      prevY = currY;
    }
  }

  var shadowMask = 1.0 - smoothstep(bCrit - 0.03, bCrit + 0.09, b);
  if (captured) {
    shadowMask = 1.0;
  }

  let ringDelta = (b - (bCrit + 0.04)) / 0.095;
  let primaryRing = exp(-ringDelta * ringDelta);
  let subDelta = (b - (bCrit + 0.2)) / 0.14;
  let secondaryRing = exp(-subDelta * subDelta) * 0.32;
  let screenX = dot(s, diskRight.xy);
  let ringDoppler = clamp(1.0 - clamp(screenX / bCrit, -1.0, 1.0) * 0.52, 0.42, 1.65);
  let ringTemp = clamp(1.18 * ringDoppler, 0.45, 1.58);
  let ringColor = blackbodyPlasmaColor(ringTemp);
  let ringPulse = 1.0 + 0.06 * sin(time * 2.1);
  let photonEmission = ringColor * ((primaryRing * 2.4 + secondaryRing) * ringDoppler * ringPulse);
  let halo = vec3<f32>(0.55, 0.18, 0.06) * exp(-abs(b - bCrit) * 1.15) * 0.28;

  let col = cosmos * (1.0 - shadowMask)
    + halo * (1.0 - shadowMask)
    + diskAccum
    + photonEmission;

  // ACES filmic tone map + IEC sRGB output
  let v = min(max(col, vec3<f32>(0.0)), vec3<f32>(65504.0));
  let mapped = clamp(
    (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14),
    vec3<f32>(0.0),
    vec3<f32>(1.0),
  );
  let lo = mapped * 12.92;
  let hi = 1.055 * pow(max(mapped, vec3<f32>(0.0031308)), vec3<f32>(1.0 / 2.4)) - 0.055;
  let srgb = select(lo, hi, mapped > vec3<f32>(0.0031308));
  return vec4<f32>(srgb, 1.0);
}
`
), G = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  v_uv = vec2(x * 0.5 + 0.5, 0.5 - y * 0.5);
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`, V = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec4 u_resTime;
uniform vec4 u_bhPos;
uniform vec4 u_pointer;
out vec4 outColor;

float hash21(vec2 p) {
  vec2 q = fract(p * vec2(234.34, 435.345));
  q += dot(q, q + 34.23);
  return fract(q.x * q.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 s = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), s.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), s.x),
    s.y
  );
}

vec3 starLayer(vec2 uv, float scale, float time, float boost) {
  vec2 sp = uv * scale;
  vec2 cell = floor(sp);
  float seed = hash21(cell);
  float density = smoothstep(0.54, 1.0, seed);
  if (density <= 0.001) {
    return vec3(0.0);
  }
  vec2 jitter = vec2(hash21(cell + vec2(3.1, 1.7)), hash21(cell + vec2(8.3, 4.9)));
  vec2 delta = fract(sp) - 0.2 - 0.6 * jitter;
  float d2 = dot(delta, delta);
  float core = exp(-d2 * 520.0);
  float halo = exp(-d2 * 46.0) * 0.14;
  float bright = smoothstep(0.82, 1.0, seed);
  float spike = (
    exp(-abs(delta.x) * 42.0) * exp(-abs(delta.y) * 6.0)
    + exp(-abs(delta.y) * 42.0) * exp(-abs(delta.x) * 6.0)
  ) * bright * 0.28;
  float twinkle = 0.82 + 0.18 * sin(time * (0.9 + 2.6 * seed) + seed * 61.0);
  float temp = hash21(cell + vec2(19.7, 5.3));
  vec3 tint = mix(
    vec3(0.72, 0.84, 1.0),
    mix(vec3(1.0, 0.96, 0.9), vec3(1.0, 0.78, 0.55), smoothstep(0.55, 1.0, temp)),
    smoothstep(0.0, 0.6, temp)
  );
  return tint * ((core * 1.35 + halo + spike) * density * boost * twinkle);
}

vec3 deepSpace(vec2 p, float time) {
  vec2 q = vec2(p.x, p.y - 0.32 * p.x);
  vec2 drift = vec2(time * 0.0024, -time * 0.0016);
  float n1 = vnoise((q + drift) * 2.4);
  float n2 = vnoise((q - drift * 0.6) * 5.8 + vec2(4.1, 1.7));
  float n3 = vnoise(q * 13.0 + drift * 1.4 + vec2(9.2, 3.6));
  float n4 = vnoise(q * 34.0 - drift * 2.0 + vec2(1.3, 7.4));
  float fog = n1 + 0.5 * n2 + 0.22 * n3 + 0.10 * n4;
  float bandCenter = 0.10 + 0.22 * (n1 - 0.55) + 0.04 * sin(q.x * 1.6 + time * 0.025);
  float bandDist = abs(q.y - bandCenter);
  float coreBand = exp(-bandDist * bandDist * 72.0);
  float haloBand = exp(-bandDist * 6.5);
  float ridge = pow(clamp(1.0 - abs(2.0 * n2 - 1.0), 0.0, 1.0), 3.0);
  float cloud = haloBand * (0.32 + 0.68 * fog) * (0.62 + 0.38 * ridge);
  vec3 nebula = mix(
    vec3(0.045, 0.13, 0.34),
    vec3(0.045, 0.27, 0.31),
    smoothstep(0.32, 0.78, n3) * 0.7
  );
  nebula = mix(nebula, vec3(0.34, 0.11, 0.42), smoothstep(0.52, 0.92, n2) * 0.55);
  nebula += vec3(0.46, 0.24, 0.08)
    * coreBand
    * smoothstep(0.58, 0.9, n3 + n4 * 0.35)
    * 0.5;
  float dustLane = smoothstep(0.42, 0.78, n2 * 0.55 + n3 * 0.55);
  nebula *= 1.0 - 0.5 * dustLane * haloBand;
  vec3 baseline = vec3(0.0065, 0.013, 0.032) * (0.7 + 0.7 * fog);
  vec2 driftStars = u_bhPos.zw;
  vec3 stars = starLayer(p + driftStars * 0.30, 11.5, time, 1.0)
    + starLayer(p * 1.06 + driftStars * 0.55 + vec2(7.3, 3.1), 23.0, time, 0.85) * 0.34
    + starLayer(p * 0.92 + driftStars * 0.16 + vec2(19.4, 11.8), 5.8, time, 1.25) * 0.55;
  return baseline + nebula * cloud * 1.35 + vec3(0.57, 0.8, 1.0) * stars;
}

vec3 blackbodyPlasmaColor(float temp) {
  vec3 cCool = vec3(0.62, 0.07, 0.012);
  vec3 cMid = vec3(1.55, 0.45, 0.06);
  vec3 cHot = vec3(2.6, 1.6, 0.72);
  vec3 cPeak = vec3(3.45, 3.15, 2.85);
  vec3 col = mix(cCool, cMid, smoothstep(0.12, 0.48, temp));
  col = mix(col, cHot, smoothstep(0.46, 0.96, temp));
  col = mix(col, cPeak, smoothstep(0.98, 1.55, temp));
  return col;
}

vec4 sampleDisk(
  vec3 hitP,
  float rDisk,
  float rInner,
  float rOuter,
  vec3 rayDir,
  vec3 diskUp,
  vec3 diskRight,
  vec3 diskFwd,
  float phase
) {
  float u = clamp((rDisk - rInner) / max(rOuter - rInner, 0.01), 0.0, 1.0);
  float innerEdge = smoothstep(0.0, 0.065, u);
  float outerEdge = pow(1.0 - smoothstep(0.12, 1.0, u), 2.15);
  float radialProfile = innerEdge * outerEdge;
  if (radialProfile <= 0.002) {
    return vec4(0.0);
  }

  float phi = atan(dot(hitP, diskFwd), dot(hitP, diskRight));
  float omega = phase * (0.85 + 1.65 * pow(1.0 - u, 1.35));
  float shear = log(max(rDisk, 0.05)) * 5.2;
  float a1 = phi + shear - omega;
  float a2 = phi * 2.0 - shear * 0.7 - omega * 1.45;
  float n1 = vnoise(
    vec2(cos(a1), sin(a1)) * (2.6 + u * 3.8) + vec2(u * 9.5, phase * 0.35)
  );
  float n2 = vnoise(
    vec2(cos(a2), sin(a2)) * (3.2 + u * 5.0) - vec2(u * 15.0, phase * 0.55)
  );
  float bands = 0.58 + 0.42 * sin(u * 26.0 - phase * 2.4 + n1 * 3.2);
  float filament = clamp((0.36 + 0.64 * n1) * (0.48 + 0.52 * n2) * bands, 0.0, 1.0);
  float iscoBoost = exp(-u * 9.5) * 0.95;
  float hotspot = exp(-pow((u - 0.16) / 0.06, 2.0))
    * pow(max(0.0, sin(phi - phase * 2.1)), 10.0);

  vec3 tangent = normalize(cross(diskUp, hitP));
  float cosTheta = clamp(dot(tangent, -rayDir), -1.0, 1.0);
  float beta = clamp(0.54 * sqrt(rInner / max(rDisk, rInner)), 0.16, 0.62);
  float gamma = inversesqrt(max(1.0 - beta * beta, 0.14));
  float doppler = 1.0 / max(gamma * (1.0 - beta * cosTheta), 0.24);
  float beaming = clamp(pow(doppler, 3.15), 0.14, 3.85);

  float temp = clamp(
    (1.05 - u * 0.76 + iscoBoost * 0.38 + hotspot * 0.25) * pow(doppler, 0.85),
    0.1,
    1.65
  );
  vec3 plasmaRgb = blackbodyPlasmaColor(temp);
  float density = clamp(
    radialProfile * (0.42 + 0.88 * filament + iscoBoost * 0.55 + hotspot * 0.35),
    0.0,
    1.0
  );
  vec3 radiance = plasmaRgb * ((0.48 + 0.98 * filament + iscoBoost + hotspot * 1.4) * beaming);
  return vec4(radiance, density * 0.92);
}

void main() {
  float aspect = u_resTime.x / max(u_resTime.y, 1.0);
  float time = u_resTime.z;
  float shadowRadius = u_resTime.w;
  float gm = shadowRadius / 2.598076;

  vec2 p = vec2((v_uv.x - 0.5) * aspect, v_uv.y - 0.5);
  vec2 bhRaw = u_bhPos.xy + vec2(u_pointer.x * 0.40, u_pointer.y * 0.30);
  float marginX = min(shadowRadius * 2.45, aspect * 0.5 - 0.01);
  float marginY = min(shadowRadius * 2.45, 0.49);
  vec2 bh = clamp(
    bhRaw,
    vec2(-aspect * 0.5 + marginX, -0.5 + marginY),
    vec2(aspect * 0.5 - marginX, 0.5 - marginY)
  );
  vec2 rel = p - bh;
  float r = length(rel);
  vec2 dir = rel / max(r, 1e-5);

  float safeR = max(r, shadowRadius * 0.68);
  float einsteinR = shadowRadius * 1.62;
  float deflect = (einsteinR * einsteinR) / (safeR * safeR + shadowRadius * shadowRadius * 0.20);
  vec2 lensedRel = rel - dir * (deflect * shadowRadius * 0.92);
  float swirlAngle = exp(-max(r - shadowRadius, 0.0) / (shadowRadius * 0.95)) * 0.55;
  float cs = cos(swirlAngle);
  float sn = sin(swirlAngle);
  vec2 finalRel = vec2(
    cs * lensedRel.x - sn * lensedRel.y,
    sn * lensedRel.x + cs * lensedRel.y
  );
  vec3 cosmos = deepSpace(bh + finalRel, time);
  float lensRingDist = abs(r - shadowRadius * 1.22);
  cosmos *= 1.0 + 1.05 * exp(-(lensRingDist * lensRingDist) / (shadowRadius * shadowRadius * 0.12));

  float tilt = u_pointer.z;
  float ct = cos(tilt);
  float st = sin(tilt);
  float nX = 0.16 * ct - 0.955 * st;
  float nY = 0.16 * st + 0.955 * ct;
  vec3 diskUp = normalize(vec3(nX, nY, 0.26));
  vec3 diskRight = normalize(cross(diskUp, vec3(0.0, 0.0, 1.0)));
  vec3 diskFwd = cross(diskRight, diskUp);

  vec2 s = rel / gm;
  float b = length(s);
  float bCrit = 2.598076;
  float rInner = 2.35;
  float rOuter = 6.0;
  float lensLimit = 7.2;

  vec3 diskAccum = vec3(0.0);
  float opticalDepth = 0.0;
  bool captured = false;

  if (b < lensLimit) {
    vec3 pPos = vec3(s.x, s.y, 5.1);
    vec3 pDir = vec3(0.0, 0.0, -1.0);
    float h2 = dot(s, s);
    float prevY = dot(pPos, diskUp);
    float phase = time * 0.9;
    for (int i = 0; i < 48; i++) {
      float rr = length(pPos);
      if (rr <= 1.05) {
        captured = true;
        break;
      }
      if (rr > 9.0 && dot(pPos, pDir) > 0.0) {
        break;
      }
      float stepLen = clamp(0.22 + (rr - 1.0) * 0.115, 0.16, 0.95);
      float invR = 1.0 / max(rr, 0.05);
      float invR2 = invR * invR;
      vec3 accel = -1.5 * h2 * (invR2 * invR2 * invR) * pPos;
      vec3 nextD = normalize(pDir + accel * stepLen);
      vec3 nextP = pPos + (pDir + nextD) * (0.5 * stepLen);
      float currY = dot(nextP, diskUp);
      if (prevY * currY <= 0.0) {
        float frac = abs(prevY) / max(abs(prevY - currY), 1e-5);
        vec3 hitP = mix(pPos, nextP, frac);
        float rDisk = length(hitP);
        if (rDisk >= rInner * 0.9 && rDisk <= rOuter) {
          vec4 ds = sampleDisk(
            hitP,
            rDisk,
            rInner,
            rOuter,
            pDir,
            diskUp,
            diskRight,
            diskFwd,
            phase
          );
          float trans = exp(-opticalDepth);
          diskAccum += ds.rgb * (ds.a * trans);
          opticalDepth += ds.a * 1.05;
        }
      }
      pPos = nextP;
      pDir = nextD;
      prevY = currY;
    }
  }

  float shadowMask = 1.0 - smoothstep(bCrit - 0.03, bCrit + 0.09, b);
  if (captured) {
    shadowMask = 1.0;
  }

  float ringDelta = (b - (bCrit + 0.04)) / 0.095;
  float primaryRing = exp(-ringDelta * ringDelta);
  float subDelta = (b - (bCrit + 0.2)) / 0.14;
  float secondaryRing = exp(-subDelta * subDelta) * 0.32;
  float screenX = dot(s, diskRight.xy);
  float ringDoppler = clamp(1.0 - clamp(screenX / bCrit, -1.0, 1.0) * 0.52, 0.42, 1.65);
  float ringTemp = clamp(1.18 * ringDoppler, 0.45, 1.58);
  vec3 ringColor = blackbodyPlasmaColor(ringTemp);
  float ringPulse = 1.0 + 0.06 * sin(time * 2.1);
  vec3 photonEmission = ringColor * ((primaryRing * 2.4 + secondaryRing) * ringDoppler * ringPulse);
  vec3 halo = vec3(0.55, 0.18, 0.06) * exp(-abs(b - bCrit) * 1.15) * 0.28;

  vec3 col = cosmos * (1.0 - shadowMask)
    + halo * (1.0 - shadowMask)
    + diskAccum
    + photonEmission;

  vec3 v = min(max(col, vec3(0.0)), vec3(65504.0));
  vec3 mapped = clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
  vec3 lo = mapped * 12.92;
  vec3 hi = 1.055 * pow(max(mapped, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
  vec3 srgb = mix(lo, hi, greaterThan(mapped, vec3(0.0031308)));
  outColor = vec4(srgb, 1.0);
}
`;
async function W(a) {
  const e = navigator;
  if (!e.gpu) return null;
  try {
    const m = await e.gpu.requestAdapter();
    if (!m) return null;
    const t = await m.requestDevice(), i = a.getContext("webgpu");
    if (!i)
      return t.destroy(), null;
    const o = e.gpu.getPreferredCanvasFormat();
    i.configure({ device: t, format: o, alphaMode: "opaque" });
    const d = t.createShaderModule({ code: H }), c = t.createRenderPipeline({
      layout: "auto",
      vertex: { module: d, entryPoint: "vs_main" },
      fragment: { module: d, entryPoint: "fs_main", targets: [{ format: o }] },
      primitive: { topology: "triangle-list" }
    }), u = t.createBuffer({ size: 48, usage: 72 }), f = t.createBindGroup({
      layout: c.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: u } }]
    });
    return {
      backend: "WebGPU",
      render(n) {
        t.queue.writeBuffer(u, 0, n);
        const h = t.createCommandEncoder(), l = h.beginRenderPass({
          colorAttachments: [
            {
              view: i.getCurrentTexture().createView(),
              loadOp: "clear",
              storeOp: "store",
              clearValue: { r: 0.02, g: 0.025, b: 0.04, a: 1 }
            }
          ]
        });
        l.setPipeline(c), l.setBindGroup(0, f), l.draw(3), l.end(), t.queue.submit([h.finish()]);
      },
      dispose() {
        u.destroy(), t.destroy();
      }
    };
  } catch {
    return null;
  }
}
function j(a) {
  const e = a.getContext("webgl2", {
    alpha: !1,
    antialias: !1,
    depth: !1,
    stencil: !1,
    powerPreference: "high-performance"
  });
  if (!e) return null;
  const m = (n, h) => {
    const l = e.createShader(n);
    return l ? (e.shaderSource(l, h), e.compileShader(l), e.getShaderParameter(l, e.COMPILE_STATUS) ? l : (e.deleteShader(l), null)) : null;
  }, t = m(e.VERTEX_SHADER, G), i = m(e.FRAGMENT_SHADER, V);
  if (!t || !i) return null;
  const o = e.createProgram();
  if (!o) return null;
  if (e.attachShader(o, t), e.attachShader(o, i), e.linkProgram(o), e.deleteShader(t), e.deleteShader(i), !e.getProgramParameter(o, e.LINK_STATUS))
    return e.deleteProgram(o), null;
  const d = e.createVertexArray(), c = e.getUniformLocation(o, "u_resTime"), u = e.getUniformLocation(o, "u_bhPos"), f = e.getUniformLocation(o, "u_pointer");
  return {
    backend: "WebGL2",
    render(n) {
      e.viewport(0, 0, a.width, a.height), e.useProgram(o), e.uniform4f(c, n[0] ?? 1, n[1] ?? 1, n[2] ?? 0, n[3] ?? 0.14), e.uniform4f(u, n[4] ?? 0.2, n[5] ?? 0, n[6] ?? 0, n[7] ?? 0), e.uniform4f(f, n[8] ?? 0, n[9] ?? 0, n[10] ?? -0.24, n[11] ?? 0), e.bindVertexArray(d), e.drawArrays(e.TRIANGLES, 0, 3);
    },
    dispose() {
      d && e.deleteVertexArray(d), e.deleteProgram(o);
    }
  };
}
async function N() {
  const a = document.getElementById("hero-canvas"), e = document.querySelector(".hero");
  if (!a || !e) return;
  const t = (new URLSearchParams(window.location.search).get("hero") === "webgl2" ? null : await W(a)) ?? j(a);
  if (!t) {
    const s = e.querySelector(".stage");
    if (s) {
      const r = document.createElement("img");
      r.className = "plate plate-fallback", r.src = "img/scene-seven.webp", r.alt = "", r.decoding = "async", s.appendChild(r);
    }
    return;
  }
  a.classList.add("is-ready");
  const i = document.querySelector('.hero-cap [lang="en"]'), o = document.querySelector('.hero-cap [lang="zh-CN"]');
  i && (i.textContent = `${t.backend} · Seven Engine`), o && (o.textContent = `${t.backend} · 实时引力透镜`);
  const d = window.matchMedia("(prefers-reduced-motion: reduce)").matches, c = window.matchMedia("(max-width: 760px)").matches, u = {
    ...O.balanced,
    maxDpr: c ? 1.25 : 1.5
  }, f = new A(Date.now() & 2147483647 || 777), n = f.nextFloat() * Math.PI * 2, h = f.nextFloat() * Math.PI * 2, l = f.nextFloat() * Math.PI * 2, D = f.nextFloat() * Math.PI * 2, M = f.nextFloat() * Math.PI * 2, p = new Float32Array(12);
  let S = 0, C = 0, w = 0, E = 0, y = !0, v = 0, q = performance.now(), L = 0, I = 0;
  const Y = () => {
    const s = e.getBoundingClientRect(), r = X(
      {
        logicalWidth: Math.max(1, Math.round(s.width)),
        logicalHeight: Math.max(1, Math.round(s.height)),
        devicePixelRatio: window.devicePixelRatio || 1
      },
      u
    ), b = c ? 0.62 : 0.72, R = c ? 26e4 : 9e5;
    let g = Math.max(1, Math.round(r.physicalWidth * b)), x = Math.max(1, Math.round(r.physicalHeight * b));
    const P = g * x;
    if (P > R) {
      const k = Math.sqrt(R / P);
      g = Math.max(1, Math.round(g * k)), x = Math.max(1, Math.round(x * k));
    }
    (a.width !== g || a.height !== x) && (a.width = g, a.height = x);
  };
  Y(), window.addEventListener("resize", Y, { passive: !0 }), window.matchMedia("(hover: hover) and (pointer: fine)").matches && !d && (e.addEventListener("pointermove", (s) => {
    const r = e.getBoundingClientRect();
    S = (s.clientX - r.left) / Math.max(1, r.width) - 0.5, C = (s.clientY - r.top) / Math.max(1, r.height) - 0.5;
  }), e.addEventListener("pointerleave", () => {
    S = 0, C = 0;
  }));
  const _ = (s) => {
    const r = a.width, b = a.height, R = r / Math.max(b, 1), g = c ? 0 : Math.min(0.24 * R, 0.34), x = 0.12 * R, P = c ? 0.12 : 0.14, k = g + x * (0.62 * Math.sin(s * 0.13 + n) + 0.38 * Math.sin(s * 0.21 + h)), U = -0.02 + P * (0.65 * Math.cos(s * 0.11 + l) + 0.35 * Math.sin(s * 0.19 + D));
    p[0] = r, p[1] = b, p[2] = s, p[3] = c ? 0.105 : 0.128, p[4] = k, p[5] = U, p[6] = s * 85e-4, p[7] = s * 38e-4, p[8] = w, p[9] = E, p[10] = -0.24 + 0.08 * Math.sin(s * 0.09 + M) + w * 0.28, p[11] = 0, t.render(p);
  }, B = 1e3 / 30, z = (s) => {
    if (v = 0, !y || document.hidden || (v = window.requestAnimationFrame(z), s - L < B - 1)) return;
    const r = Math.min(0.05, Math.max(0, (s - q) * 1e-3));
    q = s, L = s, I += r, w += (S - w) * Math.min(1, r * 6.5), E += (C - E) * Math.min(1, r * 6.5), _(I);
  }, T = () => {
    if (d) {
      _(12.4);
      return;
    }
    !v && y && !document.hidden && (q = performance.now(), L = 0, v = window.requestAnimationFrame(z));
  }, F = () => {
    v && (window.cancelAnimationFrame(v), v = 0);
  };
  "IntersectionObserver" in window && new IntersectionObserver(
    (s) => {
      for (const r of s)
        y = r.isIntersecting, y ? T() : F();
    },
    { threshold: [0, 0.02] }
  ).observe(e), document.addEventListener("visibilitychange", () => {
    document.hidden ? F() : T();
  }), T();
}
N();
export {
  N as mountHeroBlackHole
};
