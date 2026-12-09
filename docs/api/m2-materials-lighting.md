# M2 — Materials, Lighting, Shadows & Post-Process API 参考

本阶段在保持后端无关分层边界（`@ure/renderer-core` 零 WebGL2/DOM 引用）的前提下，将 URE 正向渲染管线升级至现代实时 PBR 渲染能力（详见 [ADR-0006](../adr/0006-m2-pbr-shadows-and-postprocess-architecture.md)）。

---

## 1. Metallic-Roughness PBR 材质 (`@ure/renderer-core`)

`Material` 默认着色模型升级为 `'pbr'`（同时向下兼容 `'lit-basic'` 与 `'unlit'`）：

```ts
import { Material } from '@ure/renderer-core';

const metalCrate = new Material({
  id: 'mat.crate',
  shadingModel: 'pbr',
  baseColor: { r: 0.92, g: 0.5, b: 0.18, a: 1 },
  baseColorTexture: checkerTex,
  normalTexture: renderer.createNormalMapTexture('tex.bevel', 128, 4, 2.4),
  normalScale: 1.25,
  metallic: 0.25,
  roughness: 0.35,
  metallicRoughnessTexture: null, // glTF 2.0 通道约定：G = roughness, B = metallic
  occlusionTexture: null, // R 通道环境光遮蔽
  occlusionStrength: 1.0,
  emissiveColor: { r: 0, g: 0, b: 0, a: 1 },
  emissiveTexture: null,
  castShadow: true,
  receiveShadow: true,
});
```

- **法线贴图**：在片元着色器中采用屏幕空间余切帧（`dFdx`/`dFdy` + 退化 UV 防 NaN 保护），无需预计算切线顶点属性即可支持程序几何与 glTF 模型。
- **色彩空间纪律**：`baseColorTexture` 与 `emissiveTexture` 自动从 sRGB 解码到线性空间；`normalTexture`、`metallicRoughnessTexture`、`occlusionTexture` 按线性数据纹理直接采样。

---

## 2. 光照与解析式环境 IBL (`@ure/renderer-core`)

`ForwardRenderer.environment`（`RenderEnvironment`）支持：

- **Directional Light (`sun`)**：方向光 + 阴影投射开关 `castShadow`
- **Point Lights (`pointLights`)**：单次正向绘制最多支持 `MAX_FORWARD_POINT_LIGHTS = 4` 盏动态点光源，采用平滑窗口反平方衰减（Smooth Windowed Inverse-Square）
- **Ambient + Analytic IBL (`ambient`)**：半球漫反射辐照度 + 粗糙度感知的环境镜面反射（`iblIntensity`）

```ts
import { createPointLight } from '@ure/renderer-core';

renderer.environment.pointLights.push(
  createPointLight(
    { x: 2.5, y: 2.0, z: 2.0 },
    { r: 1.0, g: 0.65, b: 0.3, a: 1 },
    14, // intensity
    12, // range
    'warm-accent',
  ),
);
```

---

## 3. 方向光阴影与质量档位联动 (`ShadowRenderPass`)

- `ShadowRenderPass` 渲染所有 `castShadow === true` 的不透明物体至 `DEPTH_COMPONENT24` 阴影贴图。
- `computeDirectionalShadowMatrix` 对光源正交投影原点执行**纹素对齐（Texel Snapping）**，结合法线偏移（`normalBias`）、坡度缩放深度偏移（`bias`）与多边形偏移消除阴影痤疮和移动闪烁。
- `RendererModule` 自动监听 `display:quality-changed` 并调用 `renderer.applyQualityProfile(profile)`：

| QualityTier   | 阴影分辨率  | 3×3 PCF 软阴影 | HDR 后处理 Pass          |
| ------------- | ----------- | -------------- | ------------------------ |
| `performance` | `512×512`   | 关闭（Hard）   | 关闭（主 Pass 直出编码） |
| `balanced`    | `1024×1024` | 开启           | 开启（ACES Filmic）      |
| `quality`     | `2048×2048` | 开启           | 开启（ACES Filmic）      |

---

## 4. 可扩展后处理接口 (`PostProcessRenderPass`)

- 启用 `environment.postProcess.enabled` 时，`ForwardRenderer` 自动维护匹配物理分辨率的离屏场景目标（支持 `EXT_color_buffer_float` 时启用 `RGBA16F` HDR 缓冲，否则无缝回退 `RGBA8`），并在主 Pass 中设置 `applyOutputEncoding = false`。
- `PostProcessRenderPass` 通过无 VBO 全屏三角形（`gl_VertexID`）执行：
  - 曝光 (`exposure`)
  - 色调映射 (`toneMapping`: `'aces' | 'reinhard' | 'none'`)
  - 色彩分级 (`contrast`、`saturation`)
  - 径向暗角 (`vignette`) 与 Gamma 校正 (`gamma`)
- 帧间显式解绑 FBO 对应纹理单元（`TEXTURE0` / `TEXTURE5`），确保零 WebGL2 帧缓冲反馈环错误；支持 `webglcontextlost` / `webglcontextrestored` 后自动重建阴影与后处理目标。
