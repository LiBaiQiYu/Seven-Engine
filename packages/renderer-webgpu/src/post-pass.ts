import type { PassTimer } from './pass-timer';
import { WebGpuBloomPass } from './bloom-pass';
import { WebGpuMotionBlurPass } from './motion-blur-pass';
import { prewarmPostPass } from './post-prewarm';
import { TaaPass } from './taa-pass';
import { FogPass } from './fog-pass';
import { GtaoPass } from './gtao-pass';
import { SsrPass } from './ssr-pass';
import { HiZPyramid } from './hiz';
import { InverseVP } from './uniform-helpers';
import { packUnderwater } from './water-uniforms';
import {
  resolvePhysicalDofParams,
  toneMappingModeToInt,
  type PostProcessSsrInput,
  type PostProcessOverlayInput,
  type PostProcessVolumetricInput,
  type PostProcessTaaInput,
  type PostProcessUnderwaterInput,
  type PostProcessDistortionInput,
  type PostProcessConfig,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
  type GpuCommandEncoderLike,
} from './gpu-types';
import type { WebGpuResourceStore } from './webgpu-resources';
import { WGSL_POST, packPostGradeUniforms, packPostOverlayUniforms } from './wgsl-post';

interface Target {
  texture: GpuTextureLike;
  view: GpuTextureViewLike;
}
interface Stage {
  alternate?: Stage;
  pipeline: ReturnType<GpuDeviceLike['createRenderPipeline']>;
  group?: object;
  source?: GpuTextureLike;
  glow?: GpuTextureViewLike | undefined;
  a?: GpuTextureViewLike | undefined;
  b?: GpuTextureViewLike | undefined;
  c?: GpuTextureViewLike | undefined;
}
export class PostPass {
  private readonly stages = new Map<string, Stage>();
  private readonly inFlight = new Map<string, Promise<Stage['pipeline']>>();
  private readonly shader;
  private readonly sampler;
  private readonly data = new Float32Array(112);
  private hiz?: HiZPyramid;
  private temporal?: TaaPass;
  private fog?: FogPass;
  private gtao?: GtaoPass;
  private reflections?: SsrPass;
  private jitterIndex = 0;
  private readonly inverse = new InverseVP();
  private diagnostic: Target | null = null;
  private focused: Target | null = null;
  private submerged: Target | null = null;
  private readonly buffer;
  private warped: Target | null = null;
  private ldr: Target | null = null;
  private bloom?: WebGpuBloomPass;
  private motion?: WebGpuMotionBlurPass;

  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly format: string,
    private readonly store: WebGpuResourceStore,
    private readonly timer: PassTimer | null = null,
  ) {
    this.shader = device.createShaderModule({ label: 'ure.wgsl.post', code: WGSL_POST });
    this.sampler = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private target(
    old: Target | null,
    width: number,
    height: number,
    format: string,
    enabled: boolean,
  ) {
    if (enabled && old && old.texture.width === width && old.texture.height === height) return old;
    old?.texture.destroy();
    if (!enabled) return null;
    const texture = this.device.createTexture({
      size: { width, height },
      format,
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
    });
    return { texture, view: texture.createView() };
  }
  private stageDescriptor(entry: string, format: string) {
    const module = this.shader;
    return {
      layout: 'auto' as const,
      vertex: { module, entryPoint: 'vs_post', buffers: [] },
      fragment: { module, entryPoint: entry, targets: [{ format }] },
      primitive: { topology: 'triangle-list' as const },
    };
  }
  public prewarm(
    config: PostProcessConfig,
    taaEnabled: boolean,
    isStale: () => boolean,
    gtaoEnabled = false,
    hasDistortion = false,
  ): Promise<{ compiled: number; cached: number; failed: number }> {
    return prewarmPostPass({
      device: this.device,
      format: this.format,
      config,
      taaEnabled,
      gtaoEnabled,
      hasDistortion,
      isStale,
      stageDescriptor: (entry, format) => this.stageDescriptor(entry, format),
      getStage: (key) => this.stages.get(key)?.pipeline,
      setStage: (key, pipeline) => {
        this.stages.set(key, { pipeline });
      },
      getInFlight: (key) => this.inFlight.get(key),
      setInFlight: (key, task) => {
        this.inFlight.set(key, task);
      },
      clearInFlight: (key, task) => {
        if (this.inFlight.get(key) === task) this.inFlight.delete(key);
      },
      ensureBloom: () =>
        (this.bloom ??= new WebGpuBloomPass(this.device, this.sampler, this.shader)),
      ensureMotion: () =>
        (this.motion ??= new WebGpuMotionBlurPass(this.device, this.sampler, this.shader)),
      ensureGtao: () => (this.gtao ??= new GtaoPass(this.device, this.sampler)),
    });
  }
  private run(
    enc: GpuCommandEncoderLike,
    key: string,
    entry: string,
    format: string,
    src: GpuTextureLike,
    out: GpuTextureViewLike,
    glow?: GpuTextureViewLike,
    a?: GpuTextureViewLike,
    b?: GpuTextureViewLike,
    c?: GpuTextureViewLike,
  ) {
    let stage = this.stages.get(key);
    if (!stage) {
      stage = { pipeline: this.device.createRenderPipeline(this.stageDescriptor(entry, format)) };
      this.stages.set(key, stage);
    }
    if (this.temporal?.isSecond(src)) stage = stage.alternate ??= { pipeline: stage.pipeline };
    if (
      !stage.group ||
      stage.source !== src ||
      stage.glow !== glow ||
      stage.a !== a ||
      stage.b !== b ||
      stage.c !== c
    ) {
      const view = src.createView();
      const entries: { binding: number; resource: object }[] = [{ binding: 0, resource: view }];
      if (entry !== 'fs_hiz') entries.push({ binding: 1, resource: this.sampler });
      if (entry !== 'fs_fxaa' && entry !== 'fs_surface')
        entries.push({ binding: 2, resource: { buffer: this.buffer } });
      if ((entry === 'fs_underwater' || entry === 'fs_dof') && glow)
        entries.push({ binding: 6, resource: glow });
      if (entry === 'fs_warp' && glow && a)
        entries.push({ binding: 3, resource: glow }, { binding: 4, resource: a });
      if (entry === 'fs_composite')
        entries.push(
          { binding: 3, resource: glow ?? view },
          { binding: 4, resource: a ?? view },
          { binding: 5, resource: b ?? view },
          { binding: 7, resource: c ?? view },
        );
      stage.group = this.device.createBindGroup({
        layout: stage.pipeline.getBindGroupLayout(0),
        entries,
      });
      stage.source = src;
      stage.glow = glow;
      stage.a = a;
      stage.b = b;
      stage.c = c;
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: out, loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(stage.pipeline);
    pass.setBindGroup(0, stage.group);
    pass.draw(3);
    pass.end();
  }
  public draw(
    src: GpuTextureLike,
    output: GpuTextureViewLike,
    w: number,
    h: number,
    c: PostProcessConfig,
    distortion?: PostProcessDistortionInput | null,
    underwater?: PostProcessUnderwaterInput | null,
    depth?: GpuTextureViewLike | null,
    surface?: GpuTextureLike | null,
    ssr?: PostProcessSsrInput | null,
    volumetric?: PostProcessVolumetricInput | null,
    taa?: PostProcessTaaInput | null,
    overlay?: PostProcessOverlayInput | null,
    sharedEncoder?: GpuCommandEncoderLike | null,
  ) {
    const bloom = c.bloomEnabled && c.bloomIntensity > 1e-4;
    if (bloom) this.bloom ??= new WebGpuBloomPass(this.device, this.sampler, this.shader);
    else this.bloom?.release();
    const hdr = 'rgba16float',
      ldr = 'rgba8unorm';
    const activeTaa = !!depth && !!taa?.config.enabled;
    this.ldr = this.target(this.ldr, w, h, ldr, c.fxaaEnabled && !activeTaa);
    const a = c.lutTextureA ? this.store.textures.get(c.lutTextureA.id)?.view : undefined;
    const b = c.lutTextureB ? this.store.textures.get(c.lutTextureB.id)?.view : undefined;
    const d = this.data;
    d[0] = toneMappingModeToInt(c.toneMapping);
    d[1] = c.exposure;
    d[2] = c.gamma;
    d[3] = c.contrast;
    d[4] = c.saturation;
    d[5] = c.vignette;
    d[6] = c.temperature ?? 0;
    d[7] = c.tint ?? 0;
    d[8] = c.bloomThreshold;
    d[9] = bloom ? c.bloomIntensity : 0;
    d[10] = Math.max(0.5, c.bloomRadius);
    d[11] =
      activeTaa && taa && taa.config.debugView !== 'motion-vectors'
        ? taa.config.sharpenStrength
        : 0;
    d[12] = c.chromaticAberration ?? 0;
    d[13] = c.filmGrain ?? 0;
    d[14] = c.grainTime ?? 0;
    d[15] = h;
    d[16] = c.lutSize ?? 16;
    d[17] = a ? (c.lutIntensity ?? 1) : 0;
    d[19] = c.paperSketch ?? 0;
    d[18] = b ? (c.lutBlend ?? 0) : 0;
    const field = distortion && this.store.framebuffers.get(distortion.target.id);
    this.warped = this.target(this.warped, w, h, hdr, !!field);
    if (distortion) {
      const { ringColor, ringIntensity, chromatic } = distortion;
      d[20] = ringColor.r * ringIntensity;
      d[21] = ringColor.g * ringIntensity;
      d[22] = ringColor.b * ringIntensity;
      d[23] = chromatic;
    }
    this.submerged = this.target(this.submerged, w, h, hdr, !!underwater && !!depth);
    if (underwater && depth) packUnderwater(d, this.inverse, underwater);
    const mode = ssr?.config.enabled ? ssr.config.debugView : 'final';
    const trace =
      ssr?.config.enabled && depth && surface && (mode === 'final' || mode === 'ssr-only');
    const camera = mode === 'hiz-depth' && depth ? ssr?.camera : null;
    if (camera) {
      d[68] = camera.near;
      d[69] = camera.far;
      d[70] = Number(Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4);
    } else if (!trace || !ssr?.config.hiZEnabled) this.hiz?.release();
    if (!trace) this.reflections?.release();
    const lens =
      c.dofEnabled && depth ? (taa?.unjitteredCamera ?? volumetric?.camera ?? ssr?.camera) : null;
    this.focused = this.target(this.focused, w, h, hdr, !!lens);
    if (lens) {
      const dof = resolvePhysicalDofParams(c);
      d[72] = dof.focusDistance;
      d[73] = dof.focusRange;
      d[74] = dof.maxBlur;
      d[76] = lens.near;
      d[77] = lens.far;
      d[78] = Number(Math.abs((lens.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4);
    }
    const ovView = overlay ? this.store.framebuffers.get(overlay.target.id)?.colorView : undefined;
    packPostOverlayUniforms(d, 80, overlay, Boolean(ovView));
    packPostGradeUniforms(d, 96, c);
    this.device.queue.writeBuffer(this.buffer, 0, d);
    const enc =
      sharedEncoder ??
      this.timer?.wrap('post-pass', this.device.createCommandEncoder({ label: 'ure.post' })) ??
      this.device.createCommandEncoder({ label: 'ure.postprocess' });
    if (this.submerged && depth) {
      this.run(enc, 'underwater', 'fs_underwater', hdr, src, this.submerged.view, depth);
      src = this.submerged.texture;
    }
    const inputs = volumetric ?? ssr;
    const ao = inputs?.environment.gtao;
    const activeAo = ao?.enabled && depth && surface;
    if (activeAo && inputs && ao && depth && surface) {
      this.gtao ??= new GtaoPass(this.device, this.sampler);
      src = this.gtao.draw(
        enc,
        src,
        surface,
        depth,
        inputs.camera,
        ao,
        taa?.config.enabled ? taa.frameIndex % 16 : 0,
      );
    } else this.gtao?.release();
    const showSurface = mode === 'normals-roughness' && surface;
    this.diagnostic = this.target(this.diagnostic, w, h, hdr, !!showSurface || !!camera || !!trace);
    if (trace && depth && surface && ssr && this.diagnostic) {
      this.reflections ??= new SsrPass(this.device, this.sampler);
      let pyramid = null;
      if (ssr.config.hiZEnabled) {
        this.hiz ??= new HiZPyramid(this.device);
        pyramid = this.hiz.build(enc, depth, src.width, src.height);
      }
      this.reflections.draw(
        enc,
        src,
        surface,
        depth,
        pyramid,
        this.diagnostic.view,
        ssr,
        this.jitterIndex,
      );
      src = this.diagnostic.texture;
    } else if (camera && depth && this.diagnostic) {
      this.hiz ??= new HiZPyramid(this.device);
      const pyramid = this.hiz.build(enc, depth, src.width, src.height);
      this.run(enc, 'hiz', 'fs_hiz', hdr, pyramid, this.diagnostic.view);
      src = this.diagnostic.texture;
    } else if (showSurface && this.diagnostic) {
      this.run(enc, 'surface', 'fs_surface', hdr, surface, this.diagnostic.view);
      src = this.diagnostic.texture;
    }
    if (ssr?.config.enabled && depth && surface) this.jitterIndex = (this.jitterIndex + 1) % 16;
    if (this.warped && field?.surfaceView) {
      this.run(
        enc,
        'warp',
        'fs_warp',
        hdr,
        src,
        this.warped.view,
        field.colorView,
        field.surfaceView,
      );
      src = this.warped.texture;
    }
    if (
      volumetric &&
      depth &&
      (volumetric.config.enabled || (volumetric.contactShadowsEnabled && surface))
    ) {
      this.fog ??= new FogPass(this.device);
      const map = volumetric.shadowMap;
      const shadow =
        map && volumetric.config.enabled ? this.store.shadowMaps.get(map.id)?.view : null;
      src = this.fog.draw(enc, src, surface ?? null, depth, shadow ?? null, volumetric);
    } else this.fog?.release();
    if (activeTaa && taa && depth) {
      this.temporal ??= new TaaPass(this.device, this.sampler);
      src = this.temporal.draw(enc, src, depth, taa);
    } else this.temporal?.release();
    if (this.focused && depth) {
      this.run(enc, 'dof', 'fs_dof', hdr, src, this.focused.view, depth);
      src = this.focused.texture;
    }
    let motionPass = 0;
    const motionPrev =
      (c.motionBlur ?? 0) > 0.001 && depth && taa?.hasPreviousCamera
        ? taa.previousViewProjectionMatrix
        : undefined;
    if (motionPrev && depth && taa) {
      this.motion ??= new WebGpuMotionBlurPass(this.device, this.sampler, this.shader);
      const moved = this.motion.draw(enc, src, depth, w, h, taa.unjitteredCamera, motionPrev, c);
      if (moved) {
        src = moved;
        motionPass = 1;
      }
    } else this.motion?.release();
    let bloomView: GpuTextureViewLike | undefined;
    let bloomPasses = 0;
    if (bloom && this.bloom) {
      const out = this.bloom.draw(enc, src, w, h, c);
      if (out) {
        bloomView = out.view;
        bloomPasses = out.passes;
      }
    }
    this.run(
      enc,
      this.ldr ? 'ldr' : 'screen',
      'fs_composite',
      this.ldr ? ldr : this.format,
      src,
      this.ldr?.view ?? output,
      bloomView,
      a,
      b,
      ovView,
    );
    if (this.ldr) this.run(enc, 'fxaa', 'fs_fxaa', this.format, this.ldr.texture, output);
    if (!sharedEncoder) this.device.queue.submit([enc.finish()]);
    return (
      1 +
      (this.hiz?.count ?? 0) +
      (this.fog?.count ?? 0) +
      Number(activeTaa) +
      Number(!!this.focused) +
      (activeAo ? 4 : 0) +
      (trace ? 4 : 0) +
      Number(!!this.diagnostic) +
      Number(!!this.submerged) +
      Number(!!field) +
      motionPass +
      bloomPasses +
      (this.ldr ? 1 : 0)
    );
  }
  public dispose() {
    this.temporal?.dispose();
    this.fog?.dispose();
    this.gtao?.dispose();
    this.reflections?.dispose();
    this.hiz?.release();
    this.bloom?.dispose();
    this.motion?.dispose();
    this.diagnostic?.texture.destroy();
    this.focused?.texture.destroy();
    this.submerged?.texture.destroy();
    this.warped?.texture.destroy();
    this.ldr?.texture.destroy();
    this.buffer.destroy();
    this.stages.clear();
  }
}
