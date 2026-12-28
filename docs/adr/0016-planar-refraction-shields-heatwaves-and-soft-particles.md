# ADR-0016: 深度感知光学表面（面折射与护盾气泡）、多模式屏幕空间扭曲（热浪/冲击波）与软粒子管线

- **Status:** Accepted
- **日期**：2026-12-10
- **关联文档**：`URE-TD-001` §9.4 / §9.5 / §9.8 / §14、`ADR-0014`、`ADR-0015`

---

## 1. 背景与问题

在 `ADR-0014`（场景背景抓帧 + 透镜光学折射）与 `ADR-0015`（物理奇点引力场 + 半分辨率屏幕空间扭曲）基础上，现代 2.5D/3D 实时游戏（MOBA / ARPG / 动作游戏）还普遍需要四类高频视觉基础能力：

1. **面折射（Planar / Surface Refraction）**：河流、浅滩、水晶地板等大面积平面介质，需要动态双层波纹法线扰动、基于真实水深的 Beer-Lambert 颜色吸收、浅水岸边折射平滑衰减与接触浪花（Shoreline Foam）。
2. **护盾气泡（Optical Energy Shield Bubble）**：球形/穹顶能量护盾，需要曲面折射 + 程序化六边形能量蜂窝与扫描波 + **场景深度相交高亮缝（Depth Intersection Glow）**，使护盾与不规则地面、台阶、石柱相交处呈现清晰立体的 HDR 能量轮廓线。
3. **技能热浪 / 冲击波（Ability Heatwave & Shockwave）**：烈焰法阵、熔岩热柱、冲击波扩散等，需要复用半分辨率 `DistortionRenderPass` 叠加上升热对流折射扰动或径向扩张压力波，同时与黑洞引力透镜共存而不互相覆盖发光颜色。
4. **软粒子（Depth-Softened Soft Particles）**：雾气、火焰、烟尘等 Billboard 粒子在切入地形斜坡、岸线或石柱时不能出现生硬的直线硬切边，必须依据线性场景深度差平滑淡出。

若为这四类特效各自新增独立 FBO 抓帧或专用 Shader Program，会导致带宽倍增、渲染管线碎片化及移动端掉帧。

---

## 2. 架构决策

### 2.1 统一深度感知光学表面（扩展 `RefractionRenderPass` 与 `Material`）

不增加新 Shader Program，在 `Material`（`@ure/renderer-core`）上以正交、通用、零业务耦合参数扩展 `RefractionStyle = 'lens' | 'water' | 'shield'`（默认 `'lens'`，完全向后兼容 `ADR-0014`）：

- `refractionStyle`: `'lens' | 'water' | 'shield'`
- `refractionPhase`: 驱动波纹流动与护盾扫描波的动画相位（秒）
- `refractionWaveScale` / `refractionWaveStrength`: 空间频率与波纹/蜂窝法线扰动幅度
- `depthAbsorption`: Beer-Lambert 深度吸收系数（用于浅水到深水渐变）
- `intersectionEdgeWidth` / `intersectionEdgeColor` / `intersectionEdgeIntensity`: 基于线性场景深度差 `deltaDepth = linearZ(sceneDepth) - linearZ(fragDepth)` 驱动的接触边缘效果——在水面模式下表现为岸线浪花，在护盾模式下表现为地面/障碍物 HDR 相交光带。

### 2.2 统一线性深度重建（兼容透视与正交相机）

在 `@ure/renderer-webgl2` 的 `shader-chunks.ts` 中新增 `LINEAR_DEPTH_CHUNK`，统一处理 WebGL2 透视投影与正交投影下的深度线性化（`u_cameraNearFar`、`u_isOrtho`），同时服务于：

- `REFRACTION_FRAGMENT_SHADER`（水深吸收、岸边折射衰减与护盾深度相交缝）
- `BILLBOARD_INSTANCED_FRAGMENT_SHADER`（软粒子深度淡出）

### 2.3 多模式屏幕空间扭曲（扩展 `DistortionRenderPass`）

在 `Material` 上新增 `DistortionMode = 'vortex' | 'shockwave' | 'heatwave'`（默认 `'vortex'`，完全兼容 `ADR-0015` 黑洞引力透镜）与 `distortionNoiseScale`：

- `'vortex'`：黑洞引力透镜（史瓦西事件视界 + 径向弯曲 + 切向旋涡 + 爱因斯坦光子环）。
- `'shockwave'`：扩张压力波（径向波峰折射 + 可选 HDR 能量波环，`coreMask = 0`）。
- `'heatwave'`：上升热对流热浪（世界空间多频上升正弦湍流 + 柔和视线边缘衰减，无硬边；默认 `ringIntensity = 0` 仅输出纯折射位移，可与黑洞紫色光子环同屏叠加且互不抢占 `ringColor`）。

`DistortionRenderPass` 调整为仅当 `mat.distortionRingIntensity > maxRingIntensity`（严格大于）时更新主发光色调，确保零发光纯热浪不会覆盖并发黑洞的爱因斯坦环色。

### 2.4 零冗余抓帧的深度软粒子（扩展 `InstancedBillboardBatch` 与 `ParticleRenderPass`）

- 在 `InstancedBillboardBatch` 新增可选 `softFadeDistance?: number`（世界米，默认 `0` 关闭，零额外开销）。
- 在 `ForwardRenderer` 与 `RenderPassContext` 中维护帧内 `sceneDepthCopyValid` 标志：
  - 若当帧 `RefractionRenderPass` 已执行 `{ color: true, depth: true }` 抓帧，则 `ParticleRenderPass` 直接复用该只读深度快照（**零额外 `blitFramebuffer`**）。
  - 若当帧无折射物体但存在 `softFadeDistance > 0` 的粒子批次，`ParticleRenderPass` 在绘制前仅执行一次只拷贝深度的 `copyFramebuffer(sceneTarget, sceneCopyTarget, { color: false, depth: true })`。
- `GlBillboardInstancedRenderer` 将深度快照绑定至纹理单元 8，执行平滑 `smoothstep` 深度柔边并在绘制后立即解绑，杜绝 WebGL2 FBO Feedback Loop。

---

## 3. 边界与约束

- **零游戏业务侵入**：所有参数（`refractionStyle`、`distortionMode`、`softFadeDistance` 等）均为通用图形光学与深度概念，不引入任何具体英雄/技能/地图规则到 `packages/*`。
- **低画质回退**：当 `refraction.quality === 'fallback'` 或禁用后处理时，水面/护盾自动回退至轻量化 Fresnel 半透明渲染，软粒子自动跳过深度采样保持原速绘制。
- **跨后端契约一致**：新增字段均位于 `@ure/renderer-core` 公共契约中并保持可选向后兼容，`MockRenderBackend` 与 `@ure/renderer-webgpu` 无需破坏性变更即可通过全部契约测试。

---

## 4. 验收标准

1. `pnpm verify`（`check:arch` 0 警告 + `typecheck` + `lint` + `format:check` + 全部单元/契约/集成测试）全绿。
2. 在 `apps/examples/elevation-arena` 中同时实机验证：
   - 中央河道**面折射**（动态波纹折射水底鹅卵石 + 深浅水渐变 + 岸线浪花）；
   - `[G]` **护盾气泡**（曲面折射 + 六边形能量网 + 紧贴斜坡/台阶/地面起伏的 HDR 相交光圈）；
   - `[H]` **烈焰热浪**（上升热空气折射波纹 + 初始冲击波 + 软火焰烟尘）；
   - 河道晨雾与火焰**软粒子**（切入地形/石柱/岸线无任何硬切边）；
   - 且可与 `[R]` 引力黑洞、`[T]` 光学隐身同屏稳定流畅运行。
