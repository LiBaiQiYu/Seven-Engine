# TAA 时域抗锯齿、L2 球谐光照探针 GI 与电影级 HDR 后处理 API 文档（Phase 3 · ADR-0021）

本文档说明 Seven-Engine Phase 3 在 `@ure/renderer-core` 与 `@ure/renderer-webgl2` 中提供的时域渲染、实时球谐全局光照（Light Probe GI）以及电影级 HDR 镜头与调色能力。

---

## 1. 时域抗锯齿（TAA）与相机运动向量

在 `renderer.environment.taa` 中开启 TAA：

```ts
const taa = renderer.environment.taa;
taa.enabled = true;
taa.jitterScale = 1.0; // Halton (2, 3) 亚像素抖动倍率
taa.jitterPeriod = 16; // 16 帧低差异序列周期
taa.historyWeight = 0.88; // 静止帧历史累积权重
taa.varianceGamma = 1.1; // 3×3 YCoCg 方差裁剪系数（越低越抗鬼影）
taa.sharpenStrength = 0.34; // 合成阶段自适应锐化（CAS），不回灌历史缓冲
taa.debugView = 'final'; // 可切换 'motion-vectors' 实时诊断运动向量
```

- `ForwardRenderer` 自动对主渲染相机施加 Halton 亚像素投影抖动，并向阴影、SSR、体积光与 TAA 传递未抖动 `unjitteredCamera`，确保静止相机运动向量精确归零。
- WebGL2 管线包含 **3×3 最近深度速度扩张**、**5-Tap Catmull-Rom 历史采样**、**Karis 亮度压缩 + 3×3 YCoCg 方差裁剪**，并在合成阶段集成无额外 FBO 的 **CAS 锐化**；开启 TAA 时自动关闭冗余 FXAA。

---

## 2. 3D 球谐光照探针体积（Light Probe GI · L2 SH）

创建 3D 探针网格并调用零依赖 CPU 分析/反弹烘焙器：

```ts
import { bakeIrradianceVolume, createIrradianceVolume } from '@ure/renderer-core';

const probeVolume = createIrradianceVolume({
  id: 'cornell-gallery-gi',
  boundsMin: { x: -6.4, y: 0.45, z: -6.4 },
  boundsMax: { x: 6.4, y: 5.75, z: 5.6 },
  gridX: 6,
  gridY: 3,
  gridZ: 6,
});

bakeIrradianceVolume(probeVolume, {
  sunDirection: renderer.environment.sun.direction,
  sunColor: renderer.environment.sun.color,
  sunIntensity: renderer.environment.sun.intensity,
  skyColor: renderer.environment.ambient.skyColor,
  groundColor: renderer.environment.ambient.groundColor,
  ambientIntensity: renderer.environment.ambient.intensity,
  bounceSurfaces: [
    {
      position: { x: -6.8, y: 2.6, z: -0.5 },
      normal: { x: 1, y: 0, z: 0 },
      albedo: { r: 0.96, g: 0.12, b: 0.09, a: 1 }, // 红色墙面间接溢色
      radius: 10.2,
      strength: 1.95,
      sunCoupled: true,
    },
  ],
  occluderBoxes: [
    { min: { x: -7.2, y: 6.2, z: -7.2 }, max: { x: 7.2, y: 6.8, z: -2.2 }, skyOcclusion: 0.86 },
  ],
});

renderer.environment.gi.enabled = true;
renderer.environment.gi.intensity = 1.25;
renderer.environment.gi.specularOcclusion = 0.78;
renderer.environment.gi.volume = probeVolume;
```

- **零额外纹理管理**：`GlLightProbeAtlas` 根据 `probeVolume.version` 自动按需通过 `texSubImage2D` 原地刷新（动态拖动太阳实时重烘焙 `< 0.5 ms` CPU，静态光照零每帧上传）。
- **室内镜面遮蔽**：每个探针同时编码 `skyVisibility`，自动压暗屋顶下室内金属/石材的室外天空镜面 IBL。

---

## 3. 电影级线性 HDR 后处理（景深、色差、胶片颗粒、色温调色）

在 `renderer.environment.postProcess` 中按需启用（默认全为 `0` / `false`，零额外开销）：

```ts
const pp = renderer.environment.postProcess;
pp.dofEnabled = true; // 线性 HDR 12-Tap Vogel Disk 光学散景景深
pp.dofFocusDistance = 9.6; // 对焦距离（米）
pp.dofFocusRange = 3.2; // 清晰焦深带宽（米）
pp.dofMaxBlur = 7.5; // 最大散景半径（像素）
pp.chromaticAberration = 0.14; // 径向镜头色差 [0, 1]
pp.filmGrain = 0.022; // 动态胶片颗粒 [0, 0.25]
pp.grainTime = elapsedSeconds;
pp.temperature = 0.08; // 色温 [-1 冷, +1 暖]
pp.tint = 0.0; // 色调 [-1 绿, +1 品红]
```

---

## 4. 实时交互演示

```bash
pnpm demo:gi         # 开发模式（http://127.0.0.1:5178）
pnpm demo:gi:build   # 生产构建
pnpm demo:gi:preview # 预览模式（http://127.0.0.1:4178）
```
