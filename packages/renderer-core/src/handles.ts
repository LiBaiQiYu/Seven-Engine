import {
  type IndexArray,
  type Mesh,
  type PrimitiveTopology,
  type VertexComponentType,
  packSkinningBuffer,
} from '@ure/geometry';

/**
 * Maximum joint matrices uploaded per skinned GPU draw. 128 joints = 8 KiB palette:
 * WebGPU uses a uniform buffer; WebGL2 binds a `std140` UBO (ADR-0108) so the limit is not
 * bounded by the 256-vec4 plain uniform minimum on mobile GLES hardware.
 */
export const MAX_GPU_SKIN_JOINTS = 128;

/**
 * Backend-agnostic opaque GPU handles and upload descriptors (URE-TD-001 §9.1, §20.1).
 * Concrete WebGL2/WebGPU objects never leak across this boundary.
 */

declare const MESH_HANDLE_BRAND: unique symbol;
declare const TEXTURE_HANDLE_BRAND: unique symbol;
declare const CUBEMAP_HANDLE_BRAND: unique symbol;
declare const FRAMEBUFFER_HANDLE_BRAND: unique symbol;
declare const SHADOW_MAP_HANDLE_BRAND: unique symbol;

export interface MeshHandle {
  readonly id: string;
  readonly primitiveCount: number;
  readonly triangleCount: number;
  readonly vertexCount: number;
  readonly [MESH_HANDLE_BRAND]?: true;
}

export interface TextureHandle {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly [TEXTURE_HANDLE_BRAND]?: true;
}

export interface CubemapHandle {
  readonly id: string;
  readonly size: number;
  readonly mipLevels: number;
  readonly [CUBEMAP_HANDLE_BRAND]?: true;
}

export interface FramebufferHandle {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly [FRAMEBUFFER_HANDLE_BRAND]?: true;
}

export interface ShadowMapHandle {
  readonly id: string;
  readonly resolution: number;
  readonly [SHADOW_MAP_HANDLE_BRAND]?: true;
}

import type { ToneMappingMode } from './post-grade';

export type { ToneMappingMode };

/** Optional live secondary-scene overlay / drafting-sheet reveal input (ADR-0111). */
export interface PostProcessOverlayInput {
  /** Offscreen RGBA target holding live secondary-scene geometry (transparent background). */
  readonly target: FramebufferHandle;
  /** Reveal blend `0..1`: `0` = full overlay/drawing sheet, `1` = full graded color scene. */
  readonly reveal: number;
  /** Render a procedural 5/25/50 CSS-px millimetre grid sheet beneath overlay alpha. */
  readonly paperGrid?: boolean | undefined;
  /** CSS-pixel DPR scale for crisp 1-CSS-px grid lines (default `1`). */
  readonly gridDpr?: number | undefined;
  /** Sheet color `[r, g, b]` in sRGB [0, 1] when `paperGrid` is true. */
  readonly paperColor?: readonly [number, number, number] | undefined;
  /** Grid line color `[r, g, b]` in sRGB [0, 1] when `paperGrid` is true. */
  readonly gridColor?: readonly [number, number, number] | undefined;
  /** Optional ink color `[r, g, b]` replacing overlay RGB via `overlay.a * inkOpacity`. */
  readonly inkColor?: readonly [number, number, number] | undefined;
  /** Ink opacity multiplier `[0, 1]` when tinting with `inkColor` (default `0.85`). */
  readonly inkOpacity?: number | undefined;
}

export interface PostProcessConfig {
  enabled: boolean;
  toneMapping: ToneMappingMode;
  exposure: number;
  gamma: number;
  contrast: number;
  saturation: number;
  vignette: number;
  bloomEnabled: boolean;
  bloomThreshold: number;
  bloomIntensity: number;
  bloomRadius: number;
  /** Number of bloom pyramid resolution levels `1..5` (default `1`; `>1` enables multi-scale bloom, ADR-0128). */
  bloomLevels?: number | undefined;
  /** Camera motion blur shutter strength `[0, 1]` (default `0` disabled, ADR-0129). */
  motionBlur?: number | undefined;
  /** Number of depth-reprojected motion blur samples `2..16` (default `8`, ADR-0129). */
  motionBlurSamples?: number | undefined;
  fxaaEnabled: boolean;
  /** Radial lens chromatic aberration intensity `[0, 1]` (default `0`, ADR-0021). */
  chromaticAberration?: number | undefined;
  /** Animated photographic film grain strength `[0, 0.25]` (default `0`, ADR-0021). */
  filmGrain?: number | undefined;
  /** Elapsed time in seconds animating film grain phase. */
  grainTime?: number | undefined;
  /** Display-space charcoal and ochre drawing on textured paper, 0..1. */
  paperSketch?: number | undefined;
  /** Color grading white-balance temperature shift `[-1, +1]` (cool -> warm, default `0`). */
  temperature?: number | undefined;
  /** Color grading green/magenta tint shift `[-1, +1]` (default `0`). */
  tint?: number | undefined;
  /** Linear RGB white-balance multiplier (default `[1, 1, 1]`, ADR-0122). */
  whiteBalance?: readonly [number, number, number] | undefined;
  /** Post-tonemap shadow lift offset (default `[0, 0, 0]`, ADR-0122). */
  lift?: readonly [number, number, number] | undefined;
  /** Post-tonemap midtone gamma multiplier (default `[1, 1, 1]`, `>1` brightens, ADR-0122). */
  gradeGamma?: readonly [number, number, number] | undefined;
  /** Post-tonemap highlight gain multiplier (default `[1, 1, 1]`, ADR-0122). */
  gain?: readonly [number, number, number] | undefined;
  /** Optical Depth of Field (Bokeh gather in linear HDR space, default `false`, ADR-0021). */
  dofEnabled?: boolean | undefined;
  /** DOF focal plane distance from camera in world meters (default `10`). */
  dofFocusDistance?: number | undefined;
  /** DOF crisp in-focus depth band width in meters (default `4.5`). */
  dofFocusRange?: number | undefined;
  /** Physical thin-lens aperture f-stop (e.g. `1.4`..`22`; overrides `dofFocusRange`, ADR-0122). */
  dofAperture?: number | undefined;
  /** Physical thin-lens focal length in millimetres (default `50` when `dofAperture` set, ADR-0122). */
  dofFocalLengthMm?: number | undefined;
  /** Maximum bokeh blur radius in pixels `[1, 14]` (default `6`). */
  dofMaxBlur?: number | undefined;
  /** Primary 3D Color Grading LUT (packed `size² × size` 2D strip, ADR-0026). */
  lutTextureA?: TextureHandle | null | undefined;
  /** Optional secondary 3D Color Grading LUT for zero-upload GPU crossfade (e.g. Day -> Night). */
  lutTextureB?: TextureHandle | null | undefined;
  /** Smooth crossfade factor `[0, 1]` between `lutTextureA` (`0`) and `lutTextureB` (`1`). */
  lutBlend?: number | undefined;
  /** Color grading LUT blend intensity `[0, 1]` (default `1.0`). */
  lutIntensity?: number | undefined;
  /** LUT cube dimension (`16` = `256×16` strip, default `16`). */
  lutSize?: number | undefined;
  /** Optional offscreen HDR scene target MSAA sample count (`1` default, `4` for hardware AA, ADR-0100). */
  msaaSamples?: 1 | 4 | undefined;
}

/** Packed stride per GPU billboard instance (`[px, py, pz, size, r, g, b, a, rot, frame, sx, sy]`). */
export const BILLBOARD_INSTANCE_FLOATS = 12;

/**
 * Packed stride per camera-facing ribbon triangle vertex (`12 floats = 3 vec4 attributes`, ADR-0024):
 * `[px, py, pz, signedHalfWidth, tx, ty, tz, u, r, g, b, a]`
 */
export const RIBBON_VERTEX_FLOATS = 12;

/** Packed stride per 3D debug wireframe vertex (`[x, y, z, r, g, b, a]`). */
export const DEBUG_LINE_FLOATS = 7;

export type DebugViewMode = 'none' | 'normals' | 'depth';

export type RefractionQuality = 'full' | 'half' | 'fallback';

export type BillboardShadingMode = 'standard' | 'fire' | 'smoke' | 'spark' | 'frost' | 'electric';

export interface RefractionConfig {
  enabled: boolean;
  quality: RefractionQuality;
  /** Enable mipmapped `SceneColorPyramid` generation for frosted/rough refraction blur (ADR-0019). */
  sceneColorPyramidEnabled?: boolean | undefined;
}

export interface DebugLinesBatch {
  readonly vertices: Float32Array;
  readonly vertexCount: number;
  readonly depthTest?: boolean | undefined;
}

export interface InstancedBillboardBatch {
  readonly id: string;
  readonly instanceData: Float32Array;
  readonly instanceCount: number;
  readonly texture?: TextureHandle | null | undefined;
  readonly tilesX?: number | undefined;
  readonly tilesY?: number | undefined;
  readonly blendMode?: 'additive' | 'alpha' | 'premultiplied' | undefined;
  /** Stylized procedural particle shading mode (`'standard'` default, ADR-0024). */
  readonly shadingMode?: BillboardShadingMode | undefined;
  /** Optional contiguous 3D world velocities (`3 floats / instance`) enabling screen-projected stretched billboards (or surface normals when `surfaceAligned` is true). */
  readonly velocityData?: Float32Array | null | undefined;
  /** When true, `velocityData` supplies per-particle 3D world normals and quads lie flat in each tangent plane (Babylon `isBillboardBased: false`). */
  readonly surfaceAligned?: boolean | undefined;
  /** Velocity elongation multiplier when `velocityData` is bound (default `0.18`). */
  readonly stretchFactor?: number | undefined;
  /** Animation clock in seconds driving UV-scroll noise erosion & plasma flicker. */
  readonly time?: number | undefined;
  /** Depth-fade softness distance in world units (`> 0` enables depth-softened soft particles, ADR-0016). */
  readonly softFadeDistance?: number | undefined;
  /**
   * Render into a 1/2-resolution offscreen buffer with scene depth testing and composite back
   * linearly onto the main target (75% less pixel fill-rate for wide glow/corona/fog batches, ADR-0097).
   */
  readonly halfRes?: boolean | undefined;
  /** Expand sub-pixel particles into energy-conserving lens bokeh discs matching DOF CoC (ADR-0121). */
  readonly bokeh?: boolean | undefined;
  /** Minimum sharp diameter in physical pixels when `bokeh` is enabled (default `1.5`). */
  readonly bokehMinPixels?: number | undefined;
  /** Write depth values for solid/cutout billboards so post-process DOF blurs them by real distance (ADR-0121). */
  readonly depthWrite?: boolean | undefined;
  /** Optional alpha-test cutoff threshold `[0, 1]` discarding transparent texels (useful with `depthWrite`). */
  readonly alphaCutoff?: number | undefined;
}

/** Camera-facing continuous HDR ribbon strip batch for lightning arcs, fire trails & slashes (ADR-0024). */
export interface RibbonBatch {
  readonly id: string;
  /** Packed triangle vertices (`vertexCount * RIBBON_VERTEX_FLOATS`). */
  readonly vertices: Float32Array;
  readonly vertexCount: number;
  readonly blendMode?: 'additive' | 'premultiplied' | 'alpha' | undefined;
  /** Inner HDR hot-core sharpness `[1, 12]` (higher = sharper blinding filament core, default `5.5`). */
  readonly coreSharpness?: number | undefined;
  /** HDR luminance multiplier on the inner filament core (feeds Bloom, default `3.2`). */
  readonly coreIntensity?: number | undefined;
  /** Animation clock in seconds driving plasma edge noise along the ribbon. */
  readonly time?: number | undefined;
  readonly softFadeDistance?: number | undefined;
}

export type CompressedTextureFormat = 'bc7' | 'astc-4x4' | 'etc2-rgba8';
export type TextureFormat = 'rgba8' | 'rgb8' | 'rgba16f' | 'depth24' | CompressedTextureFormat;
export type TextureColorSpace = 'srgb' | 'linear';
export type CubemapFormat = 'rgba8' | 'rgba16f';
export type TextureFilter = 'nearest' | 'linear' | 'linear-mipmap-linear';
export type TextureWrap = 'clamp-to-edge' | 'repeat' | 'mirrored-repeat';

export interface TextureDesc {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly format?: TextureFormat | undefined;
  /** Optional hardware color-space hint (ADR-0099). Omit to keep legacy shader sRGB decoding. */
  readonly colorSpace?: TextureColorSpace | undefined;
  readonly minFilter?: TextureFilter | undefined;
  readonly magFilter?: 'nearest' | 'linear' | undefined;
  readonly wrapS?: TextureWrap | undefined;
  readonly wrapT?: TextureWrap | undefined;
  readonly generateMipmaps?: boolean | undefined;
  /** Optional anisotropic filtering level `[1, 16]` (clamped to hardware maximum; ignored when unset or `<= 1`, ADR-0098). */
  readonly maxAnisotropy?: number | undefined;
  /** Tightly packed pixel buffer (`Uint8Array` for `rgba8`/`rgb8`, IEEE-754 half `Uint16Array` for `rgba16f`), or `null`. */
  readonly data: Uint8Array | Uint16Array | null;
}

export interface CubemapMipLevel {
  readonly size: number;
  /** Six faces in standard `+X, -X, +Y, -Y, +Z, -Z` order (`Uint16Array` half-float for `rgba16f`, `Uint8Array` for `rgba8`). */
  readonly faces: readonly [
    Uint8Array | Uint16Array,
    Uint8Array | Uint16Array,
    Uint8Array | Uint16Array,
    Uint8Array | Uint16Array,
    Uint8Array | Uint16Array,
    Uint8Array | Uint16Array,
  ];
}

export interface CubemapDesc {
  readonly id: string;
  readonly size: number;
  readonly format: CubemapFormat;
  readonly mips: readonly CubemapMipLevel[];
}

export interface FramebufferDesc {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly colorAttachments?: number | undefined;
  readonly depthAttachment?: boolean | undefined;
  /** When `true`, allocates a sampleable `DEPTH_COMPONENT24` texture instead of a renderbuffer. */
  readonly depthTexture?: boolean | undefined;
  /** When `true`, allocates a hardware mipmap pyramid on color attachment 0 for blurred sampling (ADR-0019). */
  readonly generateColorMipmaps?: boolean | undefined;
  /** Optional MSAA sample count (`1` default, `4` for multisampled HDR color/depth with resolve, ADR-0100). */
  readonly sampleCount?: 1 | 4 | undefined;
}

export interface GpuVertexAttribute {
  readonly location: number;
  readonly components: 1 | 2 | 3 | 4;
  readonly type: VertexComponentType;
  readonly normalized: boolean;
  readonly strideBytes: number;
  readonly offsetBytes: number;
}

export interface GpuPrimitiveDesc {
  readonly topology: PrimitiveTopology;
  readonly vertexData: Float32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly strideBytes: number;
  readonly attributes: readonly GpuVertexAttribute[];
  readonly indices?: IndexArray | undefined;
  /** Optional packed `[j0, j1, j2, j3, w0, w1, w2, w3]` per vertex for GPU skinning. */
  readonly skinVertexData?: Float32Array | undefined;
  /** Hint backend to allocate `DYNAMIC_DRAW` VBO for zero-alloc per-frame `updateMeshVertices` (e.g. PBD cloth). */
  readonly dynamic?: boolean | undefined;
}

export interface GpuMeshDesc {
  readonly id: string;
  readonly primitives: readonly GpuPrimitiveDesc[];
}

/** Convert a `@ure/geometry` `Mesh` into a backend upload descriptor (`GpuMeshDesc`). */
export function meshToGpuMeshDesc(mesh: Mesh, dynamic: boolean = false): GpuMeshDesc {
  return {
    id: mesh.id,
    primitives: mesh.primitives.map((prim) => ({
      topology: prim.topology,
      vertexData: dynamic ? prim.vertices.data.slice() : prim.vertices.data,
      vertexCount: prim.vertexCount,
      triangleCount: prim.triangleCount,
      strideBytes: prim.vertices.strideBytes,
      attributes: prim.vertices.attributes.map((attr) => ({
        location: attr.location,
        components: attr.components,
        type: attr.type,
        normalized: attr.normalized ?? false,
        strideBytes: attr.strideBytes,
        offsetBytes: attr.offsetBytes,
      })),
      indices: prim.indices,
      skinVertexData: prim.skinning
        ? packSkinningBuffer(prim.skinning, prim.vertexCount)
        : undefined,
      dynamic,
    })),
  };
}

/** Clone a texture pixel buffer (`Uint8Array` or `Uint16Array`) for recovery retention. */
export function cloneTextureData(
  data: Uint8Array | Uint16Array | null,
): Uint8Array | Uint16Array | null {
  if (!data) return null;
  return data instanceof Uint16Array ? new Uint16Array(data) : new Uint8Array(data);
}

/** Deep-clone a `CubemapDesc` pixel payload for context-loss automatic rebuild. */
export function cloneCubemapDesc(desc: CubemapDesc): CubemapDesc {
  return {
    id: desc.id,
    size: desc.size,
    format: desc.format,
    mips: desc.mips.map((mip) => {
      const f = mip.faces;
      const copy = (buf: Uint8Array | Uint16Array) =>
        buf instanceof Uint16Array ? new Uint16Array(buf) : new Uint8Array(buf);
      return {
        size: mip.size,
        faces: [copy(f[0]), copy(f[1]), copy(f[2]), copy(f[3]), copy(f[4]), copy(f[5])] as const,
      };
    }),
  };
}
