import { GrassPass } from './grass-pass';
import { DecalPass } from './decal-pass';
import type {
  DrawDecalsCommand,
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawPrimitiveCommand,
  RenderPipelineState,
  TextureHandle,
} from '@ure/renderer-core/contract';
import { packClippingPlanes } from '@ure/renderer-core/material';
import { getFeatherParams, packFeatherUniforms } from '@ure/renderer-core/experimental';
import { packFoliageWind } from './foliage-wind';
import { packShaderExtUniforms } from './shader-ext-wgsl';
import { WaterPass } from './water-pass';
import type { VertexStreams } from './vertex-streams';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuTextureViewLike,
  type GpuTextureLike,
  type GpuDeviceLike,
  type GpuShaderModuleLike,
  type GpuRenderPassEncoderLike,
} from './gpu-types';
import { MeshPipelines } from './mesh-pipeline';
import {
  type MeshCubemap,
  type MeshPassSlot,
  buildMeshBindGroupEntries,
  createFallbackCubemap,
  meshSlotMatches,
} from './mesh-cubemap';
import { MeshTexture } from './mesh-texture';
import { type MeshTexture3D, createFallbackTexture3D } from './texture3d';
import { packMeshPassUniforms } from './mesh-pass-pack';
import {
  CLIP_FULL_MESH_FLOATS,
  CLIP_OFFSET_FLOATS,
  EXT_FULL_MESH_FLOATS,
  EXT_OFFSET_FLOATS,
  FEATHER_OFFSET_FLOATS,
  FULL_MESH_FLOATS,
  WIND_OFFSET_FLOATS,
} from './mesh-uniforms';
import { ForwardLights } from './forward-lights';
import type { WebGpuResourceStore } from './webgpu-resources';

export class MeshPass {
  public readonly pipelines: MeshPipelines;
  private readonly slots: MeshPassSlot[] = [];
  private readonly withWind = new Float32Array(CLIP_FULL_MESH_FLOATS);
  private readonly zeroClipMeta = new Float32Array(4);
  private readonly windScratch = this.withWind.subarray(WIND_OFFSET_FLOATS, FEATHER_OFFSET_FLOATS);
  private readonly scratch = this.withWind.subarray(0, WIND_OFFSET_FLOATS);
  private readonly legacyWithWind = this.withWind.subarray(0, FEATHER_OFFSET_FLOATS);
  private fallback: MeshTexture | null = null;
  private fallbackCube: MeshCubemap | null = null;
  private fallbackTex3d: MeshTexture3D | null = null;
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
  private samples: 1 | 4 = 1;
  public setTarget(
    format: string,
    depth: boolean,
    mrt: boolean,
    reset: boolean,
    samples: 1 | 4 = 1,
  ) {
    this.mrt = mrt;
    this.samples = samples;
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
      const ls = 'localShadows' in cmd ? cmd.localShadows : null;
      this.lights.upload(cmd, ls);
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
    return this.grass.draw(pass, cmd, this.format, this.depth, this.mrt, this.samples);
  }
  public drawDecals(pass: GpuRenderPassEncoderLike, cmd: DrawDecalsCommand) {
    const depth = this.store.framebuffers.get(cmd.sceneDepthCopy.id)?.depthView;
    if (!depth || !cmd.decals.length) return 0;
    this.decals ??= new DecalPass(this.device, this.store, this.texture(null));
    return this.decals.draw(pass, cmd, depth, this.format, this.depth, this.mrt, this.samples);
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
      this.prepareLights(command);
      this.water ??= new WaterPass(
        this.device,
        this.store,
        this.texture(null),
        this.dummyView,
        this.sceneSampler,
        this.lights,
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
        this.samples,
      );
    }
    const hasInstEmissive = Boolean(
      batch && batch.emissiveData && batch.emissiveData.length >= batch.instanceCount * 4,
    );
    const vatTex =
      batch?.vatTexture &&
      batch.animData &&
      batch.animData.length >= batch.instanceCount * 4 &&
      primitive.skinBuffer
        ? (this.store.textures.get(batch.vatTexture.id) ?? null)
        : null;
    const skin = pose && pose.length >= 16 ? primitive.skinBuffer : null;
    const featherParams = !batch ? getFeatherParams(m) : null;
    const featherMaterial = featherParams !== null;
    const layout = featherMaterial
      ? skin
        ? primitive.layout.featherSkinned
        : primitive.layout.feather
      : vatTex
        ? primitive.layout.instancedVat
        : batch
          ? hasInstEmissive
            ? primitive.layout.instancedEmissive
            : primitive.layout.instanced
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
    const foliage =
      !featherMaterial &&
      packFoliageWind(this.windScratch, command.environment.wind, m.foliageWind);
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
      this.samples,
      m.shaderExtension,
    );
    const optical = lens || distortion;
    const base = this.texture(distortion ? null : m.baseColorTexture),
      mr = optical ? base : this.texture(terrain ? terrain.weightMap : m.metallicRoughnessTexture),
      ao = optical ? base : this.texture(terrain ? terrain.albedoAtlas : m.occlusionTexture),
      alpha = optical ? base : this.texture(m.alphaMap),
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
    const lsMap =
      !optical && !('batch' in command) && command.localShadowMap && m.receiveShadow
        ? this.store.shadowMaps.get(command.localShadowMap.id)
        : undefined;
    const localShadow = lsMap?.view ?? this.dummyView;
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
    const amb = command.environment.ambient;
    const envCube = !optical
      ? ((amb.envMap ? this.store.cubemaps.get(amb.envMap.id) : null) ??
        (this.fallbackCube ??= createFallbackCubemap(this.device)))
      : null;
    const brdf = !optical
      ? ((amb.brdfLut ? this.store.textures.get(amb.brdfLut.id) : null) ?? base)
      : null;
    const voxHandle = !optical ? (command.environment.iblShadows?.voxelTexture ?? null) : null;
    const voxelTex = !optical
      ? ((voxHandle ? this.store.textures3d.get(voxHandle.id) : null) ??
        (this.fallbackTex3d ??= createFallbackTexture3D(this.device)))
      : null;
    let slot = this.slots[this.cursor];
    const key = {
      pipeline,
      probes,
      height,
      scene,
      shadow,
      localShadow,
      normal,
      base,
      mr,
      ao,
      overlay,
      emission,
      alpha,
      envCube,
      brdf,
      voxelTex,
    };
    if (!slot || !meshSlotMatches(slot, key)) {
      const boundVoxel = voxelTex ?? (this.fallbackTex3d ??= createFallbackTexture3D(this.device));
      const buffer =
        slot?.buffer ??
        this.device.createBuffer({
          size: this.withWind.byteLength,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        });
      const boundCube = envCube ?? (this.fallbackCube ??= createFallbackCubemap(this.device));
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: buildMeshBindGroupEntries({
          buffer,
          distortion,
          lens,
          terrain: Boolean(terrain),
          feather: featherMaterial,
          depthSampler: this.depthSampler,
          sceneSampler: this.sceneSampler,
          scene,
          shadow,
          localShadow,
          base,
          mr,
          ao,
          emission,
          alpha,
          normal,
          overlay,
          height,
          probes,
          lightsBuffer: this.lights.buffer,
          cube: boundCube,
          brdfView: (brdf ?? base).view,
          voxelTex: boundVoxel,
        }),
      });
      slot = { ...key, buffer, group, hasClip: false };
      this.slots[this.cursor] = slot;
    }
    this.cursor++;
    const count = packMeshPassUniforms({
      scratch: this.scratch,
      command,
      hasShadowMap: !!map,
      terrain,
      distortion,
      lens,
      optical,
      scene,
      sceneDepth: sceneDepth ?? null,
      normal,
      overlay,
      pom,
      height,
      base,
      emission,
      fallback: this.fallback,
    });
    const hasClip = Boolean(m.clippingPlanes && m.clippingPlanes.length > 0);
    if (!hasClip && slot.hasClip) {
      this.device.queue.writeBuffer(slot.buffer, CLIP_OFFSET_FLOATS * 4, this.zeroClipMeta, 0, 4);
      slot.hasClip = false;
    }
    if (hasClip || m.shaderExtension || featherParams) {
      if (!foliage) {
        for (let i = WIND_OFFSET_FLOATS; i < FEATHER_OFFSET_FLOATS; i++) this.withWind[i] = 0;
      }
      if (featherParams) {
        packFeatherUniforms(this.withWind, FEATHER_OFFSET_FLOATS, featherParams);
      }
      if (hasClip || m.shaderExtension) {
        packShaderExtUniforms(this.withWind, EXT_OFFSET_FLOATS, m.shaderExtension);
      }
      if (hasClip) {
        packClippingPlanes(this.withWind, CLIP_OFFSET_FLOATS, m.clippingPlanes);
        slot.hasClip = true;
      }
      const uploadLen = hasClip
        ? CLIP_FULL_MESH_FLOATS
        : m.shaderExtension
          ? EXT_FULL_MESH_FLOATS
          : FULL_MESH_FLOATS;
      this.device.queue.writeBuffer(slot.buffer, 0, this.withWind, 0, uploadLen);
    } else if (foliage) {
      this.device.queue.writeBuffer(slot.buffer, 0, this.legacyWithWind, 0, FEATHER_OFFSET_FLOATS);
    } else {
      this.device.queue.writeBuffer(slot.buffer, 0, this.scratch, 0, count);
    }
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, slot.group);
    if (vatTex && batch && primitive.skinBuffer) {
      this.streams.bindVatInstances(pass, pipeline, batch, primitive.skinBuffer, vatTex.view);
    } else if (batch) this.streams.bindInstances(pass, batch, hasInstEmissive);
    else if (skin && pose) this.streams.bindSkin(pass, pipeline, skin, pose);
    return this.store.drawPrimitive(
      pass,
      mesh.id,
      primitiveIndex,
      batch?.instanceCount ?? 1,
      vatTex ? 4 : hasInstEmissive ? 3 : batch || skin ? 2 : 1,
    );
  }
  public dispose() {
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots.length = 0;
    this.pipelines.clearExtensions();
    for (const sub of [this.lights, this.grass, this.decals, this.water]) sub?.dispose();
    this.dummy.destroy();
    this.fallback?.texture.destroy();
    this.fallbackCube?.texture.destroy();
    this.fallbackTex3d?.texture.destroy();
  }
}
