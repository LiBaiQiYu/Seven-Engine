# CSM 级联阴影、体积光雾与深度贴花 API 文档（Phase 2 · ADR-0020）

本文档说明 Seven-Engine Phase 2 在 `@ure/renderer-core` 与 `@ure/renderer-webgl2` 中提供的核心实时视觉与大气光照能力。

---

## 1. 级联阴影贴图（2×2 Atlas CSM）与接触阴影

在 `renderer.environment.shadows` 中开启 CSM 与屏幕空间接触阴影：

```ts
renderer.environment.shadows.enabled = true;
renderer.environment.shadows.technique = 'csm';
renderer.environment.shadows.cascadeCount = 3; // 支持 2..4 级，自动打包至单张 2x2 深度图集
renderer.environment.shadows.resolution = 2048; // 每象限 1024x1024
renderer.environment.shadows.csmMaxDistance = 68;
renderer.environment.shadows.csmBlendFraction = 0.14;
renderer.environment.shadows.normalBias = 0.032;

// 屏幕空间接触阴影（弥补阴影偏移造成的近场细节漂浮）
renderer.environment.shadows.contactShadowsEnabled = true;
renderer.environment.shadows.contactShadowLength = 0.52;
renderer.environment.shadows.contactShadowIntensity = 0.68;
```

- **零旋转闪烁**：每级视锥体切片使用旋转不变外接球 + 象限纹素对齐（Texel Snapping）。
- **与单图阴影兼容**：将 `technique` 切回 `'pcf'` 即可零成本回退至单张方向光阴影贴图。

---

## 2. 体积雾、局部雾体与阴影耦合体积光柱（God Rays）

在 `renderer.environment.volumetricFog` 中配置大气高度雾、单次散射光柱与局部雾体：

```ts
import { createLocalFogVolume } from '@ure/renderer-core';

const vf = renderer.environment.volumetricFog;
vf.enabled = true;
vf.density = 0.011;
vf.heightFalloff = 6.2;
vf.sunScattering = 1.65;
vf.anisotropyForward = 0.76; // 双瓣 Henyey-Greenstein 主前向散射
vf.anisotropyBack = 0.24; // 侧向填充瓣
vf.phaseClamp = 1.35; // 防直视太阳过曝
vf.steps = 24; // 随 QualityProfile 自动缩放（0 / 16 / 24 / 36）

// 局部灰尘/魔法雾体（最多 4 个，支持 box 与 sphere）
vf.volumes.push(
  createLocalFogVolume(
    { x: 0, y: 4.1, z: 0 },
    { x: 9.2, y: 4.8, z: 12.6 },
    {
      shape: 'box',
      densityMultiplier: 4.6,
      ambientScale: 0.22,
      tint: { r: 1.0, g: 0.9, b: 0.72, a: 1 },
    },
  ),
);
```

- **5 阶段管线**：半分辨率点采样线性深度 -> 半分辨率二次方步进 + IGN 抖动 + 单点硬阴影采样 -> 双遍深度感知双边模糊 -> 全分辨率 4-Tap 深度双边上采样并在 Bloom / ACES 之前进行线性 HDR 合成。
- **降级策略**：`QualityTier = 'performance'` 时 `volumetricSteps = 0`，自动无缝回退至零步进解析高度雾。
- **诊断视图**：`vf.debugView = 'volumetric-only'` 仅输出独立体积散射缓冲，便于快速排查光柱衰减与雾体边界。

---

## 3. 深度投影盒贴花（Depth-Projected Box Decals）

将 `DecalDesc[]` 作为 `renderer.renderFrame(...)` 的第 8 参数传入即可实时投射：

```ts
const decals: DecalDesc[] = [
  {
    id: 'altar-rune',
    position: { x: 0, y: 0.55, z: -2.15 },
    size: { x: 4.6, y: 2.4, z: 4.6 },
    pattern: 'rune-circle', // 'texture' | 'rune-circle' | 'scorch' | 'crack' | 'puddle' | 'impact-ring'
    emissiveColor: { r: 1.0, g: 0.72, b: 0.24, a: 1 },
    emissiveIntensity: 2.35,
    angleFade: 0.22,
    phase: elapsedSeconds,
    layerOrder: 10,
  },
  {
    id: 'rain-puddle',
    position: { x: 1.45, y: 0.05, z: 4.35 },
    size: { x: 5.4, y: 1.2, z: 4.6 },
    pattern: 'puddle',
    roughnessOverride: 0.045,
    wetnessBoost: 0.8, // 写入 MRT COLOR_ATTACHMENT1，自动接入 Hi-Z SSR 倒影
    lifetime: 26,
    age: elapsedAge,
  },
];

renderer.renderFrame(cameraSnap, viewport, items, undefined, 0xffffffff, billboards, null, decals);
```

- `DecalRenderPass` 复用 Phase 1 `ScreenSpaceDataPipeline` 只读深度快照重构世界坐标，天然无 Z-fighting，可无缝贴合台阶、斜面与地形起伏。
- 使用 `CULL_FACE(FRONT)` 渲染单位投影盒背面，相机进入投影盒内部时也不会发生贴花裁切消失。

---

## 4. 实时交互演示

```bash
pnpm demo:atmosphere         # 开发模式（http://127.0.0.1:5177）
pnpm demo:atmosphere:build   # 生产构建
pnpm demo:atmosphere:preview # 预览模式（http://127.0.0.1:4177）
```
