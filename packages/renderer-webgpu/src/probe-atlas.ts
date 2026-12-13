import type { IrradianceVolume, LightProbeGiConfig } from '@ure/renderer-core';
import type { GpuDeviceLike } from './gpu-types';
import { MeshTexture } from './mesh-texture';
import { put } from './uniform-helpers';

export class ProbeAtlas {
  private texture?: MeshTexture;
  private source?: IrradianceVolume;
  private version = -1;
  constructor(private readonly device: GpuDeviceLike) {}
  public sync(gi: LightProbeGiConfig, data: Float32Array, index: number) {
    const v = gi.enabled ? gi.volume : null;
    data[index + 11] = Number(!!v);
    if (!v) return null;
    const { boundsMin: a, boundsMax: b, atlasWidth: width, atlasHeight: height } = v;
    put(data, index, a.x, a.y, a.z, gi.intensity);
    put(
      data,
      index + 4,
      1 / Math.max(1e-4, b.x - a.x),
      1 / Math.max(1e-4, b.y - a.y),
      1 / Math.max(1e-4, b.z - a.z),
      gi.specularOcclusion,
    );
    put(data, index + 8, v.gridX, v.gridY, v.gridZ, 1);
    if (
      !this.texture ||
      this.texture.texture.width !== width ||
      this.texture.texture.height !== height
    ) {
      this.texture?.texture.destroy();
      this.texture = new MeshTexture(this.device, {
        id: 'ure.probes',
        width,
        height,
        data: v.atlasData,
      });
    } else if (this.source !== v || this.version !== v.version) {
      this.texture.upload(this.device, v.atlasData);
    }
    this.source = v;
    this.version = v.version;
    return this.texture.view;
  }
  public dispose() {
    this.texture?.texture.destroy();
  }
}
