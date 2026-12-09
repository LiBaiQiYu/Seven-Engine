import {
  AnimationClip,
  AnimationPlayer,
  type IAnimationSystem,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import {
  type AssetManager,
  type GltfAsset,
  type GltfImageAsset,
  type SkinnedGlbAnimationSpec,
  type SkinnedGlbJointSpec,
  buildSkinnedGlb,
} from '@ure/assets';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type TextureHandle,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';

function qEuler(rx: number, ry: number, rz: number): [number, number, number, number] {
  const q = new Quaternion().fromEuler(rx, ry, rz);
  return [q.x, q.y, q.z, q.w];
}

/** Fallback procedural 7-bone bot used only if external GLB fetch is unavailable. */
function createFallbackBotGlb(): ArrayBuffer {
  const box = createBoxGeometry({ width: 0.6, height: 1.4, depth: 0.4, id: 'mesh.fallback-bot' });
  const prim = box.primitives[0];
  const vc = prim?.vertexCount ?? 0;
  const jointsArr = new Uint16Array(vc * 4);
  const weightsArr = new Float32Array(vc * 4);
  for (let i = 0; i < vc; i++) weightsArr[i * 4] = 1;
  const mesh = new Mesh('mesh.fallback-bot', 'Fallback Bot', [
    new MeshPrimitive({
      id: 'mesh.fallback-bot:0',
      vertices: prim
        ? prim.vertices
        : createInterleavedVertexBuffer(
            new Float32Array([0, 0, 0]),
            new Float32Array([0, 1, 0]),
            new Float32Array([0, 0]),
          ),
      indices: prim?.indices ?? createIndexArray([0, 0, 0], vc),
      skinning: { joints: jointsArr, weights: weightsArr },
    }),
  ]);
  const joints: SkinnedGlbJointSpec[] = [
    { name: 'Root', parentJointIndex: -1, inverseBindMatrix: new Matrix4().identity().elements },
  ];
  const animations: SkinnedGlbAnimationSpec[] = [
    {
      name: 'Idle',
      channels: [
        {
          jointIndex: 0,
          path: 'rotation',
          times: [0, 1, 2],
          values: [...qEuler(0, -0.15, 0), ...qEuler(0, 0.15, 0), ...qEuler(0, -0.15, 0)],
        },
      ],
    },
  ];
  return buildSkinnedGlb({ mesh, joints, animations });
}

/** Decode an embedded glTF PNG/JPEG/WebP image byte slice into tightly packed RGBA8 pixels in the browser. */
async function decodeImageToRgba8(
  image: GltfImageAsset,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null> {
  if (image.data.byteLength === 0 || typeof createImageBitmap !== 'function') return null;
  const copy = new Uint8Array(image.data.byteLength);
  copy.set(image.data);
  const blob = new Blob([copy], { type: image.mimeType || 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return null;
  }
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return {
    width: imgData.width,
    height: imgData.height,
    data: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
  };
}

/** Decode and upload all embedded glTF textures preserving exact sampler filters (e.g. NEAREST pixel art). */
export async function uploadGltfEmbeddedTextures(
  asset: GltfAsset,
  renderer: ForwardRenderer,
): Promise<Map<number, TextureHandle>> {
  const handles = new Map<number, TextureHandle>();
  for (let i = 0; i < asset.textures.length; i++) {
    const tex = asset.textures[i];
    if (!tex) continue;
    const img = asset.images[tex.imageIndex];
    if (!img) continue;
    const decoded = await decodeImageToRgba8(img);
    if (!decoded) continue;
    const handle = renderer.uploadTexture({
      id: `${asset.id}:tex:${i}:${tex.name}`,
      width: decoded.width,
      height: decoded.height,
      format: 'rgba8',
      minFilter: tex.sampler.minFilter,
      magFilter: tex.sampler.magFilter,
      wrapS: tex.sampler.wrapS,
      wrapT: tex.sampler.wrapT,
      generateMipmaps: tex.sampler.minFilter === 'linear-mipmap-linear',
      data: decoded.data,
    });
    handles.set(i, handle);
  }
  return handles;
}

function buildPlayerFromGltf(asset: GltfAsset, id: string): AnimationPlayer | null {
  const skin = asset.skins[0];
  if (!skin) return null;

  const nodeToJoint = new Map<number, number>();
  skin.jointNodeIndices.forEach((nodeIdx, jIdx) => nodeToJoint.set(nodeIdx, jIdx));

  const skeleton = new Skeleton(
    skin.name,
    skin.jointNodeIndices.map((nodeIdx, jIdx) => {
      const n = asset.nodes[nodeIdx];
      const ibm = skin.inverseBindMatrices?.subarray(jIdx * 16, jIdx * 16 + 16);
      return {
        name: skin.jointNames[jIdx] ?? `joint-${jIdx}`,
        parentIndex: skin.parentJointIndices[jIdx] ?? -1,
        restTranslation: n
          ? { x: n.translation[0], y: n.translation[1], z: n.translation[2] }
          : undefined,
        restRotation: n
          ? { x: n.rotation[0], y: n.rotation[1], z: n.rotation[2], w: n.rotation[3] }
          : undefined,
        restScale: n ? { x: n.scale[0], y: n.scale[1], z: n.scale[2] } : undefined,
        inverseBindMatrix: ibm,
      };
    }),
  );

  const player = new AnimationPlayer(id, new SkeletonInstance(skeleton));
  let waveArmTrack: KeyframeTrack | null = null;
  const waveBoneIdx =
    skeleton.findBoneIndex('ArmR') >= 0
      ? skeleton.findBoneIndex('ArmR')
      : skeleton.findBoneIndex('RightArm');

  for (const clipAsset of asset.animations) {
    const tracks = clipAsset.channels
      .map((ch) => {
        const boneIndex = nodeToJoint.get(ch.targetNodeIndex);
        if (boneIndex === undefined) return null;
        const track = new KeyframeTrack({
          boneIndex,
          property: ch.path,
          interpolation: ch.interpolation,
          times: ch.times,
          values: ch.values,
        });
        if (
          clipAsset.name.toLowerCase() === 'wave' &&
          boneIndex === waveBoneIdx &&
          ch.path === 'rotation'
        ) {
          waveArmTrack = track;
        }
        return track;
      })
      .filter((t): t is KeyframeTrack => t !== null);
    player.addClip(new AnimationClip(clipAsset.name, clipAsset.name, tracks, clipAsset.duration));
  }

  // Create a partial-body upper-arm wave clip (Layer 1) from the real Wave clip's ArmR track
  if (waveArmTrack) {
    player.addClip(new AnimationClip('UpperWaveOverlay', 'UpperWaveOverlay', [waveArmTrack]));
  } else if (waveBoneIdx >= 0) {
    player.addClip(
      new AnimationClip('UpperWaveOverlay', 'UpperWaveOverlay', [
        new KeyframeTrack({
          boneIndex: waveBoneIdx,
          property: 'rotation',
          times: [0, 0.25, 0.5, 0.75, 1.0],
          values: [
            ...qEuler(0, 0, -2.35),
            ...qEuler(0, 0, -2.75),
            ...qEuler(0, 0, -2.15),
            ...qEuler(0, 0, -2.75),
            ...qEuler(0, 0, -2.35),
          ],
        }),
      ]),
    );
  }

  return player;
}

/**
 * Decoupled Animation <-> Scene <-> Renderer adapter for the Playground (ADR-0007).
 * Loads real textured & rigged `.glb` characters (defaulting to `/models/pixel-character.glb`),
 * decodes embedded glTF textures with exact `NEAREST`/`LINEAR` samplers, drives skeletal
 * blending via `@ure/animation`, and uploads GPU `jointMatrices`.
 */
export class AnimationShowcaseAdapter {
  public node: SceneNode | null = null;
  public player: AnimationPlayer | null = null;
  public readonly skinMatrixMap = new Map<string, Float32Array>();
  public clipNames: string[] = [];

  private readonly animSystem: IAnimationSystem;
  private readonly assets: AssetManager;
  private readonly scene: Scene;
  private readonly renderer: ForwardRenderer;
  private readonly meshes: Map<string, MeshHandle>;
  private readonly materials: Map<string, Material>;

  public constructor(
    animSystem: IAnimationSystem,
    assets: AssetManager,
    scene: Scene,
    renderer: ForwardRenderer,
    meshes: Map<string, MeshHandle>,
    materials: Map<string, Material>,
  ) {
    this.animSystem = animSystem;
    this.assets = assets;
    this.scene = scene;
    this.renderer = renderer;
    this.meshes = meshes;
    this.materials = materials;
  }

  /** Fetch and mount `/models/pixel-character.glb` (falling back gracefully if unavailable). */
  public async loadDefaultCharacter(url: string = '/models/pixel-character.glb'): Promise<string> {
    try {
      const asset = await this.assets.loadGlb(url);
      await this.mountSkinnedGltf(asset, 'Pixel Character (7 Bones)');
      return `${asset.meshes[0]?.name ?? 'PixelCharacter'} · ${asset.skins[0]?.jointNames.length ?? 0} 骨骼 · ${this.clipNames.join('/')}`;
    } catch {
      const fallback = this.assets.loadGlbFromBuffer(
        'embedded://fallback-bot.glb',
        createFallbackBotGlb(),
      );
      await this.mountSkinnedGltf(fallback, 'Fallback Skinned Bot');
      return 'Fallback Bot';
    }
  }

  /** Mount any skinned + textured `GltfAsset` into the Playground stage cleanly. */
  public async mountSkinnedGltf(asset: GltfAsset, displayName: string): Promise<void> {
    const mesh = asset.meshes[0];
    const builtPlayer = buildPlayerFromGltf(asset, `skinned-${asset.id}`);
    if (!mesh || !builtPlayer) {
      throw new Error(`GLB "${asset.id}" contains no rigged mesh/skin.`);
    }

    if (this.player) {
      this.animSystem.unregister(this.player.id);
    }
    if (this.node) {
      this.skinMatrixMap.delete(this.node.id);
      this.scene.destroyNode(this.node);
    }

    const uploadedTextures = await uploadGltfEmbeddedTextures(asset, this.renderer);
    const primMatIdx = asset.meshPrimitiveMaterials[0]?.[0];
    const gltfMat = primMatIdx !== undefined ? asset.materials[primMatIdx] : asset.materials[0];
    const baseTex =
      gltfMat?.baseColorTextureIndex !== undefined
        ? (uploadedTextures.get(gltfMat.baseColorTextureIndex) ?? null)
        : null;
    const normalTex =
      gltfMat?.normalTextureIndex !== undefined
        ? (uploadedTextures.get(gltfMat.normalTextureIndex) ?? null)
        : null;
    const mrTex =
      gltfMat?.metallicRoughnessTextureIndex !== undefined
        ? (uploadedTextures.get(gltfMat.metallicRoughnessTextureIndex) ?? null)
        : null;

    const meshHandle = this.renderer.uploadMesh(mesh);
    this.meshes.set(mesh.id, meshHandle);

    const matId = `mat.character.${asset.id}`;
    const bc = gltfMat?.baseColor ?? [1, 1, 1, 1];
    const em = gltfMat?.emissive ?? [0, 0, 0];
    const charMat = new Material({
      id: matId,
      shadingModel: 'pbr',
      baseColor: { r: bc[0], g: bc[1], b: bc[2], a: bc[3] },
      emissiveColor: { r: em[0], g: em[1], b: em[2], a: 1 },
      baseColorTexture: baseTex,
      normalTexture: normalTex,
      metallicRoughnessTexture: mrTex,
      metallic: gltfMat?.metallicFactor ?? 0,
      roughness: gltfMat?.roughnessFactor ?? 0.9,
      alphaMode: gltfMat?.alphaMode ?? 'opaque',
      alphaCutoff: gltfMat?.alphaCutoff ?? 0.5,
      cullMode: gltfMat?.doubleSided ? 'none' : 'back',
      castShadow: true,
      receiveShadow: true,
    });
    this.materials.set(matId, charMat);

    const paddedBounds = mesh.bounds.clone();
    paddedBounds.min.add(new Vector3(-0.9, -0.3, -0.9));
    paddedBounds.max.add(new Vector3(0.9, 0.9, 0.9));

    this.node = this.scene.createNode({
      id: 'skinned-character',
      name: displayName,
      renderable: { meshId: mesh.id, materialId: matId, localBounds: paddedBounds },
    });
    // Place Pixel Character front-and-center in full daylight facing the camera
    this.node.transform
      .setPosition(0.05, 0, -0.35)
      .setScale(1.18, 1.18, 1.18)
      .setRotation(new Quaternion().fromAxisAngle(Vector3.UP, 0.22));

    this.player = builtPlayer;
    this.clipNames = asset.animations.map((a) => a.name);
    this.skinMatrixMap.set(this.node.id, this.player.skeletonInstance.skinMatrices);
    this.animSystem.register(this.player);

    const initialClip =
      this.clipNames.find((c) => c.toLowerCase() === 'wave') ?? this.clipNames[0] ?? 'Idle';
    this.player.play(initialClip, { weight: 1, wrapMode: 'loop' });
  }

  public switchClip(clipName: string, fadeSec: number = 0.3): void {
    this.player?.crossFadeTo(clipName, fadeSec, { layer: 0, weight: 1, wrapMode: 'loop' });
  }

  public setUpperWaveOverlay(enabled: boolean): void {
    if (!this.player) return;
    if (enabled) {
      this.player.play('UpperWaveOverlay', { layer: 1, weight: 1, fadeInDuration: 0.2 });
    } else {
      this.player.stop('UpperWaveOverlay', 0.2);
    }
  }

  public dispose(): void {
    if (this.player) this.animSystem.unregister(this.player.id);
    this.player = null;
    this.node = null;
    this.skinMatrixMap.clear();
  }
}
