/**
 * GLSL ES 3.00 Volumetric 3D Fluid Waterfall Cascade Shading Chunk (ADR-0017 extension).
 * Sculptural 3D fluted-column lighting, traveling normal-mapped liquid ridges, backlit jade SSS,
 * Snell screen-space cliff refraction, cellular broken white-water jets, crest lip churn,
 * and thick turbulent plunge-pool boil with organic edge breakup.
 */

export const WATERFALL_SHADING_CHUNK = `
vec4 evaluateWaterfallShading(
  vec3 worldPos,
  vec3 baseNormal,
  vec2 uv,
  vec3 V,
  vec3 L,
  float waterIor,
  float vertexSwell
) {
  float t = u_waterTime * max(u_waterfallFlowSpeed, 0.15);
  // Gravity-accelerated fall coordinate (water stretches vertically as velocity grows downward)
  float accelV = uv.y + uv.y * uv.y * 0.62;

  // 4-octave stretched vertical liquid streams & cellular droplets
  float warpX = sin(accelV * 5.2 - t * 2.1 + uv.x * 9.0) * 0.16;
  vec2 pMacro = vec2(uv.x * 6.5 + warpX * 0.5, accelV * 2.6 - t * 0.92);
  vec2 pMid   = vec2(uv.x * 14.5 - warpX, accelV * 5.4 - t * 1.65);
  vec2 pFine  = vec2(uv.x * 29.0 + warpX * 1.2, accelV * 10.5 - t * 2.48);
  vec2 pMist  = vec2(uv.x * 46.0, accelV * 16.0 - t * 3.15);

  float nMacro = valueNoiseWater(pMacro);
  float nMid   = valueNoiseWater(pMid);
  float nFine  = valueNoiseWater(pFine);
  float nMist  = valueNoiseWater(pMist);

  // Sculpted 3D liquid surface normal combining fluted mesh curvature + rushing stream derivatives
  float dnU =
    (valueNoiseWater(pMacro + vec2(0.16, 0.0)) - nMacro) * 1.45 +
    (valueNoiseWater(pMid + vec2(0.18, 0.0)) - nMid) * 1.85 +
    (valueNoiseWater(pFine + vec2(0.22, 0.0)) - nFine) * 0.95;
  float dnV =
    (valueNoiseWater(pMid + vec2(0.0, 0.18)) - nMid) * 1.65 +
    (valueNoiseWater(pFine + vec2(0.0, 0.22)) - nFine) * 1.15;

  vec3 upRef = abs(baseNormal.y) > 0.96 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 tRight = normalize(cross(upRef, baseNormal));
  vec3 tDown = normalize(cross(baseNormal, tRight));
  vec3 N = normalize(baseNormal + tRight * (dnU * 0.58) + tDown * (dnV * 0.42));

  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float NdotL = max(dot(N, L), 0.0);
  float wrapNdotL = clamp((dot(N, L) + 0.32) / 1.32, 0.0, 1.0);
  // Column-valley depth shading (gives strong 3D cylindrical form to each fluted water jet!)
  float valleyAO = clamp(0.42 + 0.58 * vertexSwell * (0.65 + 0.35 * nMacro), 0.32, 1.0);

  float iorF0 = pow((waterIor - 1.0) / (waterIor + 1.0), 2.0);
  float fresnel = clamp(iorF0 + (1.0 - iorF0) * pow(1.0 - NdotV, 4.2), 0.0, 1.0);

  vec3 reflectCol = sampleSkyReflection(reflect(-V, N), L);
  float ggxTight = evaluateWaterSpecularGGX(N, V, L, 0.055) * 0.95;
  float ggxBroad = evaluateWaterSpecularGGX(N, V, L, 0.18) * 0.26;
  vec3 sunGlint = u_sunColor * ((ggxTight + ggxBroad) * u_sunIntensity * (0.28 + 0.72 * fresnel));

  // Physically lit deep-jade volumetric water body + backlit emerald subsurface glow on curved lip & crests
  vec3 waterIrradiance =
    u_ambientSky * (u_ambientIntensity * 0.78) +
    u_sunColor * (wrapNdotL * u_sunIntensity * 0.58);
  float backScatter = pow(clamp(dot(V, normalize(-L + N * 0.42)), 0.0, 1.0), 2.8);
  float lipCurve = exp(-pow((uv.y - 0.14) * 5.2, 2.0));
  vec3 sssGlow = u_shallowColor * u_sunColor * ((backScatter * 0.24 + lipCurve * 0.16) * u_sunIntensity * valleyAO);

  vec3 bodyCol = mix(u_deepColor, u_shallowColor, clamp(vertexSwell * 0.58 + nMacro * 0.32, 0.0, 1.0))
    * waterIrradiance * (0.72 + 0.28 * valleyAO) + sssGlow;

  // Screen-space Snell refraction through the thick falling water curtain (matches river absorption!)
  float depthFoam = 0.0;
  vec3 transmitted = bodyCol;
  if (u_hasSceneColorCopy == 1) {
    vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
    vec3 snellRay = refract(-V, N, 1.0 / waterIor);
    vec3 deltaView = (u_viewMatrix * vec4(snellRay + V, 0.0)).xyz;
    vec2 refrUv = clamp(screenUV + deltaView.xy * (0.095 * u_refractionStrength), vec2(0.002), vec2(0.998));
    float lod = u_sceneColorPyramidMaxMip > 0.01 ? min(u_sceneColorPyramidMaxMip, 1.35) : 0.0;
    vec3 bgCol = textureLod(u_sceneColorCopy, refrUv, lod).rgb;

    if (u_hasSceneDepthCopy == 1) {
      float bgDepth = texture(u_sceneDepthCopy, screenUV).r;
      float bgLin = linearizeSceneDepth(bgDepth, u_cameraNearFar, u_isOrtho);
      float fragLin = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
      float thickness = max(bgLin - fragLin, 0.0);
      depthFoam = (1.0 - smoothstep(0.08, 1.15, thickness)) * 0.46;
    }
    vec3 riverAbsorb = exp(-u_absorptionRgb * 1.15);
    transmitted = bgCol * riverAbsorb + bodyCol * (1.0 - riverAbsorb);
  }

  // High-contrast lacy aerated white-water jets (distinct streams over dark jade water, zero flat white sheet!)
  float streamMask = nMacro * 0.42 + nMid * 0.38 + nFine * 0.20;
  float pores = smoothstep(0.26, 0.78, nMist);
  float jetStreaks = smoothstep(0.56, 0.84, streamMask + (vertexSwell - 0.5) * 0.24) * (0.55 + 0.45 * pores);
  // Crest tumble foam concentrated strictly around the curved brink lip (v ~ 0.06..0.24)
  float lipChurn = smoothstep(0.02, 0.11, uv.y) * (1.0 - smoothstep(0.13, 0.29, uv.y)) * smoothstep(0.32, 0.74, nMid * 0.6 + nFine * 0.4);
  // Turbulent boiling plunge apron at base (v ~ 0.72..1.0)
  float plungeBoil = smoothstep(0.68, 0.96, uv.y) * smoothstep(0.22, 0.72, streamMask * 0.7 + nMist * 0.3);
  float foamMask = clamp(
    (max(max(lipChurn * 0.82, plungeBoil * 0.98), jetStreaks * (0.58 + 0.42 * smoothstep(0.08, 0.75, uv.y))) + depthFoam * 0.38)
      * u_waterfallFoamIntensity,
    0.0,
    0.94
  );

  // 3D-shaded white-water foam derived strictly from scene lighting & shallow river tint (no cyan shift)
  vec3 foamShadowTint = mix(u_ambientSky * 0.38, u_shallowColor * 1.25, 0.35);
  vec3 foamSunTint = u_foamColor * (u_sunColor * (0.48 + 0.52 * wrapNdotL) * u_sunIntensity * 0.44);
  vec3 foamLit = (foamShadowTint * u_ambientIntensity + foamSunTint) * (0.64 + 0.36 * valleyAO);

  vec3 waterRgb = mix(transmitted, reflectCol, fresnel * 0.58) + sunGlint;
  vec3 finalRgb = mix(waterRgb, foamLit, foamMask);

  // Organic irregular jagged side & top feathering so it never reads as a rectangular cutout
  float edgeNoise = (nMid * 0.6 + nFine * 0.4) * 0.065;
  float sideFeather =
    smoothstep(0.015 + edgeNoise, 0.085 + edgeNoise, uv.x) *
    smoothstep(0.985 - edgeNoise, 0.915 - edgeNoise, uv.x);
  float topFeather = smoothstep(0.0, 0.075, uv.y);
  // Subtle spray breakup in thinner translucent veil passages
  float alpha = clamp((0.66 + foamMask * 0.32) * sideFeather * topFeather, 0.0, 0.96);
  return vec4(finalRgb, alpha);
}
`;
