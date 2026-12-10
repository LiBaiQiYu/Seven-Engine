/**
 * GLSL ES 3.00 General-Relativistic Black Hole Ray-Bending Chunk (Schwarzschild Geodesic):
 * 1. Black Hole Shadow: true photon-capture cross-section (b_crit ~ 2.6 * r_s), not a flat sphere
 * 2. Razor-Sharp Photon Ring: grazing light shell around r_ph = 1.5 * r_s
 * 3. Tilted Swirling Accretion Disk: Keplerian differential shear + incandescent orange/blue-white plasma
 * 4. Gravitational Lensing: far-side accretion disk bent over the top & under the bottom of the shadow,
 *    plus wide non-linear background Einstein-ring space distortion
 * 5. Relativistic Doppler Beaming: approaching side strongly brightened & blue-white shifted,
 *    receding side dimmed & redshifted into deep orange-crimson
 */
export const BLACKHOLE_GEODESIC_CHUNK = `
float bhHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float bhNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(bhHash21(i), bhHash21(i + vec2(1.0, 0.0)), u.x),
    mix(bhHash21(i + vec2(0.0, 1.0)), bhHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 blackbodyPlasmaColor(float temp, vec3 tint) {
  // High-contrast astrophysics blackbody ramp: deep ember crimson -> rich fiery orange -> blazing warm white -> blue-white core
  vec3 cCool = vec3(0.58, 0.06, 0.01);
  vec3 cMid = vec3(1.5, 0.42, 0.05);
  vec3 cHot = vec3(2.45, 1.52, 0.65);
  vec3 cPeak = vec3(3.15, 2.95, 2.75);

  vec3 col = mix(cCool, cMid, smoothstep(0.12, 0.48, temp));
  col = mix(col, cHot, smoothstep(0.46, 0.96, temp));
  col = mix(col, cPeak, smoothstep(0.98, 1.55, temp));

  vec3 normTint = tint / max(max(tint.r, max(tint.g, tint.b)), 0.001);
  vec3 coolMix = vec3(col.b * 0.72 + col.g * 0.35, col.g * 0.92 + col.b * 0.22, col.r * 1.15);
  float coolFactor = clamp((normTint.b - normTint.r) * 0.85, 0.0, 0.85);
  return mix(col, coolMix, coolFactor);
}

vec4 sampleAccretionDisk(
  vec3 hitP,
  float rDisk,
  float rInner,
  float rOuter,
  vec3 rayDir,
  vec3 diskUp,
  vec3 diskRight,
  vec3 diskFwd,
  float phase,
  float swirl,
  vec3 ringTint
) {
  float u = clamp((rDisk - rInner) / max(rOuter - rInner, 0.01), 0.0, 1.0);
  float innerEdge = smoothstep(0.0, 0.065, u);
  float outerEdge = pow(1.0 - smoothstep(0.12, 1.0, u), 2.15);
  float radialProfile = innerEdge * outerEdge;
  if (radialProfile <= 0.002) return vec4(0.0);

  float phi = atan(dot(hitP, diskFwd), dot(hitP, diskRight));
  // Differential Keplerian rotation: inner plasma orbits noticeably faster than outer rim
  float spinSign = swirl >= 0.0 ? 1.0 : -1.0;
  float omega = phase * (0.85 + 1.65 * pow(1.0 - u, 1.35)) * spinSign;
  float shear = log(max(rDisk, 0.05)) * (5.2 * spinSign);

  // Seamless periodic multi-ring turbulent filaments (zero atan seam!)
  vec2 ringCoordA = vec2(cos(phi + shear - omega), sin(phi + shear - omega)) * (2.6 + u * 3.8);
  vec2 ringCoordB = vec2(cos(phi * 2.0 - shear * 0.7 - omega * 1.45), sin(phi * 2.0 - shear * 0.7 - omega * 1.45)) * (3.2 + u * 5.0);
  float n1 = bhNoise(ringCoordA + vec2(u * 9.5, phase * 0.35));
  float n2 = bhNoise(ringCoordB - vec2(u * 15.0, phase * 0.55));
  float bands = 0.58 + 0.42 * sin(u * 26.0 - phase * 2.4 + n1 * 3.2);
  float filament = clamp((0.36 + 0.64 * n1) * (0.48 + 0.52 * n2) * bands, 0.0, 1.0);

  // Bright inner ISCO glowing lip
  float iscoBoost = exp(-u * 9.5) * 0.95;

  // Strong Relativistic Doppler Beaming: approaching left side blazes white-hot, receding right side dims & reddens!
  vec3 tangent = normalize(cross(diskUp, hitP)) * spinSign;
  float cosTheta = clamp(dot(tangent, -rayDir), -1.0, 1.0);
  float beta = clamp(0.54 * sqrt(rInner / max(rDisk, rInner)), 0.16, 0.62);
  float gamma = inversesqrt(max(1.0 - beta * beta, 0.14));
  float doppler = 1.0 / max(gamma * (1.0 - beta * cosTheta), 0.24);
  float beaming = clamp(pow(doppler, 3.15), 0.14, 3.85);

  float temp = clamp((1.05 - u * 0.76 + iscoBoost * 0.38) * pow(doppler, 0.85), 0.1, 1.65);
  vec3 plasmaRgb = blackbodyPlasmaColor(temp, ringTint);

  float density = clamp(radialProfile * (0.42 + 0.88 * filament + iscoBoost * 0.55), 0.0, 1.0);
  vec3 radiance = plasmaRgb * ((0.48 + 0.98 * filament + iscoBoost) * beaming);
  return vec4(radiance, density * 0.92);
}

void evaluateRelativisticBlackHole(
  vec3 worldPos,
  vec3 cameraPos,
  mat4 modelMatrix,
  mat4 viewMatrix,
  float horizonParam,
  float strength,
  float swirl,
  float phase,
  vec3 ringTint,
  float ringIntensity,
  out vec2 outUvOffset,
  out float outCoreMask,
  out vec3 outEmission,
  out float outOpacity
) {
  vec3 centerW = modelMatrix[3].xyz;
  // Exact world radius of proxy sphere (handles both mesh-baked radius & transform scale!)
  float proxyRadius = max(length(worldPos - centerW), 0.001);
  vec3 rayOrigin = (cameraPos - centerW) / proxyRadius;
  vec3 rayDir = normalize(worldPos - cameraPos);

  float bDot = dot(rayOrigin, rayDir);
  float cTerm = dot(rayOrigin, rayOrigin) - 1.0;
  float disc = max(bDot * bDot - cTerm, 0.0);
  float tEnter = max(0.0, -bDot - sqrt(disc));

  // Impact parameter & smooth outer sphere feathering across the ENTIRE enlarged distortion sphere!
  float bImpact = length(cross(rayOrigin, rayDir));
  float outerFade = smoothstep(1.0, 0.16, bImpact);
  if (outerFade <= 0.001) {
    outUvOffset = vec2(0.0);
    outCoreMask = 0.0;
    outEmission = vec3(0.0);
    outOpacity = 0.0;
    return;
  }

  // View-relative shallow inclined disk (~11.5 deg off edge-on + cinematic roll) so the near disk
  // cuts cleanly across the black shadow while the far disk arches dramatically ABOVE & BELOW!
  vec3 toCam = normalize(cameraPos - centerW);
  vec3 upRef = abs(toCam.y) > 0.94 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 camRight = normalize(cross(upRef, toCam));
  vec3 camUp = cross(toCam, camRight);
  vec3 diskUp = normalize(camUp * 0.965 + toCam * 0.205 + camRight * 0.165);
  vec3 diskRight = normalize(cross(diskUp, toCam));
  vec3 diskFwd = cross(diskRight, diskUp);

  float rS = clamp(horizonParam * 0.34, 0.032, 0.11);
  float rInner = rS * 2.5;
  float rOuter = 0.68;

  vec3 p = rayOrigin + rayDir * tEnter;
  vec3 d = rayDir;
  float h = length(cross(p, d));
  float h2 = h * h;

  bool captured = false;
  float minR = length(p);
  float prevY = dot(p, diskUp);
  vec3 accumEmission = vec3(0.0);
  float opticalDepth = 0.0;

  for (int i = 0; i < 56; i++) {
    float r = length(p);
    minR = min(minR, r);
    if (r <= rS * 1.04) {
      captured = true;
      break;
    }
    if (r > 1.05 && dot(p, d) > 0.0) {
      break;
    }

    float stepLen = clamp(0.022 + (r - rS) * 0.082, 0.012, 0.075);
    float invR = 1.0 / max(r, 0.018);
    float invR2 = invR * invR;
    vec3 accel = -1.5 * rS * h2 * (invR2 * invR2 * invR) * p;

    vec3 nextD = normalize(d + accel * stepLen);
    vec3 nextP = p + (d + nextD) * (0.5 * stepLen);

    float currY = dot(nextP, diskUp);
    if (prevY * currY <= 0.0) {
      float frac = abs(prevY) / max(abs(prevY - currY), 1e-5);
      vec3 hitP = mix(p, nextP, frac);
      float rDisk = length(hitP);
      if (rDisk >= rInner * 0.9 && rDisk <= rOuter) {
        vec4 ds = sampleAccretionDisk(
          hitP, rDisk, rInner, rOuter, d, diskUp, diskRight, diskFwd, phase, swirl, ringTint
        );
        float trans = exp(-opticalDepth);
        accumEmission += ds.rgb * (ds.a * trans);
        opticalDepth += ds.a * 1.05;
      }
    }

    p = nextP;
    d = nextD;
    prevY = currY;
  }

  // 1. True Pitch-Black Black Hole Shadow (photon-capture cross-section b_crit = 2.598 * rS)
  float bCrit = 2.598076 * rS;
  float shadowMask = captured ? 1.0 : smoothstep(bCrit + rS * 0.09, bCrit - rS * 0.03, bImpact);

  // 2. Ultra-Thin Razor-Sharp Photon Ring right along b_crit with Relativistic Doppler asymmetry
  float ringDelta = (bImpact - (bCrit + rS * 0.04)) / max(rS * 0.095, 0.005);
  float primaryPhotonRing = exp(-ringDelta * ringDelta);
  float subRingDelta = (bImpact - (bCrit + rS * 0.18)) / max(rS * 0.14, 0.008);
  float secondaryLensedRing = exp(-subRingDelta * subRingDelta) * 0.32;
  float screenX = dot(rayOrigin + rayDir * max(-bDot, 0.0), diskRight);
  float ringDoppler = clamp(1.0 - sign(swirl >= 0.0 ? 1.0 : -1.0) * clamp(screenX / max(bCrit, 0.04), -1.0, 1.0) * 0.52, 0.42, 1.65);
  float ringTemp = clamp(1.18 * ringDoppler, 0.45, 1.58);
  vec3 photonRingColor = blackbodyPlasmaColor(ringTemp, ringTint);
  vec3 photonEmission = photonRingColor * ((primaryPhotonRing * 2.4 + secondaryLensedRing) * ringDoppler);

  // 3. Smooth Achromatic Wide-Field General-Relativistic Background Lensing (curves river, trees & cliffs!)
  vec3 bendWorld = d - rayDir;
  vec2 bendView = (viewMatrix * vec4(bendWorld, 0.0)).xy;
  vec3 closestPt = rayOrigin + rayDir * max(-bDot, 0.0);
  vec2 radialScreen = (viewMatrix * vec4(closestPt, 0.0)).xy;
  float radialLen = length(radialScreen);
  vec2 radialDir = radialLen > 1e-4 ? (radialScreen / radialLen) : vec2(0.0);
  float widePull = (rS * 1.95 / max(bImpact * bImpact + 0.055, 0.055)) * outerFade * outerFade;
  vec2 rawOffset = (bendView * 0.115 - radialDir * (widePull * 0.125)) * strength * outerFade;
  // Smooth asymptotic saturation prevents harsh circular UV fold rings while keeping huge spatial warp
  float offLen = length(rawOffset);
  float smoothLen = 0.22 * (1.0 - exp(-offLen * 4.2));
  outUvOffset = (1.0 - shadowMask) * (offLen > 1e-5 ? rawOffset * (smoothLen / offLen) : vec2(0.0));

  outCoreMask = shadowMask;
  float diskAlpha = 1.0 - exp(-opticalDepth);
  outEmission = (accumEmission + photonEmission * exp(-opticalDepth * 0.45)) * (ringIntensity * outerFade);
  outOpacity = clamp(diskAlpha * 0.92 * outerFade, 0.0, 0.96);
}
`;
