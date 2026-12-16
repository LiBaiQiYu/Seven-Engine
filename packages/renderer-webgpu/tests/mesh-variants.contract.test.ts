import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry, Mesh, MeshPrimitive } from '@ure/geometry';
import { Matrix4, Frustum, Vector3 } from '@ure/math';
import {
  createHologramParams,
  createDissolveParams,
  createSubsurfaceParams,
  createStylizedMaterialParams,
  ForwardRenderer,
  Material,
  packMeshInstance,
  MESH_INSTANCE_FLOATS,
} from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

describe('WebGPU mesh vertex streams', () => {
  it('shares palettes and versioned instance uploads across cascades and main draws', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const entries: string[] = [];
    const erosion: number[][] = [],
      cuts: number[][] = [];
    let cutPipelines = 0;
    const instances: number[] = [];
    const pipeline = device.createRenderPipeline,
      encoder = device.createCommandEncoder;
    device.createRenderPipeline = (desc) => {
      entries.push(desc.vertex.entryPoint);
      if (desc.fragment?.entryPoint === 'fs_shadow_dissolve') {
        expect(desc.fragment.targets).toHaveLength(0);
        cutPipelines++;
      }
      const extra = desc.vertex.buffers[1];
      if (extra) expect(extra.stepMode).toBe(extra.arrayStride === 80 ? 'instance' : 'vertex');
      return pipeline(desc);
    };
    device.createCommandEncoder = () => {
      const enc = encoder(),
        begin = enc.beginRenderPass;
      enc.beginRenderPass = (desc) => {
        const pass = begin(desc),
          draw = pass.drawIndexed;
        pass.drawIndexed = (n, count) => {
          instances.push(count ?? 1);
          draw(n, count);
        };
        return pass;
      };
      return enc;
    };
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const env = renderer.environment;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    env.shadows.technique = 'csm';
    env.shadows.cascadeCount = 3;
    const box = createBoxGeometry(),
      p = box.primitives[0];
    if (!p) throw new Error('Missing box');
    const joints = new Uint16Array(p.vertexCount * 4),
      weights = new Float32Array(joints.length);
    for (let i = 0; i < p.vertexCount; i++) weights[i * 4] = 1;
    const mesh = renderer.uploadMesh(
      new Mesh('rig', 'rig', [
        new MeshPrimitive({
          id: 'rig0',
          vertices: p.vertices,
          indices: p.indices,
          skinning: { joints, weights },
        }),
      ]),
    );
    const material = new Material({ id: 'mesh', wetness: 0.94, wetPuddleScale: 0.44 });
    const scatter: number[][] = [];
    const styles: number[][] = [];
    const wetUploads: number[][] = [];
    const shading: number[][] = [];
    const instanceData = new Float32Array(2 * MESH_INSTANCE_FLOATS);
    packMeshInstance(instanceData, 0, new Matrix4());
    packMeshInstance(instanceData, 1, new Matrix4().makeTranslation(1, 0, 0));
    const batch: {
      id: string;
      mesh: typeof mesh;
      material: Material;
      instanceData: Float32Array;
      instanceCount: number;
      version?: number | undefined;
    } = {
      id: 'batch',
      mesh: renderer.uploadMesh(box),
      material,
      instanceData,
      instanceCount: 2,
      version: 0,
    };
    const pose = new Matrix4().elements;
    const holograms: number[][] = [];
    const uploads: number[] = [];
    let batches = 0;
    device.queue.writeBuffer = (_buffer, _offset, data, _start, size) => {
      if (data instanceof Float32Array && data.length === 236 && size === 220)
        scatter.push([data[159] ?? -1, ...data.slice(212, 218)]);
      if (data instanceof Float32Array && data.length === 36 && size === 36)
        cuts.push([data[32] ?? -1, data[33] ?? -1]);
      if (data instanceof Float32Array && data.length === 236 && size === 228)
        erosion.push([data[159] ?? -1, ...data.slice(220, 227)]);
      if (data instanceof Float32Array && data.length === 236)
        styles.push([
          size ?? 0,
          data[159] ?? -1,
          data[166] ?? -1,
          data[167] ?? -1,
          data[179] ?? -1,
          data[183] ?? -1,
          data[186] ?? -1,
        ]);
      if (data instanceof Float32Array && data.length === 236 && size === 168)
        wetUploads.push([data[164] ?? -1, data[165] ?? -1]);
      if (data instanceof Float32Array && size === 236)
        holograms.push([data[159] ?? -1, ...data.slice(228, 234)]);
      if (data instanceof Float32Array && size === 168)
        shading.push([data[75] ?? -1, data[68] ?? -1, data[69] ?? -1, data[156] ?? -2]);
      if (data === instanceData) batches++;
      if (data === pose) uploads.push(pose[12] ?? 0);
    };
    const vp = new Matrix4().perspective(1, 1, 0.1, 20, 'zero-to-one');
    const camera = {
      viewMatrix: new Matrix4(),
      projectionMatrix: vp,
      viewProjectionMatrix: vp,
      near: 0.1,
      far: 20,
      worldPosition: Vector3.ZERO,
      frustum: new Frustum().setFromViewProjection(vp),
    };
    const viewport = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 800, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const draw = () =>
      renderer.renderFrame(
        camera,
        viewport,
        [{ mesh, material, worldMatrix: new Matrix4(), jointMatrices: pose }],
        undefined,
        undefined,
        [],
        null,
        [],
        [],
        [],
        [batch],
      );
    expect(draw().instancedMeshInstances).toBe(2);
    expect(instances).toEqual([1, 2, 1, 2, 1, 2, 1, 2]);
    expect(entries.sort()).toEqual([
      'vs_instanced',
      'vs_shadow_instanced',
      'vs_shadow_skinned',
      'vs_skinned',
    ]);
    const wet = [Math.fround(0.94), Math.fround(0.44)];
    expect(wetUploads).toEqual([wet, wet]);
    material.wetness = material.wetPuddleScale = 0;
    pose[12] = 1;
    draw();
    expect(wetUploads.slice(-2)).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(batches).toBe(1);
    batch.version = 1;
    draw();
    expect(batches).toBe(2);
    expect(uploads).toEqual([0, 1, 1]);
    expect(entries).toHaveLength(4);
    batch.version = undefined;
    draw();
    draw();
    expect(batches).toBe(4);
    const live = spy.liveBuffers.size;
    batch.instanceCount = 0;
    expect(draw().instancedMeshInstances).toBe(0);
    expect(spy.liveBuffers.size).toBe(live - 1);
    batch.instanceCount = 2;
    draw();
    expect(batches).toBe(5);
    expect(spy.liveBuffers.size).toBe(live);
    material.stylized = createStylizedMaterialParams({
      gradientStrength: 0.5,
      triplanarScale: 2,
      rimIntensity: 1,
      highlightIntensity: 3,
      clearcoat: 0.75,
    });
    draw();
    const packed = [188, 1, 2, 0.5, 1, 3, 0.75];
    expect(styles.slice(-2)).toEqual([packed, packed]);
    material.stylized.highlightIntensity = 0;
    draw();
    expect(styles.at(-1)?.[5]).toBe(0);
    material.subsurface = createSubsurfaceParams({
      strength: 1.5,
      color: { r: 1, g: 0.5, b: 0.25, a: 1 },
      power: 4,
      distortion: 0.5,
    });
    draw();
    const amber = [5, 1, 0.5, 0.25, 1.5, 4, 0.5];
    expect(scatter).toEqual([amber, amber]);
    material.subsurface.strength = 0;
    draw();
    expect(styles.at(-1)?.slice(0, 2)).toEqual([188, 1]);
    material.stylized = null;
    material.subsurface.strength = 2;
    draw();
    expect(scatter.at(-1)).toEqual([4, 1, 0.5, 0.25, 2, 4, 0.5]);
    material.subsurface = null;
    draw();
    expect(styles.at(-1)?.slice(0, 4)).toEqual([168, 0, 0, 0]);
    expect(entries).toHaveLength(4);
    material.dissolve = createDissolveParams({
      progress: 0.375,
      noiseScale: 3,
      edgeWidth: 0.125,
      edgeIntensity: 5,
      edgeColor: { r: 1, g: 0.25, b: 0.5, a: 1 },
    });
    draw();
    expect(cutPipelines).toBe(2);
    expect(cuts).toEqual(Array(6).fill([0.375, 3]));
    expect(erosion).toEqual(Array(2).fill([8, 1, 0.25, 0.5, 5, 0.375, 3, 0.125]));
    material.dissolve.progress = 1;
    material.dissolve.noiseScale = 4;
    draw();
    expect(cuts.slice(-6)).toEqual(Array(6).fill([1, 4]));
    expect(erosion.at(-1)?.slice(-3)).toEqual([1, 4, 0.125]);
    material.dissolve.progress = 0;
    draw();
    expect(styles.at(-1)?.slice(0, 2)).toEqual([168, 0]);
    expect(erosion).toHaveLength(4);
    expect(cuts).toHaveLength(12);
    material.hologram = createHologramParams({
      strength: 0.75,
      color: { r: 0.25, g: 0.5, b: 1, a: 1 },
      scanlineDensity: 36,
      phase: 0,
    });
    draw();
    expect(holograms).toEqual(Array(2).fill([16, 0.25, 0.5, 1, 0.75, 36, 0]));
    material.hologram.phase = 1.25;
    material.dissolve.progress = 0.5;
    draw();
    expect(holograms.slice(-2)).toEqual(Array(2).fill([24, 0.25, 0.5, 1, 0.75, 36, 1.25]));
    material.hologram.strength = 0.001;
    draw();
    expect(styles.at(-1)?.slice(0, 2)).toEqual([228, 8]);
    expect(entries).toHaveLength(6);
    material.dissolve.progress = 0;
    material.shadingModel = 'lit-basic';
    material.specularStrength = 0.625;
    material.shininess = 48;
    draw();
    expect(shading.slice(-2)).toContainEqual([2, 0.625, 48, -1]);
    material.shadingModel = 'pbr';
    draw();
    expect(shading.slice(-2).every(([mode]) => mode === 0)).toBe(true);
    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });
});
