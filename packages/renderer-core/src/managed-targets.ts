import type { FramebufferHandle, ShadowMapHandle } from './handles';
import type { IRenderBackend } from './render-backend';

const SCENE_TARGET_ID = '__ure_scene_target__';
const SCENE_COPY_TARGET_ID = '__ure_scene_copy__';
const DISTORTION_TARGET_ID = '__ure_distortion_target__';
const SHADOW_MAP_ID = '__ure_dir_shadow__';
const LOCAL_SHADOW_MAP_ID = '__ure_local_shadow_atlas__';

/**
 * Manages lifecycle of internal shadow, scene HDR (optional MSAA), scene copy, and distortion
 * render targets owned by `RendererResourceTracker` (ADR-0019, ADR-0100).
 */
export class ManagedRenderTargets {
  public shadowMapHandle: ShadowMapHandle | null = null;
  public localShadowMapHandle: ShadowMapHandle | null = null;
  public sceneTargetHandle: FramebufferHandle | null = null;
  public sceneTargetColorAttachments = 1;
  public sceneTargetSampleCount: 1 | 4 = 1;
  public sceneCopyTargetHandle: FramebufferHandle | null = null;
  public sceneCopyHasDepthTexture = false;
  public sceneCopyHasColorMipmaps = false;
  public distortionTargetHandle: FramebufferHandle | null = null;

  public constructor(
    private readonly backend: IRenderBackend,
    private readonly onChanged: () => void,
  ) {}

  public get activeCount(): number {
    return (
      (this.shadowMapHandle ? 1 : 0) +
      (this.localShadowMapHandle ? 1 : 0) +
      (this.sceneTargetHandle ? 1 : 0) +
      (this.sceneCopyTargetHandle ? 1 : 0) +
      (this.distortionTargetHandle ? 1 : 0)
    );
  }

  public ensureShadowMap(resolution: number): ShadowMapHandle {
    const desired = Math.max(128, Math.round(resolution));
    if (this.shadowMapHandle && this.shadowMapHandle.resolution === desired) {
      return this.shadowMapHandle;
    }
    if (this.shadowMapHandle) {
      this.backend.destroyShadowMap(this.shadowMapHandle);
      this.shadowMapHandle = null;
    }
    try {
      this.shadowMapHandle = this.backend.createShadowMap(SHADOW_MAP_ID, desired);
    } finally {
      this.onChanged();
    }
    return this.shadowMapHandle;
  }

  public ensureLocalShadowMap(resolution: number): ShadowMapHandle {
    const desired = Math.max(128, Math.round(resolution));
    if (this.localShadowMapHandle && this.localShadowMapHandle.resolution === desired) {
      return this.localShadowMapHandle;
    }
    if (this.localShadowMapHandle) {
      this.backend.destroyShadowMap(this.localShadowMapHandle);
      this.localShadowMapHandle = null;
    }
    try {
      this.localShadowMapHandle = this.backend.createShadowMap(LOCAL_SHADOW_MAP_ID, desired);
    } finally {
      this.onChanged();
    }
    return this.localShadowMapHandle;
  }

  public ensureSceneTarget(
    width: number,
    height: number,
    colorAttachments: number = 1,
    sampleCount: 1 | 4 = 1,
  ): FramebufferHandle {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const attachments = Math.max(1, Math.min(2, Math.round(colorAttachments)));
    const samples: 1 | 4 = sampleCount >= 4 ? 4 : 1;
    if (
      this.sceneTargetHandle &&
      this.sceneTargetHandle.width === w &&
      this.sceneTargetHandle.height === h &&
      this.sceneTargetColorAttachments === attachments &&
      this.sceneTargetSampleCount === samples
    ) {
      return this.sceneTargetHandle;
    }
    if (this.sceneTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneTargetHandle);
      this.sceneTargetHandle = null;
    }
    try {
      this.sceneTargetHandle = this.backend.createFramebuffer({
        id: SCENE_TARGET_ID,
        width: w,
        height: h,
        colorAttachments: attachments,
        depthAttachment: true,
        depthTexture: true,
        sampleCount: samples,
      });
      this.sceneTargetColorAttachments = attachments;
      this.sceneTargetSampleCount = samples;
    } finally {
      this.onChanged();
    }
    return this.sceneTargetHandle;
  }

  public ensureSceneCopyTarget(
    width: number,
    height: number,
    withDepthTexture: boolean,
    withColorMipmaps: boolean = false,
  ): FramebufferHandle {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (
      this.sceneCopyTargetHandle &&
      this.sceneCopyTargetHandle.width === w &&
      this.sceneCopyTargetHandle.height === h &&
      this.sceneCopyHasDepthTexture === withDepthTexture &&
      this.sceneCopyHasColorMipmaps === withColorMipmaps
    ) {
      return this.sceneCopyTargetHandle;
    }
    if (this.sceneCopyTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneCopyTargetHandle);
      this.sceneCopyTargetHandle = null;
    }
    try {
      this.sceneCopyTargetHandle = this.backend.createFramebuffer({
        id: SCENE_COPY_TARGET_ID,
        width: w,
        height: h,
        colorAttachments: 1,
        depthAttachment: withDepthTexture,
        depthTexture: withDepthTexture,
        generateColorMipmaps: withColorMipmaps,
      });
      this.sceneCopyHasDepthTexture = withDepthTexture;
      this.sceneCopyHasColorMipmaps = withColorMipmaps;
    } finally {
      this.onChanged();
    }
    return this.sceneCopyTargetHandle;
  }

  public ensureDistortionTarget(width: number, height: number): FramebufferHandle {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (
      this.distortionTargetHandle &&
      this.distortionTargetHandle.width === w &&
      this.distortionTargetHandle.height === h
    ) {
      return this.distortionTargetHandle;
    }
    if (this.distortionTargetHandle) {
      this.backend.destroyFramebuffer(this.distortionTargetHandle);
      this.distortionTargetHandle = null;
    }
    try {
      this.distortionTargetHandle = this.backend.createFramebuffer({
        id: DISTORTION_TARGET_ID,
        width: w,
        height: h,
        colorAttachments: 2,
        depthAttachment: false,
      });
    } finally {
      this.onChanged();
    }
    return this.distortionTargetHandle;
  }

  public handleContextLost(): void {
    this.shadowMapHandle = null;
    this.localShadowMapHandle = null;
    this.sceneTargetHandle = null;
    this.sceneTargetColorAttachments = 1;
    this.sceneTargetSampleCount = 1;
    this.sceneCopyTargetHandle = null;
    this.sceneCopyHasDepthTexture = false;
    this.sceneCopyHasColorMipmaps = false;
    this.distortionTargetHandle = null;
  }

  public disposeAll(): void {
    if (this.shadowMapHandle) {
      this.backend.destroyShadowMap(this.shadowMapHandle);
      this.shadowMapHandle = null;
    }
    if (this.localShadowMapHandle) {
      this.backend.destroyShadowMap(this.localShadowMapHandle);
      this.localShadowMapHandle = null;
    }
    if (this.sceneTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneTargetHandle);
      this.sceneTargetHandle = null;
      this.sceneTargetSampleCount = 1;
    }
    if (this.sceneCopyTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneCopyTargetHandle);
      this.sceneCopyTargetHandle = null;
      this.sceneCopyHasDepthTexture = false;
      this.sceneCopyHasColorMipmaps = false;
    }
    if (this.distortionTargetHandle) {
      this.backend.destroyFramebuffer(this.distortionTargetHandle);
      this.distortionTargetHandle = null;
    }
  }
}
