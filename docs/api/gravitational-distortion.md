# 引力奇点物理场与屏幕空间光学扭曲 API（ADR-0015 · 阶段 B）

本文档介绍 `ADR-0015` 引入的三项通用能力：`SingularityField` 软化引力奇点场、`ParticleEmitter.externalForceFn` 粒子外力采样，以及 `shadingModel: 'distortion'` + `DistortionRenderPass` 半分辨率光学引力透镜管线。

---

## 1. `@ure/physics` — `SingularityField` 与 `sampleAcceleration`

`SingularityField` 采用软化核引力曲线（在 `coreRadius` 处达到峰值、中心点 `r = 0` 处平滑归零），结合切向旋涡、赤道面收束与速度阻尼捕捉，确保刚体与粒子稳定螺旋吸入而不产生奇点数值爆炸：

```ts
import { SingularityField } from '@ure/physics';

const blackHoleField = new SingularityField({
  center: { x: 4, y: 1.8, z: -4 },
  radius: 9.2,
  coreRadius: 0.95,
  pullStrength: 52,
  swirlStrength: 30,
  equatorialPull: 22,
  damping: 2.3,
  maxAcceleration: 76,
});
physicsWorld.addForceField(blackHoleField);
```

---

## 2. `@ure/particles` — 零耦合外力场回调

`@ure/particles` 不依赖 `@ure/physics`，应用层可通过 `externalForceFn` 将粒子系统接入同一个 `SingularityField`：

```ts
const emitter = new ParticleEmitter({
  id: 'accretion-disk',
  maxParticles: 240,
  externalForceFn: (px, py, pz, vx, vy, vz, outAcc) => {
    scratchPos.set(px, py, pz);
    scratchVel.set(vx, vy, vz);
    blackHoleField.sampleAcceleration(scratchPos, scratchVel, outAcc);
  },
});
```

---

## 3. `@ure/renderer-core` / WebGL2 — 通用光学扭曲与引力透镜材质

任何 3D 代理网格（如球体）只需赋予 `shadingModel: 'distortion'` 材质，即自动进入半分辨率 `DistortionRenderPass`（受主场景深度纹理遮挡，并在 `PostProcess` Bloom 前完成带微色散的引力弯曲与爱因斯坦光环注入）：

```ts
import { Material } from '@ure/renderer-core';

const lensMat = new Material({
  id: 'mat:gravitational-lens',
  shadingModel: 'distortion',
  distortionStrength: 1.65,
  distortionSwirl: 3.4,
  distortionHorizonRadius: 0.25, // 设 0 可用于纯冲击波/热浪扭曲（无暗核）
  distortionRingColor: { r: 0.54, g: 0.32, b: 1.25, a: 1 },
  distortionRingIntensity: 2.85,
  distortionChromatic: 0.78,
});
```
