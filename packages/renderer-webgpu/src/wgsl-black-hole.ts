/** Match the WebGL2 bounded ray integration, disk emission and photon capture. */
export const WGSL_BLACK_HOLE = /* wgsl */ `
fn bhHash21(point:vec2f)->f32{
  var p = fract(point * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + 45.32));
  return fract(p.x * p.y);
}

fn bhNoise(p:vec2f)->f32{
  let i = floor(p);
  let f = fract(p);
  let radial = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(bhHash21(i), bhHash21(i + vec2f(1.0, 0.0)), radial.x),
    mix(bhHash21(i + vec2f(0.0, 1.0)), bhHash21(i + vec2f(1.0, 1.0)), radial.x),
    radial.y
  );
}

fn blackbodyPlasmaColor(temp:f32, tint:vec3f)->vec3f{

  let cCool = vec3f(0.58, 0.06, 0.01);
  let cMid = vec3f(1.5, 0.42, 0.05);
  let cHot = vec3f(2.45, 1.52, 0.65);
  let cPeak = vec3f(3.15, 2.95, 2.75);

  var col = mix(cCool, cMid, smoothstep(0.12, 0.48, temp));
  col = mix(col, cHot, smoothstep(0.46, 0.96, temp));
  col = mix(col, cPeak, smoothstep(0.98, 1.55, temp));

  let normTint = tint / max(max(tint.r, max(tint.g, tint.b)), 0.001);
  let coolMix = vec3f(col.b * 0.72 + col.g * 0.35, col.g * 0.92 + col.b * 0.22, col.r * 1.15);
  let coolFactor = clamp((normTint.b - normTint.r) * 0.85, 0.0, 0.85);
  return mix(col, coolMix, coolFactor);
}

fn sampleAccretionDisk(
  hitP:vec3f,
  rDisk:f32,
  rInner:f32,
  rOuter:f32,
  rayDir:vec3f,
  diskUp:vec3f,
  diskRight:vec3f,
  diskFwd:vec3f,
  phase:f32,
  swirl:f32,
  ringTint:vec3f
)->vec4f{
  let radial = clamp((rDisk - rInner) / max(rOuter - rInner, 0.01), 0.0, 1.0);
  let innerEdge = smoothstep(0.0, 0.065, radial);
  let outerEdge = pow(1.0 - smoothstep(0.12, 1.0, radial), 2.15);
  let radialProfile = innerEdge * outerEdge;
  if (radialProfile <= 0.002) { return vec4f(0.0); }

  let phi = atan2(dot(hitP, diskFwd), dot(hitP, diskRight));

  let spinSign = select(-1.0,1.0,swirl>=0.0);
  let omega = phase * (0.85 + 1.65 * pow(1.0 - radial, 1.35)) * spinSign;
  let shear = log(max(rDisk, 0.05)) * (5.2 * spinSign);

  let ringCoordA = vec2f(cos(phi + shear - omega), sin(phi + shear - omega)) * (2.6 + radial * 3.8);
  let ringCoordB = vec2f(cos(phi * 2.0 - shear * 0.7 - omega * 1.45), sin(phi * 2.0 - shear * 0.7 - omega * 1.45)) * (3.2 + radial * 5.0);
  let n1 = bhNoise(ringCoordA + vec2f(radial * 9.5, phase * 0.35));
  let n2 = bhNoise(ringCoordB - vec2f(radial * 15.0, phase * 0.55));
  let bands = 0.58 + 0.42 * sin(radial * 26.0 - phase * 2.4 + n1 * 3.2);
  let filament = clamp((0.36 + 0.64 * n1) * (0.48 + 0.52 * n2) * bands, 0.0, 1.0);

  let iscoBoost = exp(-radial * 9.5) * 0.95;

  let tangent = normalize(cross(diskUp, hitP)) * spinSign;
  let cosTheta = clamp(dot(tangent, -rayDir), -1.0, 1.0);
  let beta = clamp(0.54 * sqrt(rInner / max(rDisk, rInner)), 0.16, 0.62);
  let gamma = inverseSqrt(max(1.0 - beta * beta, 0.14));
  let doppler = 1.0 / max(gamma * (1.0 - beta * cosTheta), 0.24);
  let beaming = clamp(pow(doppler, 3.15), 0.14, 3.85);

  let temp = clamp((1.05 - radial * 0.76 + iscoBoost * 0.38) * pow(doppler, 0.85), 0.1, 1.65);
  let plasmaRgb = blackbodyPlasmaColor(temp, ringTint);

  let density = clamp(radialProfile * (0.42 + 0.88 * filament + iscoBoost * 0.55), 0.0, 1.0);
  let radiance = plasmaRgb * ((0.48 + 0.98 * filament + iscoBoost) * beaming);
  return vec4f(radiance, density * 0.92);
}

fn blackHole(worldPos:vec3f)->SurfaceOut{
  let cameraPos=u.camera.xyz;
  let modelMatrix=u.model;
  let viewMatrix=u.lightVP[0];
  let horizonParam=u.splits.z;
  let strength=u.shadow.y;
  let swirl=u.splits.y;
  let phase=u.shadow.z;
  let ringTint=u.viewRow.rgb;
  let ringIntensity=u.viewRow.w;
  let centerW = modelMatrix[3].xyz;

  let proxyRadius = max(length(worldPos - centerW), 0.001);
  let rayOrigin = (cameraPos - centerW) / proxyRadius;
  let rayDir = normalize(worldPos - cameraPos);

  let bDot = dot(rayOrigin, rayDir);
  let cTerm = dot(rayOrigin, rayOrigin) - 1.0;
  let disc = max(bDot * bDot - cTerm, 0.0);
  let tEnter = max(0.0, -bDot - sqrt(disc));

  let bImpact = length(cross(rayOrigin, rayDir));
  let outerFade = 1.0-smoothstep(0.16,1.0,bImpact);
  if (outerFade <= 0.001) {
    return SurfaceOut(vec4f(0),vec4f(0));
  }

  let toCam = normalize(cameraPos - centerW);
  let upRef = select(vec3f(0,1,0),vec3f(0,0,1),abs(toCam.y)>0.94);
  let camRight = normalize(cross(upRef, toCam));
  let camUp = cross(toCam, camRight);
  let diskUp = normalize(camUp * 0.965 + toCam * 0.205 + camRight * 0.165);
  let diskRight = normalize(cross(diskUp, toCam));
  let diskFwd = cross(diskRight, diskUp);

  let rS = clamp(horizonParam * 0.34, 0.032, 0.11);
  let rInner = rS * 2.5;
  let rOuter = 0.68;

  var p = rayOrigin + rayDir * tEnter;
  var d = rayDir;
  let h = length(cross(p, d));
  let h2 = h * h;

  var captured = false;

  var prevY = dot(p, diskUp);
  var accumEmission = vec3f(0.0);
  var opticalDepth = 0.0;

  // Shorten steps near the horizon and stop on capture or escape.
  for (var i = 0; i < 56; i++) {
    let r = length(p);

    if (r <= rS * 1.04) {
      captured = true;
      break;
    }
    if (r > 1.05 && dot(p, d) > 0.0) {
      break;
    }

    let stepLen = clamp(0.022 + (r - rS) * 0.082, 0.012, 0.075);
    let invR = 1.0 / max(r, 0.018);
    let invR2 = invR * invR;
    let accel = -1.5 * rS * h2 * (invR2 * invR2 * invR) * p;

    let nextD = normalize(d + accel * stepLen);
    let nextP = p + (d + nextD) * (0.5 * stepLen);

    // Interpolate each disk crossing and attenuate it by earlier crossings.
    let currY = dot(nextP, diskUp);
    if (prevY * currY <= 0.0) {
      let frac = abs(prevY) / max(abs(prevY - currY), 1e-5);
      let hitP = mix(p, nextP, frac);
      let rDisk = length(hitP);
      if (rDisk >= rInner * 0.9 && rDisk <= rOuter) {
        let ds = sampleAccretionDisk(
          hitP, rDisk, rInner, rOuter, d, diskUp, diskRight, diskFwd, phase, swirl, ringTint
        );
        let trans = exp(-opticalDepth);
        accumEmission += ds.rgb * (ds.a * trans);
        opticalDepth += ds.a * 1.05;
      }
    }

    p = nextP;
    d = nextD;
    prevY = currY;
  }

  // Critical impact parameter for the shadow edge and photon rings.
  let bCrit = 2.598076 * rS;
  let shadowMask = select(1.0-smoothstep(bCrit-rS*0.03,bCrit+rS*0.09,bImpact),1.0,captured);

  let ringDelta = (bImpact - (bCrit + rS * 0.04)) / max(rS * 0.095, 0.005);
  let primaryPhotonRing = exp(-ringDelta * ringDelta);
  let subRingDelta = (bImpact - (bCrit + rS * 0.18)) / max(rS * 0.14, 0.008);
  let secondaryLensedRing = exp(-subRingDelta * subRingDelta) * 0.32;
  let screenX = dot(rayOrigin + rayDir * max(-bDot, 0.0), diskRight);
  let ringDoppler = clamp(1.0 - sign(select(-1.0,1.0,swirl>=0.0)) * clamp(screenX / max(bCrit, 0.04), -1.0, 1.0) * 0.52, 0.42, 1.65);
  let ringTemp = clamp(1.18 * ringDoppler, 0.45, 1.58);
  let photonRingColor = blackbodyPlasmaColor(ringTemp, ringTint);
  let photonEmission = photonRingColor * ((primaryPhotonRing * 2.4 + secondaryLensedRing) * ringDoppler);

  let bendWorld = d - rayDir;
  let bendView = (viewMatrix * vec4f(bendWorld, 0.0)).xy;
  let closestPt = rayOrigin + rayDir * max(-bDot, 0.0);
  let radialScreen = (viewMatrix * vec4f(closestPt, 0.0)).xy;
  let radialLen = length(radialScreen);
  let radialDir = select(vec2f(0),radialScreen/max(radialLen,1e-4),radialLen>1e-4);
  let widePull = (rS * 1.95 / max(bImpact * bImpact + 0.055, 0.055)) * outerFade * outerFade;
  let rawOffset = (bendView * 0.115 - radialDir * (widePull * 0.125)) * strength * outerFade;

  let offLen = length(rawOffset);
  let smoothLen = 0.22 * (1.0 - exp(-offLen * 4.2));
  let offset = (1.0-shadowMask)*select(vec2f(0),rawOffset*(smoothLen/max(offLen,1e-5)),offLen>1e-5);

  let diskAlpha = 1.0 - exp(-opticalDepth);
  let radiance = (accumEmission + photonEmission * exp(-opticalDepth * 0.45)) * (ringIntensity * outerFade);
  let opacity = clamp(diskAlpha * 0.92 * outerFade, 0.0, 0.96);
  return SurfaceOut(vec4f(offset*vec2f(1,-1),shadowMask,0),vec4f(radiance,opacity));
}
`;
