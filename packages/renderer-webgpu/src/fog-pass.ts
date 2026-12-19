import { MAX_LOCAL_FOG_VOLUMES, type PostProcessVolumetricInput } from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import { put, color, InverseVP } from './uniform-helpers';
import { WGSL_FOG } from './wgsl-fog';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
interface Stage {
  pipeline: Pipeline;
  group: object;
  descriptor: Parameters<GpuCommandEncoderLike['beginRenderPass']>[0];
}
interface Targets {
  src: GpuTextureLike;
  surface: GpuTextureLike | null;
  depth: GpuTextureViewLike;
  shadow: GpuTextureViewLike | null;
  mode: number;
  output: GpuTextureLike;
  textures: GpuTextureLike[];
  stages: Stage[];
}

const CONTACT_OFFSET = 140 + 16 * MAX_LOCAL_FOG_VOLUMES;

export class FogPass {
  private readonly inverse = new InverseVP();
  private readonly data = new Float32Array(CONTACT_OFFSET + 4);
  private readonly buffer;
  private readonly module;
  private readonly pipelines = new Map<string, Pipeline>();
  private targets: Targets | null = null;
  constructor(private readonly device: GpuDeviceLike) {
    this.module = device.createShaderModule({ label: 'ure.wgsl.fog', code: WGSL_FOG });
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private pipeline(entryPoint: string) {
    let p = this.pipelines.get(entryPoint);
    if (!p) {
      const module = this.module;
      p = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs_fog', buffers: [] },
        fragment: {
          module,
          entryPoint,
          targets: [{ format: entryPoint === 'fs_fog_depth' ? 'rg16float' : 'rgba16float' }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.pipelines.set(entryPoint, p);
    }
    return p;
  }
  private create(
    src: GpuTextureLike,
    surface: GpuTextureLike | null,
    depth: GpuTextureViewLike,
    shadow: GpuTextureViewLike | null,
    mode: number,
  ): Targets {
    const stages: Stage[] = [],
      textures: GpuTextureLike[] = [];
    const make = (full = false, format = 'rgba16float') => {
      const t = this.device.createTexture({
        size: {
          width: full ? src.width : Math.max(2, src.width >> 1),
          height: full ? src.height : Math.max(2, src.height >> 1),
        },
        format,
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      });
      textures.push(t);
      return t;
    };
    const stage = (
      entry: string,
      view: GpuTextureViewLike,
      bindings: Record<number, GpuTextureViewLike>,
    ) => {
      const pipeline = this.pipeline(entry);
      const entries: { binding: number; resource: object }[] = [
        { binding: 0, resource: { buffer: this.buffer } },
      ];
      for (const [key, resource] of Object.entries(bindings))
        entries.push({ binding: Number(key), resource });
      stages.push({
        pipeline,
        group: this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
        descriptor: { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] },
      });
    };
    const output = make(true);
    const scene = src.createView();
    const compose: Record<number, GpuTextureViewLike> = {
      1: depth,
      2: surface?.createView() ?? scene,
      3: scene,
    };
    if (mode > 0) {
      const half = make(false, 'rg16float').createView(),
        ping = make().createView();
      stage('fs_fog_depth', half, { 1: depth });
      stage('fs_march', ping, { 4: half, 5: shadow ?? depth });
      if (mode === 2) {
        const pong = make().createView();
        stage('fs_fog_x', pong, { 4: half, 6: ping });
        stage('fs_fog_y', ping, { 4: half, 6: pong });
      }
      compose[4] = half;
      compose[6] = ping;
    }
    stage(mode ? 'fs_fog_composite' : 'fs_contact', output.createView(), compose);
    return { src, surface, depth, shadow, mode, output, textures, stages };
  }
  private pack(input: PostProcessVolumetricInput, hasSurface: boolean, hasShadow: boolean) {
    const { camera, environment, config: c, csm, lightViewProjection } = input;
    const { sun, shadows } = environment;
    const d = this.data,
      eye = camera.worldPosition,
      dir = sun.direction;
    d.set(camera.viewProjectionMatrix.elements);
    this.inverse.write(d, 16, camera);
    put(
      d,
      32,
      camera.near,
      camera.far,
      Number(Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4),
      input.contactShadowLength,
    );
    put(
      d,
      36,
      dir.x,
      dir.y,
      dir.z,
      hasSurface && input.contactShadowsEnabled ? input.contactShadowIntensity : 0,
    );
    put(
      d,
      CONTACT_OFFSET,
      Math.max(0.1, input.contactShadowMaxDistance ?? 42.0),
      Math.max(1e-4, input.contactShadowThickness ?? 0.14),
      0,
      0,
    );
    if (!c.enabled) return;
    put(d, 40, eye.x, eye.y, eye.z, c.steps);
    color(d, 44, sun.color, sun.intensity);
    color(d, 48, c.fogColor, c.blurDepthTolerance);
    put(d, 52, c.density, c.baseHeight, c.heightFalloff, c.heightFloor);
    put(d, 56, c.maxDistance, c.farHazeDensity, c.sunScattering, c.ambientIntensity);
    put(d, 60, c.anisotropyForward, c.anisotropyBack, c.phaseClamp, c.nearBoost);
    let count = 0;
    for (const v of c.volumes) {
      if (!v.enabled) continue;
      const offset = 140 + count * 16;
      put(d, offset, v.center.x, v.center.y, v.center.z, Number(v.shape === 'sphere'));
      put(d, offset + 4, v.halfExtents.x, v.halfExtents.y, v.halfExtents.z, v.edgeSoftness);
      put(d, offset + 8, v.densityMultiplier, v.ambientScale, 0, 0);
      color(d, offset + 12, v.tint, 0);
      if (++count === MAX_LOCAL_FOG_VOLUMES) break;
    }
    let cascades = 0;
    if (hasShadow && shadows.enabled) {
      if (csm && csm.cascadeCount > 1) {
        cascades = csm.cascadeCount;
        const m = camera.viewMatrix.elements;
        put(d, 68, m[2] ?? 0, m[6] ?? 0, m[10] ?? 1, m[14] ?? 0);
        d.set(csm.splitDepths, 72);
        d.set(csm.matrices, 76);
      } else if (lightViewProjection) {
        cascades = 1;
        d.set(lightViewProjection.elements, 76);
      }
    }
    put(d, 64, cascades, shadows.bias, count, Number(c.debugView === 'volumetric-only'));
  }
  get count() {
    return this.targets?.stages.length ?? 0;
  }
  draw(
    enc: GpuCommandEncoderLike,
    src: GpuTextureLike,
    surface: GpuTextureLike | null,
    depth: GpuTextureViewLike,
    shadow: GpuTextureViewLike | null,
    input: PostProcessVolumetricInput,
  ) {
    const mode = input.config.enabled ? (input.config.steps > 0 ? 2 : 1) : 0;
    let t = this.targets;
    if (
      !t ||
      t.src !== src ||
      t.depth !== depth ||
      t.surface !== surface ||
      t.shadow !== shadow ||
      t.mode !== mode
    ) {
      this.release();
      t = this.targets = this.create(src, surface, depth, shadow, mode);
    }
    this.pack(input, !!surface, !!shadow);
    if (mode) {
      this.device.queue.writeBuffer(this.buffer, 0, this.data, 0, this.data.length);
    } else {
      this.device.queue.writeBuffer(this.buffer, 0, this.data, 0, 40);
      this.device.queue.writeBuffer(this.buffer, CONTACT_OFFSET * 4, this.data, CONTACT_OFFSET, 4);
    }
    for (const s of t.stages) {
      const pass = enc.beginRenderPass(s.descriptor);
      pass.setPipeline(s.pipeline);
      pass.setBindGroup(0, s.group);
      pass.draw(3);
      pass.end();
    }
    return t.output;
  }
  release() {
    if (!this.targets) return;
    for (const texture of this.targets.textures) texture.destroy();
    this.targets = null;
  }
  dispose() {
    this.release();
    this.buffer.destroy();
    this.pipelines.clear();
  }
}
