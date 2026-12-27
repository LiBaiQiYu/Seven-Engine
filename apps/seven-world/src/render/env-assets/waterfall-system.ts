import {
  type Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createCylinderGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion } from '@ure/math';
import {
  Material,
  cloneShaderExtension,
  createShaderExtension,
  type ForwardRenderer,
  type MaterialShaderExtension,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';

export interface WaterfallSplashAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: 'spray' | 'mist';
}

const WATERFALL_GLSL_HEADER = `
float swWf_hash(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  q += dot(q, q + 34.17);
  return fract(q.x * q.y);
}
float swWf_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = swWf_hash(i);
  float b = swWf_hash(i + vec2(1.0, 0.0));
  float c = swWf_hash(i + vec2(0.0, 1.0));
  float d = swWf_hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

const WATERFALL_GLSL_SURFACE = `
float swWf_t = u_ext[0].x;
float swWf_mode = u_ext[0].y;
float swWf_day = u_ext[0].z;
float swWf_u = extUv.x;
float swWf_v = extUv.y;

float swWf_edge = sin(clamp(swWf_u, 0.0, 1.0) * 3.14159265);
float swWf_warp = swWf_noise(vec2(swWf_u * 6.5, swWf_v * 2.2 - swWf_t * 1.15)) - 0.5;
float swWf_sideFade = smoothstep(0.04, 0.34, swWf_edge + swWf_warp * 0.16);

float swWf_freqX = swWf_mode > 0.5 ? 20.0 : 12.0;
float swWf_spdA = swWf_mode > 0.5 ? 1.48 : 0.95;
float swWf_spdB = swWf_mode > 0.5 ? 2.38 : 1.54;
float swWf_a = swWf_noise(vec2(swWf_u * swWf_freqX + swWf_warp * 1.4, swWf_v * 3.2 - swWf_t * swWf_spdA));
float swWf_b = swWf_noise(vec2(swWf_u * (swWf_freqX * 1.85) - swWf_warp * 1.1, swWf_v * 5.6 - swWf_t * swWf_spdB));
float swWf_streak = swWf_a * 0.58 + swWf_b * 0.42;

float swWf_crest = 1.0 - smoothstep(0.01, 0.1, swWf_v + swWf_warp * 0.04);
float swWf_plunge = smoothstep(0.62, 0.88, swWf_v) * (1.0 - smoothstep(0.92, 1.0, swWf_v));
float swWf_endFade = 1.0 - smoothstep(0.84, 1.0, swWf_v);

float swWf_foam = clamp(smoothstep(0.56, 0.88, swWf_streak) * 0.68 + swWf_crest * 0.58 + swWf_plunge * 0.7, 0.0, 1.0);
vec3 swWf_deep = u_ext[1].rgb * swWf_day;
vec3 swWf_foamCol = u_ext[2].rgb * swWf_day;
extAlbedo = mix(swWf_deep, swWf_foamCol, swWf_foam);
extRoughness = mix(0.14, 0.64, swWf_foam);
extMetallic = 0.0;

float swWf_slopeN = (swWf_a - swWf_b) * 0.36;
extNormal = normalize(extNormal + vec3(swWf_slopeN, 0.08, 0.0));

float swWf_baseA = swWf_mode > 0.5 ? 0.12 : 0.34;
float swWf_foamA = swWf_mode > 0.5 ? 0.72 : 0.86;
extAlpha = clamp(swWf_sideFade * swWf_endFade * mix(swWf_baseA, swWf_foamA, swWf_foam), 0.0, 0.92);
if (swWf_mode > 1.5) {
  float swWf_apron = sin(clamp(swWf_u, 0.0, 1.0) * 3.14159265) * sin(clamp(swWf_v, 0.0, 1.0) * 3.14159265);
  float swWf_puff = swWf_noise(vec2(swWf_u * 9.0 + swWf_t * 0.35, swWf_v * 6.0 - swWf_t * 0.75));
  extAlbedo = swWf_foamCol * (0.82 + swWf_puff * 0.24);
  extRoughness = 0.72;
  extAlpha = clamp(swWf_apron * smoothstep(0.24, 0.78, swWf_puff) * 0.82, 0.0, 0.86);
}
`;

const WATERFALL_WGSL_HEADER = `
fn swWf_hash(p: vec2f) -> f32 {
  var q = fract(p * vec2f(127.1, 311.7));
  q = q + dot(q, q + 34.17);
  return fract(q.x * q.y);
}
fn swWf_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = swWf_hash(i);
  let b = swWf_hash(i + vec2f(1.0, 0.0));
  let c = swWf_hash(i + vec2f(0.0, 1.0));
  let d = swWf_hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

const WATERFALL_WGSL_SURFACE = `
let swWf_t = u_ext[0].x;
let swWf_mode = u_ext[0].y;
let swWf_day = u_ext[0].z;
let swWf_u = extUv.x;
let swWf_v = extUv.y;

let swWf_edge = sin(clamp(swWf_u, 0.0, 1.0) * 3.14159265);
let swWf_warp = swWf_noise(vec2f(swWf_u * 6.5, swWf_v * 2.2 - swWf_t * 1.15)) - 0.5;
let swWf_sideFade = smoothstep(0.04, 0.34, swWf_edge + swWf_warp * 0.16);

let swWf_freqX = select(12.0, 20.0, swWf_mode > 0.5);
let swWf_spdA = select(0.95, 1.48, swWf_mode > 0.5);
let swWf_spdB = select(1.54, 2.38, swWf_mode > 0.5);
let swWf_a = swWf_noise(vec2f(swWf_u * swWf_freqX + swWf_warp * 1.4, swWf_v * 3.2 - swWf_t * swWf_spdA));
let swWf_b = swWf_noise(vec2f(swWf_u * (swWf_freqX * 1.85) - swWf_warp * 1.1, swWf_v * 5.6 - swWf_t * swWf_spdB));
let swWf_streak = swWf_a * 0.58 + swWf_b * 0.42;

let swWf_crest = 1.0 - smoothstep(0.01, 0.1, swWf_v + swWf_warp * 0.04);
let swWf_plunge = smoothstep(0.62, 0.88, swWf_v) * (1.0 - smoothstep(0.92, 1.0, swWf_v));
let swWf_endFade = 1.0 - smoothstep(0.84, 1.0, swWf_v);

let swWf_foam = clamp(smoothstep(0.56, 0.88, swWf_streak) * 0.68 + swWf_crest * 0.58 + swWf_plunge * 0.7, 0.0, 1.0);
let swWf_deep = u_ext[1].xyz * swWf_day;
let swWf_foamCol = u_ext[2].xyz * swWf_day;
extAlbedo = mix(swWf_deep, swWf_foamCol, swWf_foam);
extRoughness = mix(0.14, 0.64, swWf_foam);
extMetallic = 0.0;

let swWf_slopeN = (swWf_a - swWf_b) * 0.36;
extNormal = normalize(extNormal + vec3f(swWf_slopeN, 0.08, 0.0));

let swWf_baseA = select(0.34, 0.12, swWf_mode > 0.5);
let swWf_foamA = select(0.86, 0.72, swWf_mode > 0.5);
extAlpha = clamp(swWf_sideFade * swWf_endFade * mix(swWf_baseA, swWf_foamA, swWf_foam), 0.0, 0.92);
if (swWf_mode > 1.5) {
  let swWf_apron = sin(clamp(swWf_u, 0.0, 1.0) * 3.14159265) * sin(clamp(swWf_v, 0.0, 1.0) * 3.14159265);
  let swWf_puff = swWf_noise(vec2f(swWf_u * 9.0 + swWf_t * 0.35, swWf_v * 6.0 - swWf_t * 0.75));
  extAlbedo = swWf_foamCol * (0.82 + swWf_puff * 0.24);
  extRoughness = 0.72;
  extAlpha = clamp(swWf_apron * smoothstep(0.24, 0.78, swWf_puff) * 0.82, 0.0, 0.86);
}
`;

/**
 * Dual-backend (`GLSL ES 3.00` + `WGSL`) physically lit waterfall flow shader extension.
 * Runs on `shadingModel: 'pbr'` so sunlight/sky shade translucent cool teal water naturally,
 * while ONLY crest overflow, eddy streaks, and plunge impact foam turn brighter matte white.
 */
export function createWaterfallFlowExtension(): MaterialShaderExtension {
  const ext = createShaderExtension({
    id: 'sw.ext.waterfallFlow',
    affectsShadow: false,
    glsl: {
      fragmentHeader: WATERFALL_GLSL_HEADER,
      fragmentSurface: WATERFALL_GLSL_SURFACE,
    },
    wgsl: {
      fragmentHeader: WATERFALL_WGSL_HEADER,
      fragmentSurface: WATERFALL_WGSL_SURFACE,
    },
  });
  // u[0]=time, u[1]=mode (0=main, 1=detailVeil, 2=impactFoam), u[2]=dayScale
  ext.uniforms[0] = 0;
  ext.uniforms[1] = 0;
  ext.uniforms[2] = 1;
  // u[4..6]: deep translucent cool teal water linear color
  ext.uniforms[4] = 0.04;
  ext.uniforms[5] = 0.17;
  ext.uniforms[6] = 0.23;
  // u[8..10]: aerated foam linear color (natural cool off-white, never neon cyan!)
  ext.uniforms[8] = 0.62;
  ext.uniforms[9] = 0.72;
  ext.uniforms[10] = 0.78;
  return ext;
}

function buildChutePrimitive(
  id: string,
  width: number,
  dirZ: -1 | 1,
  outOffset: number,
  dropDepth: number,
): MeshPrimitive {
  const segX = 12;
  const segY = 16;
  const archOut = 4.6 + outOffset;

  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    const lipOut = archOut * (1 - Math.exp(-v * 3.6)) + v * 1.6;
    // Natural mid-fall rock-shelf deflection kick around v ≈ 0.45
    const shelfBump = Math.exp(-Math.pow((v - 0.44) * 5.2, 2)) * (0.48 + outOffset * 0.25);
    const y = -Math.pow(v, 1.32) * dropDepth;
    const z = dirZ * (lipOut + shelfBump + outOffset * 0.35);
    const widthScale = 1.0 - v * 0.14 + Math.sin(v * Math.PI * 1.4) * 0.08;
    const dy = -1.32 * Math.pow(Math.max(0.01, v), 0.32) * dropDepth;
    const dz = dirZ * (archOut * 3.6 * Math.exp(-v * 3.6) + 1.6);
    const nLen = Math.hypot(dz, dy) || 1;
    const ny = Math.abs(dz) / nLen;
    const nz = (dirZ * Math.abs(dy)) / nLen;

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = (u - 0.5) * width * widthScale;
      // Sculpted organic channel fluting across the waterfall curtain
      const ridge =
        (Math.sin(u * Math.PI * 5.0 + v * 1.6) * 0.16 +
          Math.cos(u * Math.PI * 3.0 - v * 2.2) * 0.1) *
        Math.min(1, v * 2.8);
      pos.push(x, y, z + dirZ * ridge);
      nor.push(0, ny, nz);
      uv.push(u, v);
    }
  }

  const row = segX + 1;
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      if (dirZ < 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }

  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new MeshPrimitive({
    id,
    vertices,
    indices: createIndexArray(idx, vertices.vertexCount),
  });
}

function buildFoamApronPrimitive(
  id: string,
  width: number,
  depth: number,
  dirZ: -1 | 1,
): MeshPrimitive {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const segX = 6;
  const segZ = 4;
  for (let iz = 0; iz <= segZ; iz++) {
    const v = iz / segZ;
    const z = dirZ * (v - 0.15) * depth;
    const domeY = Math.sin(v * Math.PI) * 0.24;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = (u - 0.5) * width;
      pos.push(x, domeY, z);
      nor.push(0, 1, 0);
      uv.push(u, v);
    }
  }
  const row = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new MeshPrimitive({
    id,
    vertices,
    indices: createIndexArray(idx, vertices.vertexCount),
  });
}

function reqPrim(mesh: Mesh): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

/**
 * Physical 4-draw-call layered waterfall system framing BOTH North & South river chasm spills:
 * 1. `sw.wf.mainFlow` — PBR translucent dual-warped main water cascade
 * 2. `sw.wf.detailVeil` — faster aerated outer foam/stream detail veil
 * 3. `sw.wf.rocks` — opaque slate framing boulders + mid-stream crest splitter & mid-fall shelf
 * 4. `sw.wf.impactFoam` — crest overflow & lower plunge impact foam aprons
 */
export class WaterfallSystem {
  private readonly mainMesh: MeshHandle;
  private readonly veilMesh: MeshHandle;
  private readonly rocksMesh: MeshHandle;
  private readonly foamMesh: MeshHandle;

  private readonly mainMat: Material;
  private readonly veilMat: Material;
  private readonly rocksMat: Material;
  private readonly foamMat: Material;

  private readonly mainExt: MaterialShaderExtension;
  private readonly veilExt: MaterialShaderExtension;
  private readonly foamExt: MaterialShaderExtension;
  private readonly identity = new Matrix4();
  private readonly splashAnchors: WaterfallSplashAnchor[] = [];

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    cliffRockTex?: UploadedPbrTextureSet,
  ) {
    const bp = map.blueprint;
    const centerX = -0.5;
    const lipZ = Math.max(bp.riverOuterZ + 0.1, 16.8);
    const topY = bp.waterLevel - 0.04;
    const width = 10.6;
    const drop = 26.5;

    const northMainM = new Matrix4().makeTranslation(centerX, topY, -lipZ);
    const southMainM = new Matrix4().makeTranslation(centerX, topY, lipZ);

    this.mainMesh = renderer.uploadMesh(
      mergeMeshes('sw.wf.mainFlow', 'WaterfallMainFlow', [
        {
          primitive: buildChutePrimitive('sw.wf.main.n', width, -1, 0, drop),
          matrix: northMainM,
        },
        {
          primitive: buildChutePrimitive('sw.wf.main.s', width, 1, 0, drop),
          matrix: southMainM,
        },
      ]),
    );
    this.veilMesh = renderer.uploadMesh(
      mergeMeshes('sw.wf.detailVeil', 'WaterfallDetailVeil', [
        {
          primitive: buildChutePrimitive('sw.wf.veil.n', width * 0.94, -1, 0.28, drop * 0.92),
          matrix: northMainM,
        },
        {
          primitive: buildChutePrimitive('sw.wf.veil.s', width * 0.94, 1, 0.28, drop * 0.92),
          matrix: southMainM,
        },
      ]),
    );

    // Sculpted rock bank frames, crest flow splitters & mid-fall deflection shelf
    const rockParts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];
    const cylBig = reqPrim(
      createCylinderGeometry({
        radiusTop: 1.05,
        radiusBottom: 1.55,
        height: 2.2,
        radialSegments: 7,
      }),
    );
    const cylSplit = reqPrim(
      createCylinderGeometry({
        radiusTop: 0.62,
        radiusBottom: 0.96,
        height: 1.65,
        radialSegments: 6,
      }),
    );
    const shelfBox = reqPrim(createBoxGeometry({ width: 3.6, height: 1.8, depth: 2.4 }));

    for (const dirZ of [-1, 1] as const) {
      const zLip = dirZ * lipZ;
      // Left & right bank framing rocks
      for (const sideX of [-1, 1] as const) {
        rockParts.push({
          primitive: cylBig,
          matrix: new Matrix4().compose(
            { x: centerX + sideX * 5.65, y: topY - 0.15, z: zLip - dirZ * 0.2 },
            new Quaternion().fromEuler(dirZ * 0.14, sideX * 0.5, sideX * 0.1),
            { x: 1.15, y: 1.05, z: 0.96 },
          ),
        });
      }
      // Partially submerged crest rock splitter parting water into organic twin currents
      rockParts.push({
        primitive: cylSplit,
        matrix: new Matrix4().compose(
          { x: centerX + 1.35 * dirZ, y: topY - 0.22, z: zLip - dirZ * 0.15 },
          new Quaternion().fromEuler(0.12, 0.7, -0.15),
          { x: 1.18, y: 0.88, z: 0.86 },
        ),
      });
      // Mid-fall rock shelf breaking the cascade into upper & lower drops
      rockParts.push({
        primitive: shelfBox,
        matrix: new Matrix4().compose(
          { x: centerX - 1.6 * dirZ, y: topY - 10.6, z: zLip + dirZ * 3.4 },
          new Quaternion().fromEuler(dirZ * 0.18, 0.28, -0.08),
          { x: 1.05, y: 1.0, z: 0.92 },
        ),
      });

      // Emit crisp fine splash spray along lip/splitter/mid-shelf & soft mist at plunge base
      for (const ax of [-3.4, -0.4, 2.2]) {
        this.splashAnchors.push({
          x: centerX + ax,
          y: topY + 0.08,
          z: zLip + dirZ * 0.35,
          kind: 'spray',
        });
      }
      this.splashAnchors.push({
        x: centerX - 1.5 * dirZ,
        y: topY - 9.8,
        z: zLip + dirZ * 3.9,
        kind: 'spray',
      });
      this.splashAnchors.push({
        x: centerX - 0.2,
        y: topY - 11.4,
        z: zLip + dirZ * 4.5,
        kind: 'mist',
      });
      this.splashAnchors.push({
        x: centerX + 0.6,
        y: topY - 17.5,
        z: zLip + dirZ * 4.8,
        kind: 'mist',
      });
    }
    this.rocksMesh = renderer.uploadMesh(mergeMeshes('sw.wf.rocks', 'WaterfallRocks', rockParts));

    // Crest overflow & lower mid-fall plunge foam aprons
    this.foamMesh = renderer.uploadMesh(
      mergeMeshes('sw.wf.impactFoam', 'WaterfallImpactFoam', [
        {
          primitive: buildFoamApronPrimitive('sw.wf.foam.lip.n', width * 0.92, 2.6, -1),
          matrix: new Matrix4().makeTranslation(centerX, topY - 0.02, -lipZ),
        },
        {
          primitive: buildFoamApronPrimitive('sw.wf.foam.lip.s', width * 0.92, 2.6, 1),
          matrix: new Matrix4().makeTranslation(centerX, topY - 0.02, lipZ),
        },
        {
          primitive: buildFoamApronPrimitive('sw.wf.foam.mid.n', width * 0.85, 3.8, -1),
          matrix: new Matrix4().makeTranslation(centerX, topY - 10.6, -(lipZ + 4.0)),
        },
        {
          primitive: buildFoamApronPrimitive('sw.wf.foam.mid.s', width * 0.85, 3.8, 1),
          matrix: new Matrix4().makeTranslation(centerX, topY - 10.6, lipZ + 4.0),
        },
      ]),
    );

    this.mainExt = createWaterfallFlowExtension();
    this.veilExt = cloneShaderExtension(this.mainExt);
    this.veilExt.uniforms[1] = 1.0;
    this.foamExt = cloneShaderExtension(this.mainExt);
    this.foamExt.uniforms[1] = 2.0;

    const makeFlowMat = (id: string, ext: MaterialShaderExtension): Material =>
      new Material({
        id,
        shadingModel: 'pbr',
        baseColor: { r: 1, g: 1, b: 1, a: 0.72 },
        roughness: 0.22,
        metallic: 0.0,
        alphaMode: 'blend',
        blendMode: 'alpha',
        depthWrite: false,
        doubleSided: true,
        castShadow: false,
        receiveShadow: true,
        shaderExtension: ext,
      });

    this.mainMat = makeFlowMat('sw.wf.mat.main', this.mainExt);
    this.veilMat = makeFlowMat('sw.wf.mat.veil', this.veilExt);
    this.foamMat = makeFlowMat('sw.wf.mat.foam', this.foamExt);

    const rockColor = new Color().fromHex(0x6e787a).convertSRGBToLinear();
    this.rocksMat = new Material({
      id: 'sw.wf.mat.rocks',
      shadingModel: 'pbr',
      baseColor: cliffRockTex ? rockColor : { r: 0.34, g: 0.38, b: 0.4, a: 1 },
      baseColorTexture: cliffRockTex?.albedo ?? null,
      normalTexture: cliffRockTex?.normal ?? null,
      normalScale: 1.55,
      metallicRoughnessTexture: cliffRockTex?.mr ?? null,
      roughness: 0.72,
      metallic: 0.03,
      castShadow: false,
      receiveShadow: true,
    });
  }

  public getSplashAnchors(): readonly WaterfallSplashAnchor[] {
    return this.splashAnchors;
  }

  public getPrewarmItems(): readonly RenderSubmissionItem[] {
    return [
      {
        mesh: this.rocksMesh,
        material: this.rocksMat,
        worldMatrix: this.identity,
        castShadow: false,
      },
      {
        mesh: this.mainMesh,
        material: this.mainMat,
        worldMatrix: this.identity,
        castShadow: false,
      },
      {
        mesh: this.veilMesh,
        material: this.veilMat,
        worldMatrix: this.identity,
        castShadow: false,
      },
      {
        mesh: this.foamMesh,
        material: this.foamMat,
        worldMatrix: this.identity,
        castShadow: false,
      },
    ];
  }

  public update(simTimeSec: number, nightFactor: number): void {
    const dayScale = Math.max(0.32, 1.0 - nightFactor * 0.56);
    this.mainExt.uniforms[0] = simTimeSec;
    this.mainExt.uniforms[2] = dayScale;
    this.veilExt.uniforms[0] = simTimeSec * 1.15;
    this.veilExt.uniforms[2] = dayScale;
    this.foamExt.uniforms[0] = simTimeSec;
    this.foamExt.uniforms[2] = dayScale;
  }

  public appendSubmissions(out: RenderSubmissionItem[]): void {
    out.push({
      mesh: this.rocksMesh,
      material: this.rocksMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    out.push({
      mesh: this.mainMesh,
      material: this.mainMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    out.push({
      mesh: this.veilMesh,
      material: this.veilMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    out.push({
      mesh: this.foamMesh,
      material: this.foamMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }
}
