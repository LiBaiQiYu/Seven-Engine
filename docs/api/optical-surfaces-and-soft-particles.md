# 深度感知光学表面、技能热浪与软粒子 API 指南（ADR-0016）

本指南说明如何使用 `@ure/renderer-core` 与 `@ure/renderer-webgl2` 提供的四项通用实时视觉能力：

1. **面折射（Planar Water Refraction）**：`refractionStyle: 'water'`
2. **护盾气泡（Energy Shield Bubble）**：`refractionStyle: 'shield'`
3. **技能热浪 / 冲击波（Heatwave & Shockwave）**：`shadingModel: 'distortion'` + `distortionMode: 'heatwave' | 'shockwave'`
4. **深度柔边软粒子（Soft Particles）**：`InstancedBillboardBatch.softFadeDistance`

---

## 1. 面折射（水面 / 浅滩 / 水晶平面）

在 `Material` 上设置 `transmission > 0` 与 `refractionStyle: 'water'`，即可将平面网格路由至 `RefractionRenderPass`，基于场景深度快照实现波纹法线扰动、浅水岸边折射衰减、Beer-Lambert 水深颜色吸收、水下焦散微光与岸线浪花：

```ts
import { Material } from '@ure/renderer-core';

const waterMat = new Material({
  id: 'mat:river-water',
  shadingModel: 'pbr',
  baseColor: { r: 0.08, g: 0.42, b: 0.56, a: 1 },
  roughness: 0.1,
  transmission: 0.92,
  ior: 1.33,
  refractionStyle: 'water',
  refractionThickness: 0.95,
  chromaticDispersion: 0.28,
  refractionWaveScale: 1.35,
  refractionWaveStrength: 0.72,
  depthAbsorption: 1.7,
  refractionTint: { r: 0.74, g: 0.96, b: 1.0, a: 1 },
  intersectionEdgeWidth: 0.34,
  intersectionEdgeColor: { r: 0.9, g: 0.98, b: 1.0, a: 1 },
  intersectionEdgeIntensity: 1.05,
  refractionDepthPrePass: false,
});

// 每帧驱动波纹流动
waterMat.refractionPhase += dt;
```

---

## 2. 护盾气泡（曲面折射 + 六边形能量网 + 地形相交 HDR 光圈）

设置 `refractionStyle: 'shield'`，渲染器会自动计算三平面无缝六边形蜂窝网（无球极拉伸）、垂直能量扫描波，以及与地形/台阶/石柱相交处的 HDR 轮廓发光：

```ts
const shieldMat = new Material({
  id: 'mat:energy-shield',
  shadingModel: 'pbr',
  transmission: 0.9,
  ior: 1.2,
  refractionThickness: 0.56,
  chromaticDispersion: 0.36,
  refractionStyle: 'shield',
  refractionWaveScale: 1.1,
  refractionWaveStrength: 0.45,
  fresnelRimColor: { r: 0.28, g: 0.92, b: 1.5, a: 1 },
  fresnelRimIntensity: 1.45,
  fresnelPower: 2.4,
  intersectionEdgeWidth: 0.72,
  intersectionEdgeColor: { r: 0.4, g: 1.38, b: 2.0, a: 1 },
  intersectionEdgeIntensity: 2.25,
  refractionDepthPrePass: false,
});
```

> 建议对单层凸球体护盾关闭 `refractionDepthPrePass`，从而既无自穿插重影，又保持护盾内部角色与粒子可见。

---

## 3. 技能热浪与扩张冲击波（`DistortionRenderPass` 多模式）

复用半分辨率 `DistortionRenderPass`，通过 `distortionMode` 区分三种场型：

| `distortionMode`   | 光学特征                                            | 适用场景                     |
| ------------------ | --------------------------------------------------- | ---------------------------- |
| `'vortex'`（默认） | 径向弯曲 + 切向旋涡 + 史瓦西黑核 + 爱因斯坦光子环   | 引力黑洞、时空漩涡           |
| `'shockwave'`      | 径向压力波峰折射 + 可选 HDR 边缘波环（无黑核）      | 爆炸冲击波、技能扩散环       |
| `'heatwave'`       | 世界空间上升热对流湍流 + 柔和视角边缘衰减（无硬边） | 烈焰热柱、熔岩热浪、蒸汽热雾 |

```ts
const heatwaveMat = new Material({
  id: 'mat:thermal-heatwave',
  shadingModel: 'distortion',
  distortionMode: 'heatwave',
  distortionNoiseScale: 1.5,
  distortionStrength: 2.35,
  distortionChromatic: 0.55,
  distortionRingIntensity: 0, // 纯折射热空气，可与黑洞紫色光子环同屏共存
});
```

---

## 4. 软粒子（Depth-Softened Billboards）

只需在提交给 `ForwardRenderer.renderFrame` 的 `InstancedBillboardBatch` 上设置 `softFadeDistance`（世界米）：

```ts
billboardBatches.push({
  id: 'arena:river-soft-mist',
  instanceData: emitter.getActiveInstanceSlice(),
  instanceCount: emitter.activeCount,
  texture: softParticleTex,
  blendMode: 'alpha',
  softFadeDistance: 1.25, // 距地形/石柱/岸线 1.25m 内执行 smoothstep 深度平滑淡出
});
```

- 当帧已存在折射物体时，自动复用 `RefractionRenderPass` 的深度快照，**零额外 `blitFramebuffer`**。
- 当帧无折射物体时，仅执行一次只拷贝深度的 `copyFramebuffer(..., { color: false, depth: true })`。
- 在 `performance` 画质档自动跳过深度采样，保持移动端零额外带宽开销。
