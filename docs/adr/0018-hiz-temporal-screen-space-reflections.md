# ADR-0018: 基于 Hi-Z 深度金字塔与历史帧稳定的屏幕空间反射（SSR）管线

- **Status:** Accepted
- **日期**：2026-12-10
- **关联文档**：`URE-TD-001` §9.4 / §9.5 / §9.8、`ADR-0006`、`ADR-0014`、`ADR-0017`

---

## 1. 背景与目标

前向渲染管线已具备 PBR 解析 IBL、动态阴影、平面折射（`ADR-0016`）与 Gerstner 流体水体（`ADR-0017`）。为使**金属地面、湿润积水路面、玻璃与动态水面**能够准确反射场景中的实时发光体、建筑立柱、角色与环境细节，需要构建一套高性能、无重影、跨画质档位可扩展的**屏幕空间反射（Screen-Space Reflections, SSR）**管线，满足以下核心能力：

1. **零额外几何绘制的 MRT 表面缓冲**：利用 WebGL2 核心多渲染目标（`COLOR_ATTACHMENT0` HDR 颜色 + `COLOR_ATTACHMENT1` 八面体编码世界法线 / 粗糙度 / 反射率掩码），在不增加场景 Draw Call 的前提下获取法线贴图、湿润积水与 Gerstner 波浪的逐像素法线与粗糙度。
2. **Hi-Z 深度金字塔加速射线搜索**：每帧构建多级保守最小深度金字塔（优先 `R32F` 24-bit 完整精度，驱动不支持时自动回退至 `RGBA8` 双通道 16-bit 编码），在粗层级大步跨过空旷空间，遇深度占用后降级精细步进并配合 4 步二分精炼，显著减少射线步数并杜绝漏穿薄物体。
3. **粗糙度控制反射模糊**：结合时域 Interleaved Gradient Noise (IGN) 抖动与法线/深度感知双边分离高斯模糊（`H-Blur -> V-Blur`），实现镜面锐利反射到拉丝金属/湿润石材柔和光泽的自然连续过渡且无边缘渗色。
4. **物理 Fresnel 反射权重**：基于 Schlick-Roughness Fresnel 公式加权融合屏幕空间反射与解析 IBL，在掠射角、金属与湿润积水区域呈现物理一致的反射增强，并直接汇入后续 HDR Bloom + ACES + FXAA。
5. **屏幕边缘渐隐（Screen-Edge Fade）**：在视口四边平滑衰减命中置信度，消除被反射物体滑出屏幕边缘时的硬截断突变。
6. **历史帧反射稳定性（Temporal Reprojection + 3×3 邻域方差裁剪）**：记录上一帧 `prevViewProjection` 与历史 SSR 缓冲，对反射点重投影并执行 3×3 邻域 AABB 裁剪（Variance Clamping），在抑制粗糙表面抖动噪点的同时消除镜头旋转与物体运动时的拖尾重影。
7. **材质湿润度与程序化积水扩展**：在 `Material` 上新增 `wetness`、`wetPuddleScale`、`ssrIntensity`，支持在普通 PBR 地面上直接生成干燥粗糙石材与镜面积水并存的雨后湿润路面，并支持水体（`shadingModel: 'water'`）天然融入 SSR。

---

## 2. 架构决策

### 2.1 渲染管线位置与 MRT 保护

```text
Shadow -> Opaque (MRT: Color + Surface) -> Sky (MRT: Color + Zero-Refl)
       -> Water (MRT: Color + WaveSurface) -> Refraction (MRT: Color + GlassSurface)
       -> Transparent -> Particles (DrawBuffer0 Only) -> Distortion -> Debug (DrawBuffer0 Only)
       -> PostProcess:
            0a. Underwater (optional)
            0b. Distortion Resolve (optional)
            0c. Hi-Z Min-Depth Pyramid -> Hi-Z SSR Trace -> Roughness Bilateral Blur
                -> Temporal Reprojection + 3x3 Clamp -> Fresnel HDR Composite (optional)
            1.  Half-Res Separable HDR Bloom (reflecting bright neon/lights naturally blooms!)
            2.  ACES Tone Mapping + Color Grading + Vignette
            3.  FXAA 3.11
```

- 仅当 `environment.ssr.enabled === true` 且开启后处理时，`sceneTarget` 才分配 2 个颜色附件；关闭 SSR 时严格维持 1 个颜色附件（零显存与带宽开销）。
- `ParticleRenderPass` 与 `DebugRenderPass` 在混合绘制前将 `gl.drawBuffers` 临时限定为 `[COLOR_ATTACHMENT0]`，绘制后恢复，杜绝半透明粒子破坏 `COLOR_ATTACHMENT1` 中的八面体压缩法线。

### 2.2 公共契约扩展（`@ure/renderer-core`）

- 新增 `SsrConfig`（挂载于 `RenderEnvironment.ssr`，默认 `enabled: false` 保持已有场景零额外开销与 100% 向后兼容）：
  - `enabled`、`halfResolution`、`maxSteps`、`maxDistance`、`thickness`、`maxRoughness`、`intensity`、`edgeFade`、`blurRadius`、`temporalBlend`、`hiZEnabled`、`debugView: 'final' | 'ssr-only' | 'hiz-depth' | 'normals-roughness'`。
- 在 `Material` 新增通用物理表面属性：`wetness`（`[0, 1]`）、`wetPuddleScale`（`[0, 16]`）、`ssrIntensity`（`[0, 2]`）。
- `ForwardRenderer.applyQualityProfile` 自动联动画质档位：
  - `quality`：全分辨率 Hi-Z SSR（48 步 + 时域稳定）
  - `balanced`：半分辨率 Hi-Z SSR（32 步 + 时域稳定）
  - `performance`：自动关闭 SSR

### 2.3 FBO 零反馈闭环与资源生命周期

- Hi-Z 金字塔逐级降采样时显式设置 `TEXTURE_BASE_LEVEL = TEXTURE_MAX_LEVEL = mip - 1` 仅读上一层级并写入当前层级，生成后复位 `0..maxMip`。
- 历史帧缓冲采用独立 `historyA / historyB` 双缓冲 Ping-Pong，在视口尺寸变化、SSR 开关切换或 `webglcontextlost` 时自动清空重置，并在 `dispose()` 时 100% 释放全部 FBO、纹理与 Program。

---

## 3. 验收标准

1. `pnpm verify`（`check:arch` 0 警告、`typecheck`、`lint`、`format:check`、全部单元测试与契约测试）全绿，且验证 SSR 零 GPU 泄漏。
2. 在独立演示 `apps/examples/ssr-showcase`（`pnpm demo:ssr`）与 `apps/examples/fluid-ocean` 中通过实机 Chromium WebGL2 验证：
   - 镜面/金属粗糙度梯度地面清晰展现**粗糙度控制反射模糊**；
   - 雨后湿润积水地面展现**干燥哑光与积水镜面并存**；
   - 水面与发光体在掠射角呈现**Fresnel 权重变化**与**四边屏幕边缘渐隐**；
   - 镜头旋转中**历史帧稳定无拖影无闪烁**；
   - 调试视图可实时切换查看 **仅 SSR 反射**、**Hi-Z 深度金字塔** 与 **屏幕空间法线/粗糙度**。
