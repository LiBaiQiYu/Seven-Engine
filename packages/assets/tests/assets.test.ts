import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASSETS_TOKEN,
  type AssetFetcher,
  AssetManager,
  AssetsModule,
  type IKtx2Transcoder,
  VK_FORMAT_BC7_UNORM_BLOCK,
  VK_FORMAT_R8G8B8A8_SRGB,
  buildGlbFromMesh,
  buildKtx2Container,
  buildSkinnedGlb,
  inspectGltfAsset,
  ktx2ToTextureImageData,
  optimizeMeshGeometry,
  parseGlb,
  parseGltfJson,
  parseKtx2,
} from '@ure/assets';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createCylinderGeometry,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4 } from '@ure/math';

describe('@ure/assets glTF 2.0 / GLB parser', () => {
  it('round-trips a Mesh through spec-compliant GLB binary preserving geometry, bounds, and material', () => {
    const original = createBoxGeometry({ width: 2, height: 3, depth: 4, id: 'crate' });
    const glb = buildGlbFromMesh(original, {
      name: 'CrateMat',
      baseColor: [0.8, 0.4, 0.2, 1],
      metallicFactor: 0.75,
      roughnessFactor: 0.3,
      alphaMode: 'opaque',
      doubleSided: false,
    });

    const parsed = parseGlb(glb, 'crate.glb');
    expect(parsed.meshes).toHaveLength(1);
    expect(parsed.materials).toHaveLength(1);
    expect(parsed.nodes).toHaveLength(1);

    const mesh = parsed.meshes[0];
    expect(mesh?.totalVertexCount).toBe(24);
    expect(mesh?.totalTriangleCount).toBe(12);
    expect(mesh?.bounds.equals(original.bounds, 1e-4)).toBe(true);
    expect(parsed.materials[0]?.baseColor).toEqual([0.8, 0.4, 0.2, 1]);
    expect(parsed.materials[0]?.metallicFactor).toBeCloseTo(0.75, 5);
    expect(parsed.materials[0]?.roughnessFactor).toBeCloseTo(0.3, 5);
  });

  it('auto-generates normals when glTF omits NORMAL and rejects invalid GLB headers', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const bin = new Uint8Array(positions.buffer);
    const parsed = parseGltfJson(
      {
        asset: { version: '2.0' },
        scenes: [{ nodes: [0] }],
        nodes: [{ name: 'Tri', mesh: 0, translation: [1, 2, 3] }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        buffers: [{ byteLength: bin.byteLength }],
      },
      [bin],
      'tri.gltf',
    );

    const prim = parsed.meshes[0]?.primitives[0];
    expect(prim?.vertexCount).toBe(3);
    // Stride is 8 floats (pos3 + norm3 + uv2); normal of CCW XY triangle is (0, 0, +1)
    expect(prim?.vertices.data[5]).toBeCloseTo(1, 5);
    expect(parsed.nodes[0]?.translation).toEqual([1, 2, 3]);

    expect(() => parseGlb(new ArrayBuffer(16))).toThrow();
  });

  it('round-trips a skinned & animated Mesh through GLB 2.0 preserving JOINTS_0, WEIGHTS_0, skins, and animations', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]);
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
    const joints = new Uint16Array([0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0]);
    const weights = new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0]);

    const skinnedMesh = new Mesh('rig-mesh', 'RigMesh', [
      new MeshPrimitive({
        id: 'rig-mesh:0',
        vertices: createInterleavedVertexBuffer(positions, normals, uvs),
        indices: new Uint16Array([0, 1, 2]),
        skinning: { joints, weights },
      }),
    ]);

    const ibm0 = new Matrix4().identity();
    const ibm1 = new Matrix4().makeTranslation(0, -1, 0);

    const glb = buildSkinnedGlb({
      mesh: skinnedMesh,
      joints: [
        { name: 'Root', parentJointIndex: -1, inverseBindMatrix: ibm0.elements },
        {
          name: 'Upper',
          parentJointIndex: 0,
          translation: [0, 1, 0],
          inverseBindMatrix: ibm1.elements,
        },
      ],
      animations: [
        {
          name: 'Sway',
          channels: [
            {
              jointIndex: 1,
              path: 'rotation',
              interpolation: 'linear',
              times: [0, 0.5, 1],
              values: [0, 0, 0, 1, 0, 0, 0.3826834, 0.9238795, 0, 0, 0, 1],
            },
          ],
        },
      ],
    });

    const parsed = parseGlb(glb, 'rig.glb');
    expect(parsed.skins).toHaveLength(1);
    expect(parsed.skins[0]?.jointNames).toEqual(['Root', 'Upper']);
    expect(parsed.skins[0]?.parentJointIndices).toEqual([-1, 0]);
    expect(parsed.skins[0]?.inverseBindMatrices?.length).toBe(32);

    const prim = parsed.meshes[0]?.primitives[0];
    expect(prim?.skinning).toBeDefined();
    expect(Array.from(prim?.skinning?.joints ?? [])).toEqual(Array.from(joints));
    expect(prim?.skinning?.weights[4]).toBeCloseTo(0.5, 5);

    expect(parsed.animations).toHaveLength(1);
    expect(parsed.animations[0]?.name).toBe('Sway');
    expect(parsed.animations[0]?.duration).toBeCloseTo(1, 5);
    expect(parsed.animations[0]?.channels[0]?.path).toBe('rotation');
    expect(parsed.animations[0]?.channels[0]?.interpolation).toBe('linear');
  });
});

describe('@ure/assets AssetManager caching, deduplication, ref-counting & error recovery', () => {
  it('deduplicates concurrent loads, tracks refCount, recovers from errors, and unloads unused assets', async () => {
    const sampleGlb = buildGlbFromMesh(createCylinderGeometry());
    let fetchCalls = 0;
    let shouldFail = true;

    const fakeFetcher: AssetFetcher = {
      fetchArrayBuffer: async () => {
        fetchCalls++;
        if (shouldFail) {
          throw new Error('transient network error');
        }
        return sampleGlb;
      },
      fetchText: async () => '',
    };

    const manager = new AssetManager(fakeFetcher);

    // Failed load must NOT poison cache; retry succeeds cleanly
    await expect(manager.loadGlb('/models/pillar.glb')).rejects.toThrow('transient network error');
    expect(manager.has('/models/pillar.glb')).toBe(false);

    shouldFail = false;
    const [a, b] = await Promise.all([
      manager.loadGlb('/models/pillar.glb'),
      manager.loadGlb('/models/pillar.glb'),
    ]);
    expect(a).toBe(b);
    expect(fetchCalls).toBe(2); // 1 failed + 1 deduplicated success
    expect(manager.getRefCount('/models/pillar.glb')).toBe(2);

    expect(manager.release('/models/pillar.glb')).toBe(1);
    expect(manager.unloadUnused()).toBe(0); // still retained
    expect(manager.release('/models/pillar.glb')).toBe(0);
    expect(manager.unloadUnused()).toBe(1);
    expect(manager.has('/models/pillar.glb')).toBe(false);
  });

  it('integrates AssetsModule with Engine via ASSETS_TOKEN', async () => {
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine.registerModule(new AssetsModule());
    await engine.initialize();

    const assets = engine.resolve(ASSETS_TOKEN);
    const glb = buildGlbFromMesh(createBoxGeometry());
    const loaded = assets.loadGlbFromBuffer('embedded.glb', glb);
    expect(loaded.meshes).toHaveLength(1);
    expect(assets.getStats().cachedCount).toBe(1);

    engine.dispose();
    expect(assets.getStats().cachedCount).toBe(0);
  });

  it('tracks parent->child dependencies with cascade unload, preload progress, and byte estimates', async () => {
    const glb = buildGlbFromMesh(createBoxGeometry({ id: 'hero' }));
    const ktx2 = buildKtx2Container(4, 4, new Uint8Array(4 * 4 * 4).fill(200), {
      vkFormat: VK_FORMAT_R8G8B8A8_SRGB,
    });

    const fakeFetcher: AssetFetcher = {
      fetchArrayBuffer: async (url: string) => (url.endsWith('.ktx2') ? ktx2 : glb),
      fetchText: async () => '',
    };

    const manager = new AssetManager(fakeFetcher);
    const progressEvents: number[] = [];
    await manager.preload(
      [
        {
          id: '/tex/albedo.ktx2',
          kind: 'ktx2',
          loader: async () =>
            parseKtx2(await fakeFetcher.fetchArrayBuffer('/tex/albedo.ktx2'), '/tex/albedo.ktx2'),
        },
        {
          id: '/models/hero.glb',
          kind: 'gltf',
          loader: async () =>
            parseGlb(await fakeFetcher.fetchArrayBuffer('/models/hero.glb'), '/models/hero.glb'),
        },
      ],
      (_done, _total, ratio) => progressEvents.push(ratio),
    );

    expect(progressEvents.at(-1)).toBe(1);
    expect(manager.getStats().cachedCount).toBe(2);
    expect(manager.getStats().estimatedBytes).toBeGreaterThan(0);

    // Register dependency: hero.glb -> albedo.ktx2 (bumps child refCount from 1 to 2)
    manager.registerDependency('/models/hero.glb', '/tex/albedo.ktx2');
    expect(manager.getDependencies('/models/hero.glb')).toEqual(['/tex/albedo.ktx2']);

    // Releasing caller's direct reference to child keeps it alive because parent depends on it
    manager.release('/tex/albedo.ktx2');
    expect(manager.getRefCount('/tex/albedo.ktx2')).toBe(1);
    expect(manager.unloadUnused()).toBe(0);

    // Releasing parent allows cascade unload to reclaim BOTH parent and child
    manager.release('/models/hero.glb');
    expect(manager.unloadUnused()).toBe(2);
    expect(manager.has('/models/hero.glb')).toBe(false);
    expect(manager.has('/tex/albedo.ktx2')).toBe(false);
  });
});

describe('@ure/assets KTX2 container parser & glTF optimizer', () => {
  it('round-trips RGBA8 KTX2 containers, classifies compressed formats, and invokes custom transcoders', () => {
    const mip0 = new Uint8Array(4 * 4 * 4).fill(128);
    const buf = buildKtx2Container(4, 4, mip0, { vkFormat: VK_FORMAT_R8G8B8A8_SRGB });

    const parsed = parseKtx2(buf, 'albedo.ktx2');
    expect(parsed.width).toBe(4);
    expect(parsed.height).toBe(4);
    expect(parsed.levelCount).toBe(1);
    expect(parsed.formatClass).toBe('srgb-rgba8');
    expect(parsed.levels[0]?.data.byteLength).toBe(64);

    const decoded = ktx2ToTextureImageData(parsed, 0);
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(4);
    expect(decoded.data[0]).toBe(128);

    // Compressed BC7 container requires pluggable transcoder
    const bc7Buf = buildKtx2Container(4, 4, new Uint8Array(16), {
      vkFormat: VK_FORMAT_BC7_UNORM_BLOCK,
    });
    const bc7 = parseKtx2(bc7Buf, 'bc7.ktx2');
    expect(bc7.formatClass).toBe('bc7');
    expect(() => ktx2ToTextureImageData(bc7, 0)).toThrow();

    let transcoderCalled = false;
    const transcoder: IKtx2Transcoder = {
      name: 'mock-bc7-transcoder',
      transcodeToRgba8: (container, level = 0) => {
        transcoderCalled = true;
        return {
          id: `${container.id}:mip${level}`,
          width: container.width,
          height: container.height,
          format: 'rgba8',
          data: new Uint8Array(container.width * container.height * 4).fill(255),
        };
      },
    };
    const transcoded = ktx2ToTextureImageData(bc7, 0, transcoder);
    expect(transcoderCalled).toBe(true);
    expect(transcoded.data[0]).toBe(255);

    expect(() => parseKtx2(new ArrayBuffer(16))).toThrow();
  });

  it('welds duplicate vertices, strips degenerate triangles, and audits glTF assets', () => {
    // Two identical triangles sharing duplicate vertices + one zero-area degenerate triangle
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const mesh = new Mesh('noisy', 'NoisyMesh', [
      new MeshPrimitive({
        id: 'noisy:0',
        vertices: createInterleavedVertexBuffer(positions, normals, uvs),
        indices: new Uint16Array([0, 1, 2, 3, 4, 5, 0, 0, 1]),
      }),
    ]);

    const glb = buildGlbFromMesh(mesh);
    const asset = parseGlb(glb, 'noisy.glb');
    const report = inspectGltfAsset(asset);
    expect(report.issues.some((i) => i.code === 'DEGENERATE_TRIANGLES')).toBe(true);

    const optimized = optimizeMeshGeometry(mesh);
    expect(optimized.originalVertices).toBe(6);
    expect(optimized.optimizedVertices).toBe(3);
    expect(optimized.removedDegenerateTriangles).toBe(1);
    expect(optimized.mesh.totalTriangleCount).toBe(2);
  });

  it('parses real external rigged & textured pixel-character.glb preserving NEAREST sampler, PNG image, 7 bones & 3 animations', () => {
    const glbPath = path.resolve(process.cwd(), 'assets/models/pixel-character.glb');
    const raw = fs.readFileSync(glbPath);
    const arrayBuf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);

    const parsed = parseGlb(arrayBuf, 'pixel-character.glb');
    expect(parsed.meshes).toHaveLength(1);
    expect(parsed.meshes[0]?.totalTriangleCount).toBe(3980);
    expect(parsed.meshes[0]?.primitives[0]?.skinning).toBeDefined();

    // Embedded PNG palette texture + NEAREST sampler + material texture slot
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0]?.mimeType).toBe('image/png');
    expect(parsed.images[0]?.data.byteLength).toBeGreaterThan(100);
    // PNG magic signature 0x89 0x50 0x4E 0x47
    expect(parsed.images[0]?.data[0]).toBe(0x89);
    expect(parsed.images[0]?.data[1]).toBe(0x50);

    expect(parsed.textures).toHaveLength(1);
    expect(parsed.textures[0]?.sampler.magFilter).toBe('nearest');
    expect(parsed.textures[0]?.sampler.minFilter).toBe('nearest');
    expect(parsed.textures[0]?.sampler.wrapS).toBe('clamp-to-edge');
    expect(parsed.materials[0]?.baseColorTextureIndex).toBe(0);

    // 7 bones & 3 clips (Idle, Walk, Wave)
    expect(parsed.skins).toHaveLength(1);
    expect(parsed.skins[0]?.jointNames).toEqual([
      'Root',
      'Hips',
      'Head',
      'ArmL',
      'ArmR',
      'LegL',
      'LegR',
    ]);
    expect(parsed.animations.map((a) => a.name)).toEqual(['Idle', 'Walk', 'Wave']);
    expect(parsed.animations[0]?.duration).toBeCloseTo(4.0, 2);
    expect(parsed.animations[1]?.duration).toBeCloseTo(0.8, 2);
    expect(parsed.animations[2]?.duration).toBeCloseTo(4.0, 2);
  });
});
