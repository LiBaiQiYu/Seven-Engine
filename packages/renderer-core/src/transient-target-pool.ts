import type {
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  ShadowMapHandle,
  TextureDesc,
} from './handles';
import type { IRenderBackend } from './render-backend';

/**
 * Spec-keyed transient offscreen framebuffer descriptor used by `TransientRenderTargetPool` (ADR-0019).
 */
export interface TransientTargetSpec {
  readonly width: number;
  readonly height: number;
  readonly colorAttachments?: number | undefined;
  readonly depthAttachment?: boolean | undefined;
  readonly depthTexture?: boolean | undefined;
  readonly generateColorMipmaps?: boolean | undefined;
  /** Optional MSAA sample count (`1` default, `4` for multisampled targets, ADR-0100). */
  readonly sampleCount?: 1 | 4 | undefined;
  /** Optional debug label prefix (does not affect pooling bucket compatibility). */
  readonly label?: string | undefined;
}

export interface TransientPoolStats {
  readonly activeTargets: number;
  readonly pooledTargets: number;
  readonly totalTargets: number;
  readonly poolHits: number;
  readonly poolMisses: number;
  readonly evictions: number;
  readonly estimatedMemoryBytes: number;
}

interface PooledTargetEntry {
  readonly key: string;
  readonly desc: FramebufferDesc;
  readonly handle: FramebufferHandle;
  readonly estimatedBytes: number;
  inUse: boolean;
  lastUsedFrame: number;
}

function makeTargetKey(spec: TransientTargetSpec): string {
  const w = Math.max(1, Math.round(spec.width));
  const h = Math.max(1, Math.round(spec.height));
  const colors = Math.max(1, Math.round(spec.colorAttachments ?? 1));
  const depth = spec.depthAttachment !== false ? 1 : 0;
  const depthTex = spec.depthTexture ? 1 : 0;
  const mips = spec.generateColorMipmaps ? 1 : 0;
  const samples = (spec.sampleCount ?? 1) >= 4 ? 4 : 1;
  return `${w}x${h}:c${colors}:d${depth}:dt${depthTex}:m${mips}:s${samples}`;
}

function estimateTargetBytes(desc: FramebufferDesc): number {
  const colors = Math.max(1, desc.colorAttachments ?? 1);
  const mipFactor = desc.generateColorMipmaps ? 1.334 : 1.0;
  const samples = (desc.sampleCount ?? 1) >= 4 ? 4 : 1;
  const sampleFactor = samples > 1 ? samples + 1 : 1;
  // Estimate RGBA16F HDR color attachments (8 Bpp) + optional DEPTH24 (4 Bpp)
  const colorBytes = Math.round(desc.width * desc.height * colors * 8 * mipFactor * sampleFactor);
  const depthBytes =
    desc.depthAttachment !== false ? desc.width * desc.height * 4 * sampleFactor : 0;
  return colorBytes + depthBytes;
}

/**
 * Backend-agnostic transient render-target pool with idle-frame TTL eviction (ADR-0019).
 * Reuses matching offscreen framebuffers across passes and frames, preventing mobile VRAM spikes
 * when viewports resize or screen-space effects toggle dynamically.
 */
export class TransientRenderTargetPool {
  private readonly entries: PooledTargetEntry[] = [];
  private readonly maxIdleFrames: number;
  private frameIndex = 0;
  private nextId = 1;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  public constructor(
    private readonly backend: IRenderBackend,
    maxIdleFrames: number = 60,
  ) {
    this.maxIdleFrames = Math.max(1, Math.floor(maxIdleFrames));
  }

  /** Advance frame counter and mark all pooled entries available for the new frame. */
  public beginFrame(): void {
    this.frameIndex++;
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (entry) entry.inUse = false;
    }
  }

  /** Acquire a framebuffer matching `spec`, reusing an idle pooled target when available. */
  public acquire(spec: TransientTargetSpec): FramebufferHandle {
    const w = Math.max(1, Math.round(spec.width));
    const h = Math.max(1, Math.round(spec.height));
    const key = makeTargetKey(spec);

    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (entry && !entry.inUse && entry.key === key) {
        entry.inUse = true;
        entry.lastUsedFrame = this.frameIndex;
        this.hits++;
        return entry.handle;
      }
    }

    const prefix = spec.label ?? 'transient';
    const desc: FramebufferDesc = {
      id: `__ure_pool_${prefix}_${this.nextId++}__`,
      width: w,
      height: h,
      colorAttachments: Math.max(1, Math.round(spec.colorAttachments ?? 1)),
      depthAttachment: spec.depthAttachment ?? false,
      depthTexture: spec.depthTexture ?? false,
      generateColorMipmaps: spec.generateColorMipmaps ?? false,
      sampleCount: (spec.sampleCount ?? 1) >= 4 ? 4 : 1,
    };
    const handle = this.backend.createFramebuffer(desc);
    const entry: PooledTargetEntry = {
      key,
      desc,
      handle,
      estimatedBytes: estimateTargetBytes(desc),
      inUse: true,
      lastUsedFrame: this.frameIndex,
    };
    this.entries.push(entry);
    this.misses++;
    return handle;
  }

  /** Return a transient target to the pool early within the same frame so later passes can alias it. */
  public release(handle: FramebufferHandle): void {
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (entry && entry.handle.id === handle.id) {
        entry.inUse = false;
        return;
      }
    }
  }

  /** Evict targets that have not been acquired for more than `maxIdleFrames` consecutive frames. */
  public endFrame(): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (!entry || entry.inUse) continue;
      if (this.frameIndex - entry.lastUsedFrame > this.maxIdleFrames) {
        this.backend.destroyFramebuffer(entry.handle);
        this.entries.splice(i, 1);
        this.evictions++;
      }
    }
  }

  /** Clear pool metadata without issuing GPU deletes (called on `webglcontextlost`). */
  public handleContextLost(): void {
    this.entries.length = 0;
  }

  /** Destroy every pooled GPU framebuffer and reset counters. */
  public disposeAll(): void {
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (entry) this.backend.destroyFramebuffer(entry.handle);
    }
    this.entries.length = 0;
  }

  public getStats(): TransientPoolStats {
    let active = 0;
    let bytes = 0;
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (!entry) continue;
      if (entry.inUse) active++;
      bytes += entry.estimatedBytes;
    }
    return {
      activeTargets: active,
      pooledTargets: this.entries.length - active,
      totalTargets: this.entries.length,
      poolHits: this.hits,
      poolMisses: this.misses,
      evictions: this.evictions,
      estimatedMemoryBytes: bytes,
    };
  }
}

/** Pure GPU geometry + texture/render-target VRAM estimator shared by `RendererResourceTracker`. */
export function computeTrackerMemoryBytes(
  meshes: Iterable<GpuMeshDesc>,
  textures: Iterable<TextureDesc>,
  framebuffers: Iterable<FramebufferDesc>,
  shadowMap: ShadowMapHandle | null,
  sceneTarget: FramebufferHandle | null,
  sceneColorAttachments: number,
  sceneCopy: FramebufferHandle | null,
  sceneCopyHasDepth: boolean,
  sceneCopyHasMipmaps: boolean,
  distortionTarget: FramebufferHandle | null,
  poolBytes: number,
  sceneTargetSampleCount: number = 1,
): { readonly geometryBytes: number; readonly textureBytes: number } {
  let geometryBytes = 0;
  for (const desc of meshes) {
    for (const p of desc.primitives) {
      geometryBytes += p.vertexData.byteLength;
      if (p.indices) geometryBytes += p.indices.byteLength;
      if (p.skinVertexData) geometryBytes += p.skinVertexData.byteLength;
    }
  }
  let textureBytes = poolBytes;
  for (const desc of textures) {
    const bpp = desc.format === 'rgb8' ? 3 : desc.format === 'rgba16f' ? 8 : 4;
    textureBytes += Math.round(desc.width * desc.height * bpp * (desc.generateMipmaps ? 1.33 : 1));
  }
  for (const desc of framebuffers) {
    const colorCount = desc.colorAttachments ?? 1;
    textureBytes += desc.width * desc.height * (colorCount * 4 + (desc.depthAttachment ? 4 : 0));
  }
  if (shadowMap) textureBytes += shadowMap.resolution * shadowMap.resolution * 4;
  if (sceneTarget) {
    const sampleFactor = sceneTargetSampleCount > 1 ? sceneTargetSampleCount + 1 : 1;
    textureBytes +=
      sceneTarget.width * sceneTarget.height * (sceneColorAttachments * 8 + 4) * sampleFactor;
  }
  if (sceneCopy) {
    const colorBpp = sceneCopyHasMipmaps ? 10.67 : 8;
    textureBytes += Math.round(
      sceneCopy.width * sceneCopy.height * (sceneCopyHasDepth ? colorBpp + 4 : colorBpp),
    );
  }
  if (distortionTarget) textureBytes += distortionTarget.width * distortionTarget.height * 16;
  return { geometryBytes, textureBytes };
}
