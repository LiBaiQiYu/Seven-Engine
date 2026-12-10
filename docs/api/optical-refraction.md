# 光学折射管线与背景快照 API（ADR-0014 · 阶段 A）

本文档介绍 `ADR-0014` 引入的通用背景快照拷贝原语、光学透镜折射材质参数与 `RefractionRenderPass`，可用于光学隐身角色、玻璃晶体、防护力场与透明透镜物体。

---

## 1. `Material` 通用折射参数

在 `@ure/renderer-core` 中，任何 `Material` 只需设置 `transmission > 0.001`，即自动路由至 `RefractionRenderPass`（默认不再写入 `OpaqueRenderPass` 与 `ShadowRenderPass`）：

```ts
import { Material } from '@ure/renderer-core';

const opticalCloakMat = new Material({
  id: 'mat:optical-cloak',
  shadingModel: 'pbr',
  baseColorTexture: characterAlbedoTex,
  normalTexture: opticalRippleNormalTex,
  normalScale: 0.65,
  roughness: 0.12,
  transmission: 0.9, // 0 = 实体，0.9 = 透镜式光学隐身（可运行时平滑插值！）
  ior: 1.32, // 折射率 [1.0, 2.4]
  refractionThickness: 0.88, // 屏幕空间光路偏移幅度 [0, 2]
  chromaticDispersion: 0.48, // R/G/B 棱镜微色散强度 [0, 1]
  fresnelRimColor: { r: 0.42, g: 0.9, b: 1.0, a: 1 },
  fresnelRimIntensity: 1.05,
  fresnelPower: 2.6,
  refractionTint: { r: 0.92, g: 0.98, b: 1.0, a: 1 },
  refractionDepthPrePass: true, // 开启硬件深度预写，彻底消除骨骼角色内部穿帮重影
});
```

---

## 2. 零 Feedback Loop 管线顺序与按需开销

`ForwardRenderer` 内置 Pass 顺序：

1. `ShadowRenderPass`（仅不透明 `opaqueItems`）
2. `OpaqueRenderPass`（写入 HDR `sceneTarget` + 可采样 `DEPTH_COMPONENT24` 深度纹理）
3. `SkyRenderPass`
4. **`RefractionRenderPass`**：
   - 若本帧 `refractionItems.length === 0`，直接跳过（**0 显存拷贝、0 Draw Call**）。
   - 否则调用 `backend.copyFramebuffer(sceneTarget, sceneCopyTarget, { color: true, depth: hasDepth })`，在 WebGL2 中使用 `gl.blitFramebuffer` 将背景拷贝到完全独立的 `sceneCopyTarget`（杜绝 WebGL2 FBO 读写环路）。
   - 对开启 `refractionDepthPrePass` 的网格先执行 `colorWrite: false, depthWrite: true` 深度预写（完整兼容 GPU 骨骼蒙皮 `u_jointMatrices`），再执行 `depthCompare: 'lequal'` 折射着色（带前景深度防污染校验与 R/G/B 色散采样）。
5. `TransparentRenderPass` → `ParticleRenderPass` → `DebugRenderPass` → `PostProcessRenderPass`（Bloom + ACES + FXAA）

---

## 3. 移动端三档自适应降级（`QualityProfile`）

| `QualityProfile.tier` | `environment.refraction.quality` | 快照分辨率                | 前景深度保护 | 三通道色散               |
| --------------------- | -------------------------------- | ------------------------- | ------------ | ------------------------ |
| `quality`             | `'full'`                         | 全分辨率（Color + Depth） | 开启         | 开启（3-tap RGB）        |
| `balanced`            | `'half'`                         | 半分辨率（Color）         | 关闭         | 单通道快速采样           |
| `performance`         | `'fallback'`                     | 0 拷贝（不分配快照 FBO）  | —            | 降级为轻量菲涅尔边缘半透 |
