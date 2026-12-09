# M5 — `@ure/particles` 粒子系统、GPU Instancing、Bloom & FXAA API 参考

低耦合、零 GC 粒子系统与多阶段 HDR 后处理管线（URE-TD-001 §9.7 / §9.8 / §14，详见 [ADR-0009](../adr/0009-particles-instancing-and-advanced-postprocess.md)）。

---

## 1. 粒子发射器与零 GC SoA 模拟 (`@ure/particles`)

- 依赖边界：仅依赖 `@ure/math` 与 `@ure/core`，零 Scene / Renderer / Physics / Terrain / DOM 依赖。

```ts
import {
  PARTICLES_TOKEN,
  ParticleEmitter,
  ParticleModule,
  createEmberFountainConfig,
} from '@ure/particles';

engine.registerModule(new ParticleModule());
await engine.initialize();

const particles = engine.resolve(PARTICLES_TOKEN);
const emitter = new ParticleEmitter(
  createEmberFountainConfig(
    'embers',
    { x: 0, y: 0.2, z: 0 },
    // 可选：通过函数回调接入地形碰撞，零包间依赖
    (x, _y, z) => terrain.getHeightAt(x, z) + 0.04,
  ),
);
particles.addEmitter(emitter);
emitter.burst(150);
```

- `ParticleModule` 自动监听 `display:quality-changed` 并按 `QualityProfile.maxParticles`（`performance: 256`、`balanced: 1024`、`quality: 4096`）动态分配各发射器粒子预算。

---

## 2. GPU Instanced 批量渲染与 Transform Feedback 原型

- **GPU 实例化批次提交 (`@ure/renderer-core`)**：
  - 将 `emitter.getActiveInstanceSlice()`（12 float/粒子）封装为 `InstancedBillboardBatch` 传入 `ForwardRenderer.renderFrame(..., billboardBatches)`。
  - `ParticleRenderPass` 使用单次 `gl.drawElementsInstanced` 绘制整批粒子，支持 `'additive'`（发光火花/魔法）与 `'alpha'`（烟雾/雪花）混合模式及 `tilesX × tilesY` 序列帧动画。
- **WebGL2 Transform Feedback GPU 粒子原型 (`@ure/renderer-webgl2`)**：
  - `WebGL2TransformFeedbackParticles` 通过双缓冲 Ping-Pong VBO + `gl.RASTERIZER_DISCARD` + `gl.beginTransformFeedback(gl.POINTS)` 在 GPU 端并行推进粒子位置/速度/寿命与地面反弹。

---

## 3. HDR Bloom 泛光、FXAA 3.11 与高级阴影接口

`ForwardRenderer.environment.postProcess` 支持独立开关：

- `bloomEnabled` / `bloomThreshold` / `bloomIntensity` / `bloomRadius`：半分辨率软膝亮部提取 + 水平/垂直分离高斯模糊，在色调映射前叠加进 HDR 场景。
- `fxaaEnabled`：在 Tone Mapping 与 Gamma 编码后的 sRGB 缓冲上执行 5-tap FXAA 3.11 边缘抗锯齿。
- **高级阴影契约**：`computeShadowCascadeSplits(near, far, count, lambda)` 与 `IShadowProjectionStrategy` 为多级联阴影（CSM）提供标准 PSSM 分割算法与接口。
