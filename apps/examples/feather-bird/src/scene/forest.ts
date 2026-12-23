import { createSphereGeometry, type Mesh } from '@ure/geometry';
import { Material, createShaderExtension } from '@ure/renderer-core';
import { mulberry32 } from '../bird/util';

export interface ForestVisual {
  readonly mesh: Mesh;
  readonly material: Material;
  setTime(t: number): void;
}

interface BokehBlob {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly cosR: number;
  readonly r: number;
  readonly b: number;
}

function buildBokehBlobs(): BokehBlob[] {
  const rng = mulberry32(7);
  const blobs: BokehBlob[] = [];
  for (let i = 0; i < 48; i++) {
    const az = (rng() - 0.5) * Math.PI * 2;
    const el = (rng() - 0.35) * 1.2;
    const x = Math.sin(az) * Math.cos(el);
    const y = Math.sin(el);
    const z = -Math.cos(az) * Math.cos(el);
    const len = Math.hypot(x, y, z) || 1;
    const r = 0.06 + rng() * 0.14;
    const b = 0.15 + rng() * 0.6;
    blobs.push({ x: x / len, y: y / len, z: z / len, cosR: Math.cos(r), r, b });
  }
  return blobs;
}

function f(n: number): string {
  return n.toFixed(5);
}

function createForestExtension() {
  const blobs = buildBokehBlobs();
  const glslDirs = blobs.map((b) => `vec4(${f(b.x)},${f(b.y)},${f(b.z)},${f(b.cosR)})`).join(',');
  const glslRb = blobs.map((b) => `vec2(${f(b.r)},${f(b.b)})`).join(',');
  const wgslDirs = blobs.map((b) => `vec4f(${f(b.x)},${f(b.y)},${f(b.z)},${f(b.cosR)})`).join(',');
  const wgslRb = blobs.map((b) => `vec2f(${f(b.r)},${f(b.b)})`).join(',');

  return createShaderExtension({
    id: 'feather-bird.forest-backdrop',
    affectsShadow: false,
    glsl: {
      fragmentHeader: /* glsl */ `
const vec4 FB_DIR[48] = vec4[48](${glslDirs});
const vec2 FB_RB[48] = vec2[48](${glslRb});
float fbHash(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}
float fbNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 fr = fract(p);
  fr = fr * fr * (3.0 - 2.0 * fr);
  return mix(
    mix(
      mix(fbHash(i), fbHash(i + vec3(1.0, 0.0, 0.0)), fr.x),
      mix(fbHash(i + vec3(0.0, 1.0, 0.0)), fbHash(i + vec3(1.0, 1.0, 0.0)), fr.x),
      fr.y
    ),
    mix(
      mix(fbHash(i + vec3(0.0, 0.0, 1.0)), fbHash(i + vec3(1.0, 0.0, 1.0)), fr.x),
      mix(fbHash(i + vec3(0.0, 1.0, 1.0)), fbHash(i + vec3(1.0, 1.0, 1.0)), fr.x),
      fr.y
    ),
    fr.z
  );
}
`,
      fragmentSurface: /* glsl */ `
vec3 fbDir = normalize(-extViewDir);
float fbT = u_ext[0].x;
float fbN = fbNoise(fbDir * 2.2 + vec3(0.0, 0.0, fbT * 0.01)) * 0.6
  + fbNoise(fbDir * 4.7 - 3.1) * 0.4;
vec3 fbDeep = vec3(0.050, 0.120, 0.055);
vec3 fbMid = vec3(0.130, 0.320, 0.125);
vec3 fbLite = vec3(0.260, 0.480, 0.230);
vec3 fbCol = mix(fbDeep, fbMid, smoothstep(0.25, 0.70, fbN));
fbCol = mix(fbCol, fbLite, smoothstep(0.62, 0.90, fbN) * 0.6);
fbCol *= mix(0.55, 1.15, smoothstep(-0.6, 0.7, fbDir.y));
for (int i = 0; i < 48; i++) {
  vec4 fbB = FB_DIR[i];
  float fbCd = dot(fbDir, fbB.xyz);
  if (fbCd < fbB.w) continue;
  float fbR = FB_RB[i].x;
  float fbA = acos(clamp(fbCd, -1.0, 1.0));
  float fbDisc = 1.0 - smoothstep(fbR * 0.82, fbR, fbA);
  float fbRim = smoothstep(fbR * 0.60, fbR * 0.95, fbA) * fbDisc;
  fbCol += (fbLite * 0.5 + vec3(0.06, 0.08, 0.0)) * FB_RB[i].y * (fbDisc * 0.35 + fbRim * 0.25);
}
fbCol += (fbHash(vec3(gl_FragCoord.xy, fbT)) - 0.5) / 255.0;
extAlbedo = fbCol;
extEmissive = vec3(0.0);
extAlpha = 1.0;
`,
    },
    wgsl: {
      fragmentHeader: /* wgsl */ `
const FB_DIR = array<vec4f, 48>(${wgslDirs});
const FB_RB = array<vec2f, 48>(${wgslRb});
fn fbHash(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(12.9898, 78.233, 37.719))) * 43758.5453);
}
fn fbNoise(p: vec3f) -> f32 {
  let i = floor(p);
  var fr = fract(p);
  fr = fr * fr * (3.0 - 2.0 * fr);
  return mix(
    mix(
      mix(fbHash(i), fbHash(i + vec3f(1.0, 0.0, 0.0)), fr.x),
      mix(fbHash(i + vec3f(0.0, 1.0, 0.0)), fbHash(i + vec3f(1.0, 1.0, 0.0)), fr.x),
      fr.y
    ),
    mix(
      mix(fbHash(i + vec3f(0.0, 0.0, 1.0)), fbHash(i + vec3f(1.0, 0.0, 1.0)), fr.x),
      mix(fbHash(i + vec3f(0.0, 1.0, 1.0)), fbHash(i + vec3f(1.0, 1.0, 1.0)), fr.x),
      fr.y
    ),
    fr.z
  );
}
`,
      fragmentSurface: /* wgsl */ `
let fbDir = normalize(-extViewDir);
let fbT = u_ext[0].x;
let fbN = fbNoise(fbDir * 2.2 + vec3f(0.0, 0.0, fbT * 0.01)) * 0.6
  + fbNoise(fbDir * 4.7 - 3.1) * 0.4;
let fbDeep = vec3f(0.050, 0.120, 0.055);
let fbMid = vec3f(0.130, 0.320, 0.125);
let fbLite = vec3f(0.260, 0.480, 0.230);
var fbCol = mix(fbDeep, fbMid, smoothstep(0.25, 0.70, fbN));
fbCol = mix(fbCol, fbLite, smoothstep(0.62, 0.90, fbN) * 0.6);
fbCol *= mix(0.55, 1.15, smoothstep(-0.6, 0.7, fbDir.y));
for (var i = 0; i < 48; i = i + 1) {
  let fbB = FB_DIR[i];
  let fbCd = dot(fbDir, fbB.xyz);
  if (fbCd < fbB.w) { continue; }
  let fbR = FB_RB[i].x;
  let fbA = acos(clamp(fbCd, -1.0, 1.0));
  let fbDisc = 1.0 - smoothstep(fbR * 0.82, fbR, fbA);
  let fbRim = smoothstep(fbR * 0.60, fbR * 0.95, fbA) * fbDisc;
  fbCol += (fbLite * 0.5 + vec3f(0.06, 0.08, 0.0)) * FB_RB[i].y * (fbDisc * 0.35 + fbRim * 0.25);
}
fbCol += (fbHash(vec3f(input.clip.xy, fbT)) - 0.5) / 255.0;
extAlbedo = fbCol;
extEmissive = vec3f(0.0);
extAlpha = 1.0;
`,
    },
  });
}

/**
 * Procedural out-of-focus forest canopy backdrop sphere (matching reference `env/backdrop.ts`).
 * Centered on the camera so orbit provides free 360° parallax and matches the baked forest HDR IBL.
 */
export function buildForest(): ForestVisual {
  const mesh = createSphereGeometry({
    id: 'forest.backdrop',
    radius: 50,
    widthSegments: 64,
    heightSegments: 32,
  });
  const ext = createForestExtension();
  const material = new Material({
    id: 'forest.backdrop.mat',
    shadingModel: 'unlit',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    cullMode: 'front',
    depthTest: true,
    depthWrite: false,
    depthCompare: 'lequal',
    castShadow: false,
    receiveShadow: false,
    shaderExtension: ext,
  });
  return {
    mesh,
    material,
    setTime(t: number): void {
      ext.uniforms[0] = t;
    },
  };
}
