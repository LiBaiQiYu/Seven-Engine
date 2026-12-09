# `@ure/animation` 骨骼动画系统 API 参考

自研通用、极低耦合、零热路径分配的骨骼动画系统（URE-TD-001 §13，详见 [ADR-0007](../adr/0007-animation-architecture-and-skinning-pipeline.md)）。

- 依赖边界：仅依赖 `@ure/math` 与 `@ure/core`，零 DOM / WebGL2 / Scene / Renderer / Assets 依赖。

---

## 1. 骨骼模板与实例 (`Skeleton` / `SkeletonInstance`)

```ts
import { Skeleton, SkeletonInstance } from '@ure/animation';

const skeleton = new Skeleton('hero-rig', [
  { name: 'Pelvis', parentIndex: -1, restTranslation: { x: 0, y: 0.9, z: 0 } },
  { name: 'Spine', parentIndex: 0, restTranslation: { x: 0, y: 0.35, z: 0 } },
  { name: 'RightArm', parentIndex: 1, restTranslation: { x: 0.4, y: 0.3, z: 0 } },
]);

const instance = new SkeletonInstance(skeleton);
instance.updateMatrices();
// 连续列主序 Float32Array(boneCount * 16)，可直接传给 RenderSubmissionItem.jointMatrices 或 CpuSkinner
const matrices: Float32Array = instance.skinMatrices;
```

- `Skeleton` 自动计算父先于子的拓扑求值顺序（即使 glTF `joints` 数组乱序），检测循环依赖，并在未提供 `inverseBindMatrix` 时自动由绑定姿态求逆生成。

---

## 2. 关键帧与动画片段 (`KeyframeTrack` / `AnimationClip`)

完整支持 glTF 2.0 三种插值模式：`'step'`、`'linear'`（旋转自动采用最短路径四元数 `slerp`）、`'cubicspline'`（Hermite 切线样条）。

```ts
import { AnimationClip, KeyframeTrack } from '@ure/animation';

const waveClip = new AnimationClip('wave', 'Wave', [
  new KeyframeTrack({
    boneIndex: skeleton.findBoneIndex('RightArm'),
    property: 'rotation',
    interpolation: 'linear',
    times: [0, 0.5, 1.0],
    values: [0, 0, 0, 1, 0, 0, 0.7071, 0.7071, 0, 0, 0, 1],
  }),
]);
```

---

## 3. 播放器与动画混合 (`AnimationPlayer`)

- 支持多轨道分层混合（`layer`）、`override` 与 `additive` 混合模式、无绑定姿态泄漏的平滑 `crossFadeTo(clip, duration)`、以及 `'loop' | 'once' | 'ping-pong'` 循环模式。

```ts
import { AnimationPlayer } from '@ure/animation';

const player = new AnimationPlayer('hero', instance);
player.addClip(idleClip).addClip(waveClip);
player.play('idle');

// 0.35s 平滑 CrossFade 切换至 Wave
player.crossFadeTo('wave', 0.35);

// 局部上肢分层叠加（Layer 1 仅覆盖包含轨道的骨骼）
player.play(upperArmWaveClip, { layer: 1, weight: 1, fadeInDuration: 0.2 });

player.update(1 / 60);
```

---

## 4. CPU 蒙皮与 GPU 硬件蒙皮

- **CPU 蒙皮 (`CpuSkinner` 实现 `ISkinner`)**：无骨骼数量上限，零分配更新顶点位置、法线及动态 `AABB`。
- **GPU 硬件蒙皮 (`@ure/renderer-core` + `@ure/renderer-webgl2`)**：
  - 将 `SkeletonInstance.skinMatrices` 传入 `RenderSubmissionItem.jointMatrices`。
  - WebGL2 后端在 `SHARED_VERTEX_SHADER` 与 `SHADOW_DEPTH_VERTEX_SHADER` 中同时执行 4 权重 GPU 蒙皮（`MAX_GPU_SKIN_JOINTS = 48`），使蒙皮角色在 PBR 光照与方向光 PCF 阴影中实时同步变形。

---

## 5. 引擎生命周期集成 (`AnimationModule` / `ANIMATION_TOKEN`)

```ts
import { ANIMATION_TOKEN, AnimationModule } from '@ure/animation';

engine.registerModule(new AnimationModule({ updatePhase: 'update' }));
await engine.initialize();
engine.resolve(ANIMATION_TOKEN).register(player);
```
