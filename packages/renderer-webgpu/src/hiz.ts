import {
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuCommandEncoderLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

const shader = /* wgsl */ `
@group(0) @binding(0) var depth:texture_depth_2d;
@group(0) @binding(1) var previous:texture_2d<f32>;
@vertex fn vs_hiz(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return vec4f(uv*2.0-1.0,0,1);
}
@fragment fn fs_copy_depth(@builtin(position) p:vec4f)->@location(0) f32{
  return textureLoad(depth,vec2i(p.xy),0);
}
@fragment fn fs_min_depth(@builtin(position) p:vec4f)->@location(0) f32{
  let size=vec2i(textureDimensions(previous));
  let dst=vec2i(p.xy);
  // Match GL's bottom-left reduction grid. An odd extra row belongs at the top.
  let base=dst*2+vec2i(0,size.y%2);
  let start=vec2i(base.x,select(base.y,0,dst.y==0));
  let end=vec2i(select(base.x+2,size.x,dst.x==size.x/2-1),base.y+2);
  var d=1.0;
  for(var y=start.y;y<end.y;y++){
    for(var x=start.x;x<end.x;x++){
      d=min(d,textureLoad(previous,vec2i(x,y),0).r);
    }
  }
  return d;
}
`;

export const WGSL_HIZ_DEBUG = /* wgsl */ `
@fragment fn fs_hiz(input:Out)->@location(0) vec4f{
  let full=vec2i(textureDimensions(src,0));
  let pixel=vec2i(vec2f(input.clip.x,f32(full.y)-input.clip.y))*2+1;
  let tile=select(0,1,pixel.x>=full.x)+select(0,2,pixel.y<=full.y);
  let level=min(tile,i32(textureNumLevels(src))-1);
  let size=vec2i(textureDimensions(src,level));
  let coord=(pixel%full)*size/full;
  let d=textureLoad(src,vec2i(coord.x,size.y-1-coord.y),level).r;
  let n=max(u.depthInfo.x,0.001);
  let f=max(u.depthInfo.y,n+0.01);
  let linear=select(2.0*n*f/max(f+n-(2.0*d-1.0)*(f-n),0.0001),mix(n,f,d),u.depthInfo.z>0.5);
  let intensity=select(pow(1.0-saturate(log(1.0+linear*0.35)/log(1.0+f*0.35)),1.25),0.02,d>=0.9994);
  let tints=array<vec3f,4>(vec3f(0.75,0.96,1),vec3f(0.45,0.9,1),vec3f(0.35,0.72,1),vec3f(0.68,0.58,1));
  return vec4f(tints[tile]*intensity,1);
}
`;

interface Level {
  descriptor: Parameters<GpuCommandEncoderLike['beginRenderPass']>[0];
  group: object;
  pipeline: ReturnType<GpuDeviceLike['createRenderPipeline']>;
}

/** ADR-0042. Bind only the preceding mip so source and destination never overlap. */
export class HiZPyramid {
  private readonly copy;
  private readonly reduce;
  private texture: GpuTextureLike | null = null;
  private source: GpuTextureViewLike | null = null;
  private readonly levels: Level[] = [];
  constructor(private readonly device: GpuDeviceLike) {
    const module = device.createShaderModule({ label: 'ure.wgsl.hiz', code: shader });
    const create = (entryPoint: string) =>
      device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs_hiz', buffers: [] },
        fragment: { module, entryPoint, targets: [{ format: 'r32float' }] },
        primitive: { topology: 'triangle-list' },
      });
    this.copy = create('fs_copy_depth');
    this.reduce = create('fs_min_depth');
  }
  public count = 0;
  build(enc: GpuCommandEncoderLike, depth: GpuTextureViewLike, width: number, height: number) {
    if (this.texture?.width !== width || this.texture.height !== height) {
      this.release();
      this.count = 1 + Math.min(6, Math.floor(Math.log2(Math.min(width, height))));
      this.texture = this.device.createTexture({
        label: 'ure.hiz',
        size: { width, height },
        mipLevelCount: this.count,
        format: 'r32float',
        usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
      });
    }
    if (this.source !== depth) {
      this.source = depth;
      this.levels.length = 0;
      let previous = depth;
      for (let i = 0; i < this.count; i++) {
        const view = this.texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
        const pipeline = i === 0 ? this.copy : this.reduce;
        const group = this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: i === 0 ? 0 : 1, resource: previous }],
        });
        this.levels.push({
          descriptor: { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] },
          pipeline,
          group,
        });
        previous = view;
      }
    }
    for (const level of this.levels) {
      const pass = enc.beginRenderPass(level.descriptor);
      pass.setPipeline(level.pipeline);
      pass.setBindGroup(0, level.group);
      pass.draw(3);
      pass.end();
    }
    return this.texture;
  }
  release() {
    this.texture?.destroy();
    this.texture = null;
    this.count = 0;
    this.source = null;
    this.levels.length = 0;
  }
}
