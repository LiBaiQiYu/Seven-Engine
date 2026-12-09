import { describe, expect, it } from 'vitest';
import {
  AnimationClip,
  AnimationPlayer,
  CpuSkinner,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import { AABB, Matrix4, Quaternion, Vector3 } from '@ure/math';

describe('@ure/animation Skeleton, KeyframeTrack, AnimationPlayer & CpuSkinner', () => {
  it('topologically sorts out-of-order bones, computes identity bind-pose skin matrices, and rejects cycles', () => {
    // Child bone (index 0) deliberately listed BEFORE its parent (index 1)
    const skel = new Skeleton('out-of-order', [
      { name: 'Hand', parentIndex: 1, restTranslation: { x: 0, y: 1, z: 0 } },
      { name: 'Arm', parentIndex: -1, restTranslation: { x: 0, y: 2, z: 0 } },
    ]);

    expect(Array.from(skel.topologicalOrder)).toEqual([1, 0]);
    expect(skel.findBoneIndex('Hand')).toBe(0);
    expect(skel.findBoneIndex('Arm')).toBe(1);

    const inst = new SkeletonInstance(skel);
    // In bind pose, world(Hand) = (0, 3, 0) and skinMatrix = world * invBind == Identity
    const handPos = inst.getBoneWorldPosition(0, new Vector3());
    expect(handPos.x).toBeCloseTo(0, 5);
    expect(handPos.y).toBeCloseTo(3, 5);
    expect(handPos.z).toBeCloseTo(0, 5);

    const identity = new Matrix4();
    expect(inst.getSkinMatrix(0).equals(identity, 1e-5)).toBe(true);
    expect(inst.getSkinMatrix(1).equals(identity, 1e-5)).toBe(true);

    // Rotating parent Arm by +90 deg around FORWARD (0, 0, -1) swings Hand (0,3,0) to (+1,2,0)
    const rotFwd90 = new Quaternion().fromAxisAngle(Vector3.FORWARD, Math.PI / 2);
    inst.pose.setBoneRotation(1, rotFwd90.x, rotFwd90.y, rotFwd90.z, rotFwd90.w);
    inst.updateMatrices();
    inst.getBoneWorldPosition(0, handPos);
    expect(handPos.x).toBeCloseTo(1, 5);
    expect(handPos.y).toBeCloseTo(2, 5);

    // Cyclic hierarchy must fail fast
    expect(
      () =>
        new Skeleton('cyclic', [
          { name: 'A', parentIndex: 1 },
          { name: 'B', parentIndex: 0 },
        ]),
    ).toThrow();
  });

  it('evaluates STEP, LINEAR (shortest-path slerp), and glTF 2.0 CUBICSPLINE tracks accurately', () => {
    const out = new Float32Array(4);

    // 1. STEP holds key 0 until t = 1
    const stepTrack = new KeyframeTrack({
      boneIndex: 0,
      property: 'translation',
      interpolation: 'step',
      times: [0, 1],
      values: [1, 2, 3, 9, 8, 7],
    });
    stepTrack.sampleInto(0.95, out, 0);
    expect([out[0], out[1], out[2]]).toEqual([1, 2, 3]);
    stepTrack.sampleInto(1.0, out, 0);
    expect([out[0], out[1], out[2]]).toEqual([9, 8, 7]);

    // 2. LINEAR rotation with antipodal sign-flipped target still takes shortest path
    const q0 = new Quaternion().identity();
    const q1 = new Quaternion().fromAxisAngle(Vector3.UP, Math.PI / 2);
    const rotTrack = new KeyframeTrack({
      boneIndex: 0,
      property: 'rotation',
      interpolation: 'linear',
      times: [0, 1],
      values: [q0.x, q0.y, q0.z, q0.w, -q1.x, -q1.y, -q1.z, -q1.w],
    });
    rotTrack.sampleInto(0.5, out, 0);
    const expectedMid = new Quaternion().fromAxisAngle(Vector3.UP, Math.PI / 4);
    const dot =
      (out[0] ?? 0) * expectedMid.x +
      (out[1] ?? 0) * expectedMid.y +
      (out[2] ?? 0) * expectedMid.z +
      (out[3] ?? 0) * expectedMid.w;
    expect(Math.abs(dot)).toBeCloseTo(1, 5);

    // 3. CUBICSPLINE Hermite: p(0)=0, outTan(0)=0, p(1)=1, inTan(1)=0 -> at u=0.5, p=0.5 (smoothstep)
    // And with outTan(0)=3, inTan(1)=3 on [0,1]: h00*0 + h10*3 + h01*1 + h11*3 = 0.125*3 + 0.5 - 0.125*3 = 0.5
    // At u=0.25 with zero tangents: 3*(0.25)^2 - 2*(0.25)^3 = 0.1875 - 0.03125 = 0.15625
    const cubicTrack = new KeyframeTrack({
      boneIndex: 0,
      property: 'translation',
      interpolation: 'cubicspline',
      times: [0, 1],
      // [inTan0, val0, outTan0, inTan1, val1, outTan1]
      values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 0, 0, 0, 0],
    });
    cubicTrack.sampleInto(0.25, out, 0);
    expect(out[0]).toBeCloseTo(0.15625, 5);
    expect(out[1]).toBeCloseTo(0.3125, 5);
  });

  it('cross-fades smoothly without bind-pose leakage, supports partial-body layers, additive layers, and wrap modes', () => {
    const skel = new Skeleton('biped', [
      { name: 'Root', parentIndex: -1, restTranslation: { x: 0, y: 0, z: 0 } },
      { name: 'Arm', parentIndex: 0, restTranslation: { x: 1, y: 1, z: 0 } },
    ]);
    const inst = new SkeletonInstance(skel);
    const player = new AnimationPlayer('hero', inst);

    const clipA = new AnimationClip('a', 'ClipA', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [2, 0, 0, 2, 0, 0],
      }),
    ]);
    const clipB = new AnimationClip('b', 'ClipB', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [6, 0, 0, 6, 0, 0],
      }),
    ]);
    const upperWave = new AnimationClip('wave', 'UpperWave', [
      new KeyframeTrack({
        boneIndex: 1,
        property: 'translation',
        times: [0, 1],
        values: [1, 3, 0, 1, 3, 0],
      }),
    ]);
    const additiveBob = new AnimationClip('bob', 'AdditiveBob', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [0, 1, 0, 0, 1, 0],
      }),
    ]);

    player.addClip(clipA).addClip(clipB).addClip(upperWave).addClip(additiveBob);
    player.play('a');
    player.update(0.1);
    expect(inst.pose.translations[0]).toBeCloseTo(2, 5);

    // Cross-fade A (x=2) -> B (x=6) over 0.4s: at midpoint t=0.2s, x must be EXACTLY 4.0 (zero bind-pose x=0 leakage!)
    player.crossFadeTo('b', 0.4);
    player.update(0.2);
    expect(inst.pose.translations[0]).toBeCloseTo(4, 4);

    // Finish cross-fade -> A pruned, B at full weight (x=6)
    player.update(0.25);
    expect(inst.pose.translations[0]).toBeCloseTo(6, 4);
    expect(player.getActiveClipIds()).toEqual(['b']);

    // Partial-body layer 1 overrides Arm (bone 1) without affecting Root (bone 0)
    player.play('wave', { layer: 1, weight: 1 });
    player.play('bob', { layer: 2, blendMode: 'additive', weight: 0.5 });
    player.update(0.1);
    expect(inst.pose.translations[0]).toBeCloseTo(6, 4); // Root X kept from layer 0
    expect(inst.pose.translations[1]).toBeCloseTo(0.5, 4); // Root Y +0.5 from additive layer 2
    expect(inst.pose.translations[4]).toBeCloseTo(3, 4); // Arm Y overridden by layer 1

    // Once wrap mode fires onFinished callback cleanly
    let finishedId = '';
    const oneshot = new AnimationClip('hit', 'Hit', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 0.5],
        values: [0, 0, 0, 0, 2, 0],
      }),
    ]);
    player.stop();
    player.play(oneshot, {
      wrapMode: 'once',
      onFinished: (id) => {
        finishedId = id;
      },
    });
    player.update(0.6);
    expect(finishedId).toBe('hit');
    expect(inst.pose.translations[1]).toBeCloseTo(2, 5);
  });

  it('skins rest vertices and normals with CpuSkinner and computes tight dynamic AABB', () => {
    const skel = new Skeleton('two-bone', [
      { name: 'Base', parentIndex: -1, restTranslation: { x: 0, y: 0, z: 0 } },
      { name: 'Tip', parentIndex: 0, restTranslation: { x: 0, y: 1, z: 0 } },
    ]);
    const inst = new SkeletonInstance(skel);

    // Translate bone 1 by +2 on X (so delta from rest is (+2, 0, 0))
    inst.pose.setBoneTranslation(1, 2, 1, 0);
    inst.updateMatrices();

    // 2 vertices (stride 8: pos3 + norm3 + uv2)
    // v0: 100% bone 0 at (0,0,0), normal (0,1,0), uv (0.2, 0.3)
    // v1: 50% bone 0 + 50% bone 1 at (0,1,0), normal (0,1,0), uv (0.8, 0.9)
    const restVerts = new Float32Array([0, 0, 0, 0, 1, 0, 0.2, 0.3, 0, 1, 0, 0, 1, 0, 0.8, 0.9]);
    const outVerts = new Float32Array(restVerts.length);
    const joints = new Uint16Array([0, 0, 0, 0, 0, 1, 0, 0]);
    const weights = new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0]);

    const skinner = new CpuSkinner();
    const bounds = new AABB();
    skinner.skin(
      { restVertices: restVerts, strideFloats: 8, vertexCount: 2, joints, weights },
      inst.skinMatrices,
      outVerts,
      bounds,
    );

    // v0 stays at (0, 0, 0); v1 moves halfway along bone 1's +2 X delta -> (1, 1, 0)
    expect(outVerts[0]).toBeCloseTo(0, 5);
    expect(outVerts[8]).toBeCloseTo(1, 5);
    expect(outVerts[9]).toBeCloseTo(1, 5);
    // UVs preserved verbatim
    expect(outVerts[6]).toBeCloseTo(0.2, 5);
    expect(outVerts[14]).toBeCloseTo(0.8, 5);
    // Tight skinned AABB updated
    expect(bounds.min.x).toBeCloseTo(0, 5);
    expect(bounds.max.x).toBeCloseTo(1, 5);
    expect(bounds.max.y).toBeCloseTo(1, 5);
  });
});
