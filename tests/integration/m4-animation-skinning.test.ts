import { describe, expect, it } from 'vitest';
import {
  ANIMATION_TOKEN,
  AnimationClip,
  AnimationModule,
  AnimationPlayer,
  CpuSkinner,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import { ASSETS_TOKEN, AssetsModule, buildSkinnedGlb } from '@ure/assets';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  RendererModule,
} from '@ure/renderer-core';

describe('Integration (M4 Animation): glTF GLB -> @ure/animation -> GPU/CPU Skinning & Shadow Pass', () => {
  it('loads a real skinned GLB, cross-fades clips via AnimationModule, and submits jointMatrices to renderer', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        fixedDeltaTime: 1 / 60,
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new AssetsModule())
      .registerModule(new AnimationModule({ updatePhase: 'fixedUpdate' }))
      .registerModule(new RendererModule())
      .registerModule({
        name: 'mock-gpu',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      });

    await engine.initialize();
    engine.start();

    const assets = engine.resolve(ASSETS_TOKEN);
    const animSystem = engine.resolve(ANIMATION_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);

    // 1. Construct a 2-bone skinned triangle GLB with two clips (Idle + Bend)
    const restPositions = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 2, 0]);
    const restNormals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const restUvs = new Float32Array([0, 0, 1, 0, 0.5, 1]);
    const joints = new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
    const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);

    const sourceMesh = new Mesh('char', 'SkinnedBanner', [
      new MeshPrimitive({
        id: 'char:0',
        vertices: createInterleavedVertexBuffer(restPositions, restNormals, restUvs),
        indices: new Uint16Array([0, 1, 2]),
        skinning: { joints, weights },
      }),
    ]);

    const qBent = new Quaternion().fromAxisAngle(Vector3.FORWARD, Math.PI / 2);
    const glbBin = buildSkinnedGlb({
      mesh: sourceMesh,
      joints: [
        {
          name: 'Base',
          parentJointIndex: -1,
          inverseBindMatrix: new Matrix4().identity().elements,
        },
        {
          name: 'Top',
          parentJointIndex: 0,
          translation: [0, 1, 0],
          inverseBindMatrix: new Matrix4().makeTranslation(0, -1, 0).elements,
        },
      ],
      animations: [
        {
          name: 'Idle',
          channels: [
            {
              jointIndex: 1,
              path: 'rotation',
              times: [0, 1],
              values: [0, 0, 0, 1, 0, 0, 0, 1],
            },
          ],
        },
        {
          name: 'Bend90',
          channels: [
            {
              jointIndex: 1,
              path: 'rotation',
              times: [0, 1],
              values: [qBent.x, qBent.y, qBent.z, qBent.w, qBent.x, qBent.y, qBent.z, qBent.w],
            },
          ],
        },
      ],
    });

    const parsed = assets.loadGlbFromBuffer('embedded://char.glb', glbBin);
    const skin = parsed.skins[0];
    const mesh = parsed.meshes[0];
    expect(skin).toBeDefined();
    expect(mesh).toBeDefined();
    if (!skin || !mesh) return;

    // 2. Thin Adapter: GltfSkinAsset + GltfAnimationClipAsset -> @ure/animation Skeleton & Clips
    const nodeToJoint = new Map<number, number>();
    skin.jointNodeIndices.forEach((nodeIdx, jIdx) => nodeToJoint.set(nodeIdx, jIdx));

    const skeleton = new Skeleton(
      skin.name,
      skin.jointNodeIndices.map((nodeIdx, jIdx) => {
        const n = parsed.nodes[nodeIdx];
        const ibmSlice = skin.inverseBindMatrices?.subarray(jIdx * 16, jIdx * 16 + 16);
        return {
          name: skin.jointNames[jIdx] ?? `j${jIdx}`,
          parentIndex: skin.parentJointIndices[jIdx] ?? -1,
          restTranslation: n
            ? { x: n.translation[0], y: n.translation[1], z: n.translation[2] }
            : undefined,
          restRotation: n
            ? { x: n.rotation[0], y: n.rotation[1], z: n.rotation[2], w: n.rotation[3] }
            : undefined,
          restScale: n ? { x: n.scale[0], y: n.scale[1], z: n.scale[2] } : undefined,
          inverseBindMatrix: ibmSlice,
        };
      }),
    );

    const skelInst = new SkeletonInstance(skeleton);
    const player = new AnimationPlayer('char-player', skelInst);
    for (const clipAsset of parsed.animations) {
      const tracks = clipAsset.channels
        .map((ch) => {
          const boneIndex = nodeToJoint.get(ch.targetNodeIndex);
          if (boneIndex === undefined) return null;
          return new KeyframeTrack({
            boneIndex,
            property: ch.path,
            interpolation: ch.interpolation,
            times: ch.times,
            values: ch.values,
          });
        })
        .filter((t): t is KeyframeTrack => t !== null);
      player.addClip(new AnimationClip(clipAsset.name, clipAsset.name, tracks, clipAsset.duration));
    }

    animSystem.register(player);
    player.play('Idle');
    player.crossFadeTo('Bend90', 0.5);

    // Step 30 fixed ticks (= 0.5s -> Bend90 reaches 100% weight!)
    for (let i = 0; i < 30; i++) engine.tick(1 / 60);

    // Verify top vertex (0, 2, 0) rotated 90 deg around joint (0, 1, 0) lands at (-1, 1, 0) via CpuSkinner
    const prim = mesh.primitives[0];
    expect(prim?.skinning).toBeDefined();
    if (prim && prim.skinning) {
      const skinnedOut = new Float32Array(prim.vertices.data.length);
      new CpuSkinner().skin(
        {
          restVertices: prim.vertices.data,
          strideFloats: prim.vertices.strideBytes / 4,
          vertexCount: prim.vertexCount,
          joints: prim.skinning.joints,
          weights: prim.skinning.weights,
        },
        skelInst.skinMatrices,
        skinnedOut,
      );
      // Vertex 2 (offset 16): rotated +90 deg around FORWARD (0,0,-1) centered at (0, 1, 0) -> (+1, 1, 0)
      expect(skinnedOut[16]).toBeCloseTo(1, 3);
      expect(skinnedOut[17]).toBeCloseTo(1, 3);
    }

    // 3. Submit to ForwardRenderer with jointMatrices -> verify GPU skinning in BOTH shadow & main passes!
    const meshHandle = renderer.uploadMesh(mesh);
    const vp = engine.getViewport();
    const cam = new PerspectiveCamera({ position: { x: 0, y: 1.5, z: 5 } }).applyViewport(vp);
    const stats = renderer.renderFrame(cam.getViewSnapshot(), vp, [
      {
        mesh: meshHandle,
        material: new Material({ id: 'char-mat', shadingModel: 'pbr' }),
        worldMatrix: new Matrix4(),
        jointMatrices: skelInst.skinMatrices,
      },
    ]);

    expect(stats.shadowDrawCalls).toBe(1);
    expect(backend.recordedSkinnedShadowDraws).toBe(1);
    expect(backend.recordedDraws[0]?.hadSkinning).toBe(true);

    engine.dispose();
    expect(backend.liveMeshes.size).toBe(0);
  });
});
