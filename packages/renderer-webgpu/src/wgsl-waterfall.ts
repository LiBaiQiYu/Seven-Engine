export const WGSL_WATERFALL = /* wgsl */ `
fn waterfallVertex(pos:vec3f,normal:vec3f,uv:vec2f)->Out{
    let wNorm=normalize((u.model*vec4f(normal,0)).xyz);
    let vClamped = clamp(uv.y, 0.0, 1.0);
    let fallEnv = smoothstep(0.0, 0.14, vClamped) * (0.35 + 0.65 * vClamped);
    let tFlow = u.eye.w * max(u.viewport.z, 0.15);
    let accelV = vClamped + vClamped * vClamped * 0.5;
    let p1 = uv.x * 22.0 + sin(accelV * 6.0 - tFlow * 2.2) * 0.8;
    let p2 = accelV * 13.5 - tFlow * 4.8;
    let p3 = uv.x * 38.0 - accelV * 19.0 + tFlow * 6.2;
    let wave = (sin(p1) * cos(p2) * 0.19 + sin(p3) * 0.085) * fallEnv;
    let world=pos+ wNorm * wave;

    // Analytical normal perturbation matching the traveling 3D waterfall swells
    let dWaveU = (cos(p1) * cos(p2) * 0.16 + cos(p3) * 0.12) * fallEnv;
    let dWaveV = (-sin(p1) * sin(p2) * 0.24 - cos(p3) * 0.14) * fallEnv;
    let perturbedN = normalize(wNorm + vec3f(-dWaveU * 0.65, dWaveV * 0.55, 0.0));

    return Out(u.vp*vec4f(world,1),world,perturbedN,saturate(wave*3.8+0.5),1,uv);
}

fn waterfall(i:Out,V:vec3f,L:vec3f)->SurfaceOut{
  let uv=i.uv;
  let baseNormal=normalize(i.normal);
  let waterIor=max(u.shallow.w,1.001);
  let vertexSwell=i.crest;
  let t = u.eye.w * max(u.viewport.z, 0.15);
  let accelV = uv.y + uv.y * uv.y * 0.62;

  let warpX = sin(accelV * 5.2 - t * 2.1 + uv.x * 9.0) * 0.16;
  let pMacro = vec2f(uv.x * 6.5 + warpX * 0.5, accelV * 2.6 - t * 0.92);
  let pMid = vec2f(uv.x * 14.5 - warpX, accelV * 5.4 - t * 1.65);
  let pFine = vec2f(uv.x * 29.0 + warpX * 1.2, accelV * 10.5 - t * 2.48);
  let pMist = vec2f(uv.x * 46.0, accelV * 16.0 - t * 3.15);

  let nMacro = latticeNoise(pMacro);
  let nMid = latticeNoise(pMid);
  let nFine = latticeNoise(pFine);
  let nMist = latticeNoise(pMist);

  let dnU =
    (latticeNoise(pMacro + vec2f(0.16, 0.0)) - nMacro) * 1.45 +
    (latticeNoise(pMid + vec2f(0.18, 0.0)) - nMid) * 1.85 +
    (latticeNoise(pFine + vec2f(0.22, 0.0)) - nFine) * 0.95;
  let dnV =
    (latticeNoise(pMid + vec2f(0.0, 0.18)) - nMid) * 1.65 +
    (latticeNoise(pFine + vec2f(0.0, 0.22)) - nFine) * 1.15;

  let upRef=select(vec3f(0,1,0),vec3f(0,0,1),abs(baseNormal.y)>0.96);
  let tRight = normalize(cross(upRef, baseNormal));
  let tDown = normalize(cross(baseNormal, tRight));
  let N = normalize(baseNormal + tRight * (dnU * 0.58) + tDown * (dnV * 0.42));

  let NdotV = clamp(dot(N, V), 0.0, 1.0);
  let wrapNdotL = clamp((dot(N, L) + 0.32) / 1.32, 0.0, 1.0);
  let valleyAO = clamp(0.42 + 0.58 * vertexSwell * (0.65 + 0.35 * nMacro), 0.32, 1.0);

  let iorF0 = pow((waterIor - 1.0) / (waterIor + 1.0), 2.0);
  let fresnel = clamp(iorF0 + (1.0 - iorF0) * pow(1.0 - NdotV, 4.2), 0.0, 1.0);

  let reflectCol = sampleSkyReflection(reflect(-V, N), L, 1.0);
  let ggxTight = evaluateWaterSpecularGGX(N, V, L, 0.055) * 0.95;
  let ggxBroad = evaluateWaterSpecularGGX(N, V, L, 0.18) * 0.26;
  let sunGlint = u.light.rgb * ((ggxTight + ggxBroad) * u.sun.w * (0.28 + 0.72 * fresnel));

  let waterIrradiance =
    u.ambient.rgb * (u.ambient.w * 0.78) +
    u.light.rgb * (wrapNdotL * u.sun.w * 0.58);
  let backScatter = pow(clamp(dot(V, normalize(-L + N * 0.42)), 0.0, 1.0), 2.8);
  let lipCurve = exp(-pow(abs(uv.y - 0.14) * 5.2, 2.0));
  let sssGlow = u.shallow.rgb * u.light.rgb * ((backScatter * 0.24 + lipCurve * 0.16) * u.sun.w * valleyAO);

  let bodyCol = mix(u.deep.rgb, u.shallow.rgb, clamp(vertexSwell * 0.58 + nMacro * 0.32, 0.0, 1.0))
    * waterIrradiance * (0.72 + 0.28 * valleyAO) + sssGlow;

  var depthFoam = 0.0;
  var transmitted = bodyCol;
  if (u.flags.x == 1) {
    let screenUV = i.clip.xy / max(u.viewport.xy, vec2f(1.0));
    let snellRay = refract(-V, N, 1.0 / waterIor);
    let deltaView = (u.view * vec4f(snellRay + V, 0.0)).xyz;
    let refrUv = clamp(screenUV + deltaView.xy * vec2f(1,-1) * (0.095 * u.absorption.w), vec2f(0.002), vec2f(0.998));
    let lod = min(u.camera.w,1.35);
    let bgCol = background(refrUv,lod);

    if (u.flags.y == 1) {
      let bgDepth = depthAt(screenUV);
      let bgLin = linearDepth(bgDepth, u.camera.xyz);
      let fragLin = linearDepth(i.clip.z, u.camera.xyz);
      let thickness = max(bgLin - fragLin, 0.0);
      depthFoam = (1.0 - smoothstep(0.08, 1.15, thickness)) * 0.46;
    }
    let riverAbsorb = exp(-u.absorption.rgb * 1.15);
    transmitted = bgCol * riverAbsorb + bodyCol * (1.0 - riverAbsorb);
  }

  let streamMask = nMacro * 0.42 + nMid * 0.38 + nFine * 0.20;
  let pores = smoothstep(0.26, 0.78, nMist);
  let jetStreaks = smoothstep(0.56, 0.84, streamMask + (vertexSwell - 0.5) * 0.24) * (0.55 + 0.45 * pores);
  let lipChurn = smoothstep(0.02, 0.11, uv.y) * (1.0 - smoothstep(0.13, 0.29, uv.y)) * smoothstep(0.32, 0.74, nMid * 0.6 + nFine * 0.4);
  let plungeBoil = smoothstep(0.68, 0.96, uv.y) * smoothstep(0.22, 0.72, streamMask * 0.7 + nMist * 0.3);
  let foamMask = clamp(
    (max(max(lipChurn * 0.82, plungeBoil * 0.98), jetStreaks * (0.58 + 0.42 * smoothstep(0.08, 0.75, uv.y))) + depthFoam * 0.38)
      * u.viewport.w,
    0.0,
    0.94
  );

  let foamShadowTint = mix(u.ambient.rgb * 0.38, u.shallow.rgb * 1.25, 0.35);
  let foamSunTint = u.foam.rgb * (u.light.rgb * (0.48 + 0.52 * wrapNdotL) * u.sun.w * 0.44);
  let foamLit = (foamShadowTint * u.ambient.w + foamSunTint) * (0.64 + 0.36 * valleyAO);

  let waterRgb = mix(transmitted, reflectCol, fresnel * 0.58) + sunGlint;
  let finalRgb = mix(waterRgb, foamLit, foamMask);

  let edgeNoise = (nMid * 0.6 + nFine * 0.4) * 0.065;
  let sideFeather =
    smoothstep(0.015 + edgeNoise, 0.085 + edgeNoise, uv.x) *
    (1.0-smoothstep(0.915 - edgeNoise, 0.985 - edgeNoise, uv.x));
  let topFeather = smoothstep(0.0, 0.075, uv.y);
  let alpha = clamp((0.66 + foamMask * 0.32) * sideFeather * topFeather, 0.0, 0.96);
  return SurfaceOut(vec4f(encode(applyWorldOverlay(finalRgb,i.world)),alpha),packSurface(baseNormal,0.14,0.35));
}
`;
