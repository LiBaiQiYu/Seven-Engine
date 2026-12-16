import { GrassPass } from './grass-pass';
import { DecalPass } from './decal-pass';
import { packFoliageWind, WIND_FLOATS } from './foliage-wind';
import { WaterPass } from './water-pass';
import type { VertexStreams } from './vertex-streams';
import type {
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawPrimitiveCommand,
  DrawDecalsCommand,
  RenderPipelineState,
  TextureHandle,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuTextureViewLike,
  type GpuTextureLike,
  type GpuDeviceLike,
  type GpuBufferLike,
  type GpuShaderModuleLike,
  type GpuRenderPassEncoderLike,
} from './gpu-types';
import { MeshPipelines, type Pipeline } from './mesh-pipeline';
import { MeshTexture } from './mesh-texture';
import { color, put } from './uniform-helpers';
import { packOverlay } from './world-overlay';
import {
  FULL_MESH_FLOATS,
  OVERLAY_FLOATS,
  PARALLAX_FLOATS,
  SCATTER_FLOATS,
  DISSOLVE_FLOATS,
  MESH_FLOATS,
  TERRAIN_FLOATS,
  packLens,
  packMeshUniforms,
} from './mesh-uniforms';
import { ForwardLights } from './forward-lights';
import type { WebGpuResourceStore } from './webgpu-resources';

interface Slot {
  height: MeshTexture | null;
  probes: GpuTextureViewLike | null;
  scene: GpuTextureViewLike | null;
  shadow: GpuTextureViewLike;
  buffer: GpuBufferLike;
  pipeline: Pipeline;
  group: object;
  normal: MeshTexture | null;
  base: MeshTexture;
  mr: MeshTexture;
  ao: MeshTexture;
  emission: MeshTexture;
  overlay: MeshTexture | null;
}

export class MeshPass {
  private readonly pipelines: MeshPipelines;
  private readonly slots: Slot[] = [];
  private readonly withWind = new Float32Array(FULL_MESH_FLOATS);
  private readonly scratch = this.withWind.subarray(0, -WIND_FLOATS);
  private fallback: MeshTexture | null = null;
  private readonly lights: ForwardLights;
  private readonly depthSampler: object;
  private readonly sceneSampler: object;
  private readonly dummy: GpuTextureLike;
  private readonly dummyView: GpuTextureViewLike;
  private grass?: GrassPass;
  private lightsReady = false;
  private decals?: DecalPass;
  private water?: WaterPass;
  private cursor = 0;
  private format = '';
  private depth = false;
  public state: RenderPipelineState | null = null;
  public constructor(
    private readonly device: GpuDeviceLike,
    shader: GpuShaderModuleLike,
    private readonly store: WebGpuResourceStore,
    private readonly streams: VertexStreams,
  ) {
    this.depthSampler = device.createSampler({
      minFilter: 'nearest',
      magFilter: 'nearest',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.sceneSampler = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.lights = new ForwardLights(device);
    this.dummy = device.createTexture({
      label: 'ure.empty-shadow',
      size: { width: 1, height: 1 },
      format: 'depth24plus',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    this.dummyView = this.dummy.createView();
    this.pipelines = new MeshPipelines(device, shader);
  }
  private mrt = false;
  public setTarget(format: string, depth: boolean, mrt: boolean, reset: boolean) {
    this.mrt = mrt;
    if (reset) {
      this.grass?.begin();
      this.lightsReady = false;
      this.decals?.begin();
      this.water?.begin();
      this.cursor = 0;
    }
    this.format = format;
    this.depth = depth;
  }
  private texture(handle: TextureHandle | null): MeshTexture {
    const record = handle && this.store.textures.get(handle.id);
    if (record) return record;
    return (this.fallback ??= new MeshTexture(this.device, {
      id: 'ure.white',
      width: 1,
      height: 1,
      data: new Uint8Array([255, 255, 255, 255]),
    }));
  }
  private prepareLights(
    cmd: DrawInstancedGrassCommand | DrawPrimitiveCommand | DrawInstancedMeshCommand,
  ) {
    if (!this.lightsReady) {
      this.lights.upload(cmd);
      this.lightsReady = true;
    }
  }
  public drawGrass(pass: GpuRenderPassEncoderLike, cmd: DrawInstancedGrassCommand) {
    this.prepareLights(cmd);
    this.grass ??= new GrassPass(
      this.device,
      this.store,
      this.streams,
      this.pipelines,
      this.lights,
      this.texture(null),
      this.dummyView,
    );
    return this.grass.draw(pass, cmd, this.format, this.depth, this.mrt);
  }
  public drawDecals(pass: GpuRenderPassEncoderLike, cmd: DrawDecalsCommand) {
    const depth = this.store.framebuffers.get(cmd.sceneDepthCopy.id)?.depthView;
    if (!depth || !cmd.decals.length) return 0;
    this.decals ??= new DecalPass(this.device, this.store, this.texture(null));
    return this.decals.draw(pass, cmd, depth, this.format, this.depth, this.mrt);
  }
  public draw(
    pass: GpuRenderPassEncoderLike,
    command: DrawPrimitiveCommand | DrawInstancedMeshCommand,
  ): boolean {
    const batch = 'batch' in command ? command.batch : null;
    if (batch && batch.instanceCount <= 0) return false;
    const source = 'batch' in command ? command.batch : command;
    const mesh = source.mesh,
      primitiveIndex = source.primitiveIndex ?? 0;
    const pose = 'jointMatrices' in command ? command.jointMatrices : null;
    const m = source.material;
    const primitive = this.store.meshes.get(mesh.id)?.primitives[primitiveIndex];
    if (!primitive) return false;
    if (!primitive.layout)
      throw new Error(
        'WebGPU mesh pass requires float32 positions and optional float32 normals and UVs',
      );
    if (!('batch' in command) && !command.depthOnly && m.isWater && m.water) {
      this.water ??= new WaterPass(
        this.device,
        this.store,
        this.texture(null),
        this.dummyView,
        this.sceneSampler,
      );
      return this.water.draw(
        pass,
        command,
        m.water,
        primitive.layout.static,
        this.format,
        this.depth,
        this.state ?? m.getPipelineState(),
        this.mrt,
      );
    }
    const skin = pose && pose.length >= 16 ? primitive.skinBuffer : null;
    const layout = batch
      ? primitive.layout.instanced
      : skin
        ? primitive.layout.skinned
        : primitive.layout.static;
    const distortion = !('batch' in command) && m.isDistortion;
    const lens =
      !('batch' in command) && m.isRefractive && !('depthOnly' in command && command.depthOnly);
    const copy =
      lens && command.sceneColorCopy
        ? this.store.framebuffers.get(command.sceneColorCopy.id)
        : null;
    const scene = copy?.colorView ?? null;
    const sceneDepth =
      distortion && command.sceneDepthSource
        ? this.store.framebuffers.get(command.sceneDepthSource.id)?.depthView
        : lens && command.hasSceneDepthCopy
          ? copy?.depthView
          : null;
    const terrain =
      !lens && !distortion && m.shadingModel === 'pbr' && m.isTerrainSplat ? m.terrainSplat : null;
    const normal =
      !distortion &&
      !terrain &&
      (lens || 'batch' in command || m.shadingModel !== 'lit-basic') &&
      m.normalTexture
        ? (this.store.textures.get(m.normalTexture.id) ?? null)
        : null;
    const foliage = packFoliageWind(this.withWind, command.environment.wind, m.foliageWind);
    const pipeline = this.pipelines.resolve(
      layout,
      this.format,
      this.depth,
      this.state ?? m.getPipelineState(),
      'depthOnly' in command && !!command.depthOnly,
      !!terrain,
      !!normal && !lens,
      lens,
      distortion,
      this.mrt,
      foliage,
    );
    const optical = lens || distortion;
    const base = this.texture(distortion ? null : m.baseColorTexture),
      mr = optical ? base : this.texture(terrain ? terrain.weightMap : m.metallicRoughnessTexture),
      ao = optical ? base : this.texture(terrain ? terrain.albedoAtlas : m.occlusionTexture),
      emission = optical
        ? base
        : this.texture(terrain ? terrain.normalHeightAtlas : m.emissiveTexture);
    this.prepareLights(command);
    const map =
      !optical &&
      command.shadowMap &&
      command.lightViewProjection &&
      m.receiveShadow &&
      command.environment.shadows.enabled
        ? this.store.shadowMaps.get(command.shadowMap.id)
        : undefined;
    const shadow = optical ? (sceneDepth ?? this.dummyView) : (map?.view ?? this.dummyView);
    const ov = command.environment.worldOverlay;
    const overlay =
      (!distortion && ov.enabled && ov.texture && this.store.textures.get(ov.texture.id)) || null;
    const pom =
      !optical && !terrain && m.shadingModel === 'pbr' && (m.stylized?.triplanarScale ?? 0) <= 0.001
        ? m.parallax
        : null;
    const height =
      pom?.heightTexture && pom.scale > 0.0001
        ? (this.store.textures.get(pom.heightTexture.id) ?? null)
        : null;
    const probes = optical ? null : this.lights.probeView;
    let slot = this.slots[this.cursor];
    if (
      !slot ||
      slot.pipeline !== pipeline ||
      slot.probes !== probes ||
      slot.height !== height ||
      slot.scene !== scene ||
      slot.shadow !== shadow ||
      slot.normal !== normal ||
      slot.base !== base ||
      slot.mr !== mr ||
      slot.ao !== ao ||
      slot.overlay !== overlay ||
      slot.emission !== emission
    ) {
      const buffer =
        slot?.buffer ??
        this.device.createBuffer({
          size: this.withWind.byteLength,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        });
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: distortion
          ? [
              { binding: 0, resource: { buffer } },
              { binding: 10, resource: shadow },
              { binding: 13, resource: this.depthSampler },
            ]
          : lens
            ? [
                { binding: 0, resource: { buffer } },
                { binding: 1, resource: base.view },
                { binding: 2, resource: base.sampler },
                { binding: 3, resource: scene ?? base.view },
                { binding: 4, resource: this.sceneSampler },
                { binding: 10, resource: shadow },
                { binding: 11, resource: (normal ?? base).view },
                { binding: 12, resource: (normal ?? base).sampler },
                { binding: 14, resource: (overlay ?? base).view },
                { binding: 15, resource: (overlay ?? base).sampler },
              ]
            : [
                { binding: 0, resource: { buffer } },
                { binding: 1, resource: base.view },
                { binding: 2, resource: base.sampler },
                { binding: 3, resource: mr.view },
                { binding: 4, resource: mr.sampler },
                { binding: 5, resource: ao.view },
                { binding: 6, resource: ao.sampler },
                { binding: 7, resource: emission.view },
                { binding: 8, resource: emission.sampler },
                { binding: 9, resource: { buffer: this.lights.buffer } },
                { binding: 16, resource: probes ?? base.view },
                { binding: 14, resource: (overlay ?? base).view },
                { binding: 15, resource: (overlay ?? base).sampler },
                { binding: 10, resource: shadow },
                ...(terrain
                  ? []
                  : [
                      { binding: 17, resource: (height ?? base).view },
                      { binding: 18, resource: (height ?? base).sampler },
                    ]),
                ...(normal
                  ? [
                      { binding: 11, resource: normal.view },
                      { binding: 12, resource: normal.sampler },
                    ]
                  : []),
              ],
      });
      slot = {
        probes,
        height,
        buffer,
        pipeline,
        group,
        scene,
        shadow,
        normal,
        base,
        mr,
        ao,
        emission,
        overlay,
      };
      this.slots[this.cursor] = slot;
    }
    this.cursor++;
    packMeshUniforms(this.scratch, command, !!map, terrain);
    if (distortion) {
      const d = this.scratch;
      d.set(command.camera.viewMatrix.elements, 80);
      d[158] = command.viewportPhysicalWidth ?? 1;
      d[159] = command.viewportPhysicalHeight ?? 1;
      d[144] = m.distortionMode === 'heatwave' ? 2 : m.distortionMode === 'shockwave' ? 1 : 0;
      d[145] = m.distortionStrength;
      d[146] = m.distortionPhase;
      d[147] = m.distortionNoiseScale;
      d[148] = Number(!!sceneDepth);
      d[149] = m.distortionSwirl;
      d[150] = m.distortionHorizonRadius;
      color(d, 152, m.distortionRingColor, m.distortionRingIntensity);
    }
    if (lens) packLens(this.scratch, command, !!scene, !!sceneDepth, !!normal);
    // light.w is reset to zero by packMeshUniforms, so inactive overlays need no tail upload.
    if (overlay) {
      this.scratch[55] = 1;
      packOverlay(this.scratch, TERRAIN_FLOATS, ov, true);
    }
    if (pom && height) {
      const d = this.scratch;
      d[159] = m.stylized ? 3 : 2;
      put(d, OVERLAY_FLOATS, pom.uvScale, pom.scale, Math.trunc(pom.steps), pom.selfShadowStrength);
      put(
        d,
        OVERLAY_FLOATS + 4,
        pom.cavityStrength,
        pom.normalStrength,
        Number(pom.displaceBaseUv),
        0,
      );
    }
    const pbr = !optical && !terrain && m.shadingModel === 'pbr';
    const sss = pbr ? m.subsurface : null;
    let count = height
      ? PARALLAX_FLOATS
      : overlay
        ? OVERLAY_FLOATS
        : terrain || lens || (!distortion && this.scratch[159] === 1)
          ? TERRAIN_FLOATS
          : MESH_FLOATS;
    if (sss && sss.strength > 0.001) {
      this.scratch[159] = (this.scratch[159] ?? 0) | 4;
      color(this.scratch, PARALLAX_FLOATS, sss.color, sss.strength);
      put(this.scratch, PARALLAX_FLOATS + 4, sss.power, sss.distortion, 0, 0);
      count = SCATTER_FLOATS;
    }
    const dissolve = pbr ? m.dissolve : null;
    if (dissolve && dissolve.progress > 0.001) {
      this.scratch[159] = (this.scratch[159] ?? 0) | 8;
      color(this.scratch, SCATTER_FLOATS, dissolve.edgeColor, dissolve.edgeIntensity);
      put(
        this.scratch,
        SCATTER_FLOATS + 4,
        dissolve.progress,
        dissolve.noiseScale,
        dissolve.edgeWidth,
        0,
      );
      count = DISSOLVE_FLOATS;
    }
    const holo = pbr ? m.hologram : null;
    if (holo && holo.strength > 0.001) {
      this.scratch[159] = (this.scratch[159] ?? 0) | 16;
      color(this.scratch, DISSOLVE_FLOATS, holo.color, holo.strength);
      put(this.scratch, DISSOLVE_FLOATS + 4, holo.scanlineDensity, holo.phase, 0, 0);
      count = this.scratch.length;
    }
    if (foliage)
      this.device.queue.writeBuffer(slot.buffer, 0, this.withWind, 0, this.withWind.length);
    else this.device.queue.writeBuffer(slot.buffer, 0, this.scratch, 0, count);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, slot.group);
    if (batch) this.streams.bindInstances(pass, batch);
    else if (skin && pose) this.streams.bindSkin(pass, pipeline, skin, pose);
    return this.store.drawPrimitive(
      pass,
      mesh.id,
      primitiveIndex,
      batch?.instanceCount ?? 1,
      batch || skin ? 2 : 1,
    );
  }
  public dispose() {
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots.length = 0;
    this.lights.dispose();
    this.grass?.dispose();
    this.decals?.dispose();
    this.water?.dispose();
    this.dummy.destroy();
    this.fallback?.texture.destroy();
  }
}
