import {
  MAX_EXTRA_DIRECTIONAL_LIGHTS,
  MAX_FORWARD_LIGHTS as limit,
  MAX_LOCAL_SHADOW_TILES,
  type DrawPrimitiveCommand,
  type LocalShadowFrameData,
  type PointLightData,
  type SpotLightData,
} from '@ure/renderer-core';
import { ProbeAtlas } from './probe-atlas';
import { GPU_BUFFER_USAGE, type GpuDeviceLike, type GpuTextureViewLike } from './gpu-types';

// Same four vec4 arrays as the WebGL2 LightsBlock (ADR-0026).
export class ForwardLights {
  private readonly data = new Float32Array(
    4 +
      16 * limit +
      12 +
      40 +
      4 +
      MAX_EXTRA_DIRECTIONAL_LIGHTS * 8 +
      4 +
      MAX_LOCAL_SHADOW_TILES * 16 +
      12,
  );
  private readonly atlas: ProbeAtlas;
  public probeView: GpuTextureViewLike | null = null;
  public dispose() {
    this.buffer.destroy();
    this.atlas.dispose();
  }
  private readonly scores = new Float64Array(limit);
  private readonly selected: (PointLightData | SpotLightData)[] = [];
  public readonly buffer;
  public constructor(private readonly device: GpuDeviceLike) {
    this.atlas = new ProbeAtlas(device);
    this.buffer = device.createBuffer({
      label: 'ure.forward-lights',
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  public upload(
    { camera, environment }: Pick<DrawPrimitiveCommand, 'camera' | 'environment'>,
    localShadows?: LocalShadowFrameData | null,
  ) {
    const points = environment.pointLights,
      spots = environment.spotLights;
    const total = points.length + spots.length,
      eye = camera.worldPosition;
    let count = 0;
    for (let i = 0; i < total; i++) {
      const light = i < points.length ? points[i] : spots[i - points.length];
      if (!light || light.enabled === false || light.intensity <= 0) continue;
      let index = count;
      if (total > limit) {
        const x = light.position.x - eye.x,
          y = light.position.y - eye.y,
          z = light.position.z - eye.z;
        const score = (light.intensity * light.range) / (x * x + y * y + z * z + 4);
        while (index > 0 && score > (this.scores[index - 1] ?? 0)) {
          const previous = this.selected[index - 1];
          if (index < limit && previous) {
            this.selected[index] = previous;
            this.scores[index] = this.scores[index - 1] ?? 0;
          }
          index--;
        }
        if (index === limit) continue;
        this.scores[index] = score;
      }
      this.selected[index] = light;
      if (count < limit) count++;
    }
    const data = this.data;
    data[0] = count;
    // The remaining lanes carry the same moving cloud field for every receiver.
    const sky = environment.sky;
    data[1] = sky.cloudsEnabled ? (sky.cloudShadowStrength ?? 0) : 0;
    data[2] = sky.cloudCoverage ?? 0.48;
    data[3] = (sky.cloudTime ?? 0) * (sky.cloudSpeed ?? 0.45);
    const slotMap = localShadows?.slotMap ?? null;
    for (let i = 0; i < count; i++) {
      const light = this.selected[i];
      if (!light) continue;
      const { position: p, color: c } = light;
      let o = 4 + i * 4;
      data[o] = p.x;
      data[o + 1] = p.y;
      data[o + 2] = p.z;
      data[o + 3] = Math.max(light.range, 0.1);
      o += limit * 4;
      data[o] = c.r;
      data[o + 1] = c.g;
      data[o + 2] = c.b;
      data[o + 3] = light.intensity;
      o += limit * 4;
      const slot = slotMap?.get(light) ?? -1;
      if ('direction' in light) {
        const d = light.direction,
          len = Math.hypot(d.x, d.y, d.z);
        data[o] = len > 1e-5 ? d.x / len : 0;
        data[o + 1] = len > 1e-5 ? d.y / len : -1;
        data[o + 2] = len > 1e-5 ? d.z / len : 0;
        data[o + 3] = Math.cos(light.outerConeAngle);
        data[o + limit * 4] = Math.cos(light.innerConeAngle);
        data[o + limit * 4 + 1] = slot;
        data[o + limit * 4 + 2] = light.shadowBias ?? 0.0025;
        data[o + limit * 4 + 3] = 0;
      } else {
        data[o + 3] = -2;
        data[o + limit * 4 + 1] = slot;
        data[o + limit * 4 + 2] = light.shadowBias ?? 0.004;
        data[o + limit * 4 + 3] = 1;
      }
    }
    this.probeView = this.atlas.sync(environment.gi, data, 4 + 16 * limit);
    const iblOff = 4 + 16 * limit + 12;
    const amb = environment.ambient;
    const hasEnv = Boolean(amb.envMap && amb.brdfLut);
    data[iblOff] = hasEnv ? 1 : 0;
    data[iblOff + 1] = amb.envMap ? Math.max(0, amb.envMap.mipLevels - 1) : 0;
    data[iblOff + 2] = amb.envRotation ?? 0;
    data[iblOff + 3] = amb.multiScatterEnabled !== false ? 1 : 0;
    const sh = amb.irradianceSh;
    const hasSh = Boolean(sh && sh.length >= 27);
    for (let k = 0; k < 9; k++) {
      const o = iblOff + 4 + k * 4;
      data[o] = hasSh ? (sh?.[k * 3] ?? 0) : 0;
      data[o + 1] = hasSh ? (sh?.[k * 3 + 1] ?? 0) : 0;
      data[o + 2] = hasSh ? (sh?.[k * 3 + 2] ?? 0) : 0;
      data[o + 3] = k === 0 && hasSh ? 1 : 0;
    }
    const extraOff = iblOff + 40;
    const dirs = environment.directionalLights;
    let dirCount = 0;
    if (dirs) {
      for (let i = 0; i < dirs.length && dirCount < MAX_EXTRA_DIRECTIONAL_LIGHTS; i++) {
        const d = dirs[i];
        if (!d || d.intensity <= 0) continue;
        const len = Math.hypot(d.direction.x, d.direction.y, d.direction.z);
        const inv = len > 1e-6 ? 1 / len : 0;
        const o = extraOff + 4 + dirCount * 4;
        data[o] = inv > 0 ? d.direction.x * inv : 0;
        data[o + 1] = inv > 0 ? d.direction.y * inv : 1;
        data[o + 2] = inv > 0 ? d.direction.z * inv : 0;
        data[o + 3] = 0;
        const co = extraOff + 4 + MAX_EXTRA_DIRECTIONAL_LIGHTS * 4 + dirCount * 4;
        data[co] = d.color.r;
        data[co + 1] = d.color.g;
        data[co + 2] = d.color.b;
        data[co + 3] = d.intensity;
        dirCount++;
      }
    }
    data[extraOff] = dirCount;
    const lsOff = extraOff + 4 + MAX_EXTRA_DIRECTIONAL_LIGHTS * 8;
    const tileCount = localShadows?.tileCount ?? 0;
    data[lsOff] = tileCount;
    data[lsOff + 1] =
      localShadows && localShadows.atlasResolution > 0 ? 1 / localShadows.atlasResolution : 0;
    data[lsOff + 2] = localShadows?.pcfEnabled ? 1 : 0;
    data[lsOff + 3] = 0;
    if (localShadows && tileCount > 0) {
      data.set(localShadows.matrices.subarray(0, tileCount * 16), lsOff + 4);
    }
    const voxOff = lsOff + 4 + MAX_LOCAL_SHADOW_TILES * 16;
    const vox = environment.iblShadows;
    if (vox && vox.enabled && vox.voxelTexture) {
      const mn = vox.boundsMin;
      const mx = vox.boundsMax;
      data[voxOff] = mn.x;
      data[voxOff + 1] = mn.y;
      data[voxOff + 2] = mn.z;
      data[voxOff + 3] = 1;
      data[voxOff + 4] = 1 / Math.max(1e-4, mx.x - mn.x);
      data[voxOff + 5] = 1 / Math.max(1e-4, mx.y - mn.y);
      data[voxOff + 6] = 1 / Math.max(1e-4, mx.z - mn.z);
      data[voxOff + 7] = vox.strength;
      data[voxOff + 8] = vox.maxSteps;
      data[voxOff + 9] = vox.stepScale;
      data[voxOff + 10] = vox.biasVoxels;
      data[voxOff + 11] = vox.specularStrength;
    } else {
      data[voxOff + 3] = 0;
    }
    this.device.queue.writeBuffer(this.buffer, 0, data);
  }
}
