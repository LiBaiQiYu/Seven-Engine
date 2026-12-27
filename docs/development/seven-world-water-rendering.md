# Seven World · 水体渲染修复与本地九视图诊断交付记录

- 日期：2026-12-27
- 分支：`dev-7w`（基于 `6c0484d`；含前序火焰任务未提交改动，本轮未清理、未回退任何火焰文件）
- 范围：双后端水体 Shader、材质参数与本地九视图诊断层；Seven World 河道材质与调试入口；未修改地形、植被、火焰系统、MOBA 规则与 UI。

---

## 1. 问题现象与根因诊断

### 1.1 实机现象与 A/B 证据

白昼现有 MOBA 地图河道表面出现大面积**金黄/米色金属箔状碎高光**，伴随局部过曝、明暗反差过强与金属质感；同时关闭所有动态点光后金黄箔片立即消失，水面恢复清澈青绿：

| 修复前（动态点光开启）                                                                     | 修复前 A/B（关闭动态点光）                                                                               |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| [seven-world-water-before-bug.jpg](../assets/screenshots/seven-world-water-before-bug.jpg) | [seven-world-water-before-lights-off.jpg](../assets/screenshots/seven-world-water-before-lights-off.jpg) |
| 河面出现密集金黄色碎箔高光，水体被金属反射淹没，浅水透底被破坏。                           | 关闭动态点光后金色箔片完全消失，水体呈清澈青绿色并有自然太阳高光；证明主因来自动态点光水体响应。         |

据此排除了「天空反射或后处理单独造成」的可能，并将排查重点收敛到 `evaluateWaterDynamicLights` 与法线/粗糙度组合。

### 1.2 根因明细

| 层级         | 根因（修复前源码行为）                                                                                                                                                                                                       | 影响                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 动态点光镜面 | `evaluateWaterDynamicLights` 对每个点光直接叠加 `glint + broad + surfScatter + volHalo`；GGX **未乘 Fresnel F0**，反而乘 `(0.38 + 0.62 * fresnel)`；水作为介电体正常入射反射率应约 `F0 = 0.02`，该式在正面视角放大约 19 倍。 | 火炬高光被非物理放大成金属级反射。                  |
| 动态点光参数 | Seven World 河段附近 8 盏高亮火盆（基础强度 18，夜间 ×1.85）以及神殿/裂隙/符文灯在河道叠加；被 ACES + Bloom 进一步放大。                                                                                                     | 多灯重叠形成过曝斑块与碎金箔。                      |
| 粗糙度       | `stage1-water.ts` 的 `specularRoughness = 0.088` 过低；动态灯高光未做粗糙度下限夹紧。                                                                                                                                        | GGX 高光过窄过尖，法线扰动下碎成箔片。              |
| 法线         | 程序化法线贴图强度 `2.25`、材质 `normalScale = 1.45`、`normalDetailStrength = 0.72`、`normalDetailScaleB = 1.56`；多层波浪与双相位流图未限制斜率长度与距离衰减。                                                             | 高频噪声主导反射方向，产生细碎金属碎片。            |
| 太阳高光     | `sunGlitterIntensity = 0.032` 过小且同样使用非物理加权，与巨大动态灯高光比例失调。                                                                                                                                           | 自然太阳波光缺失，视觉只剩动态灯箔片。              |
| 夜间可读性   | 夜间 LUT 压低暗部，水体体积辐照仅依赖低强度月光/天空环境；`nearWater = exp(-max(abs(lightY - waterY) - 0.45, 0) * 1.05)` 用竖直高度差衰减，高挂火炬（离水面约 3–4 m）几乎被截断。                                            | 夜晚河面接近纯黑、火炬在水面缺少适度暖色反馈。      |
| Debug 显示   | 初版诊断分支在 Shader 内先做 `linearToSrgb`，随后又经过场景后处理 ToneMap + Gamma + LUT。                                                                                                                                    | Normal / Roughness 对比度被洗白，无法可靠定位层级。 |

### 1.3 物理约束核对

- 水体为**介电材质**：`Metallic = 0`、`IOR ≈ 1.333`、`F0 ≈ ((1.333−1)/(1.333+1))² ≈ 0.02`；`metallic` 诊断视图全黑（见 §4.3）。
- 反射/透射/光照保持能量守恒：太阳与动态灯镜面统一使用 `GGX × Schlick Fresnel F(V·H)`，不重复叠加 Fresnel 或非物理反射抬升；散射项随 Fresnel 提升衰减。
- 未引入强 Emissive 伪清澈；夜间仅放大真实天空/月光环境项并限制上限。
- 未新增全屏 Pass、Draw Call 或实时反射；环境反射仍为解析天空/云/冠层反射。

---

## 2. 修复方案与实现

### 2.1 双后端介电 Fresnel-GGX 镜面

- WebGL2：`packages/renderer-webgl2/src/water-chunks.ts`、`water-lighting-chunk.ts`、`water-shader.ts`、`water-debug-chunk.ts`、`gl-water-uniforms.ts`。
- WebGPU：`packages/renderer-webgpu/src/wgsl-water-detail.ts`、`wgsl-water-lighting.ts`、`wgsl-water.ts`、`water-uniforms.ts`。
- 新增辅助函数：
  - `waterFresnelSchlick(cosTheta, f0)`；
  - `evaluateWaterSpecularFresnelGGX(N, V, L, roughness, f0) = evaluateWaterSpecularGGX(...) × F(V·H)`。
- 有效 F0：`iorF0 = pow((ior − 1)/(ior + 1), 2)`，`effF0 = mix(fresnelF0, iorF0, 0.85)`（`ior = 1.333` 时约 `0.02`）。
- 太阳：
  - `ggxTight = evaluateWaterSpecularFresnelGGX(N, V, L, specRough, effF0)`
  - `ggxGlint = evaluateWaterSpecularFresnelGGX(..., clamp(specRough * 2.2, 0.1, 0.3), effF0) * 0.25`
  - `sunGlitter = sunColor × (ggxTight + ggxGlint) × sunIntensity × sunShadow × sunGlitterIntensity`
- 动态点光：
  - `glint = evaluateWaterSpecularFresnelGGX(..., clamp(specRough * 1.8, 0.16, 0.28), f0) * 0.85`
  - `broad = evaluateWaterSpecularFresnelGGX(..., clamp(specRough * 3.8, 0.16, 0.42), f0) * 0.24`
  - 独立输出 `outSpecular` / `WaterDynamicLightResult.specular` 供 `direct-specular` 诊断视图使用。
- 移除 `(0.38 + 0.62 * fresnel)` 与 `(0.28 + 0.72 * effFresnel)` 非物理抬升。

### 2.2 多尺度法线与稳定性 Roughness

- 三层波：大尺度慢起伏 → 中尺度涟漪 → 小尺度毛细细节（振幅系数 `0.125 / 0.08 / 0.042`）；`fadeB = exp(-camDist * 0.016)`、`fadeC = exp(-camDist * 0.06)`。
- 双相位流图法线：层权重 `0.64 / 0.36`，`invGain` 方差保持，斜率长度限制 `min(1, 0.82 / |slope|)`，法线贴图额外 `mapFade = 1 - smoothstep(20, 64, camDist) * 0.45`。
- Roughness 随波浪斜率、距离与掠射角变化：
  - `waveRough = clamp(length(N.xz - macroN.xz) * 0.9, 0, 0.35)`
  - `specRough = clamp(base + waveRough * 0.22 + smoothstep(6, 48, camDist) * 0.04 + (1 − NdotV) * 0.015, 0.025, 0.36)`
- Seven World 基础 `specularRoughness = 0.15`，避免统一压到极低值；`glint` 粗糙度下限 `0.16` 使点光高光保持宽阔液面形态。

### 2.3 动态灯暖色散射与夜间体积可读性

- 动态灯散射/水下 halo 结合水平近水足迹、软竖直高度衰减与水深透射权重（避免高挂桥头火盆穿透石墙在浅水产生乳白雾晕，同时保留贴水符印的明亮散射）：
  - `horizDist = length(pr.xz - worldPos.xz)`
  - `nearWater = exp(-max(horizDist - 0.6, 0.0) * 0.16)`
  - `vertFalloff = exp(-max(abs(pr.y - worldPos.y) - 0.85, 0.0) * 0.45)`
  - `tintMix = mix(vec3(1.0), shallowRgb * 2.2 + vec3(0.12), 0.52)`
  - `volHalo = rad * tintMix * (0.28 * nearWater * vertFalloff * shimmer * scatterScale * (1 − fresnel * 0.8))`
  - `surfScatter = rad * mix(shallowRgb, vec3(1.0), 0.18) * (0.065 * vertFalloff * (1 − fresnel) * max(L.y, 0.12))`
  - 非镜面 `dynScatter` 再乘光学深度平滑权重 `clamp(smoothstep(0.04, 0.55, opticalDepth), 0.15, 1.0)`。
- 夜间体积可读性（非 Emissive）：
  - `ambientIrr = ambientSky * ambientIntensity * 0.92`
  - `ambientLum = dot(ambientIrr, vec3(0.2126, 0.7152, 0.0722))`
  - `nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2)`
  - `waterIrradiance = ambientIrr * nightScatterLift + sunTerm`
  - 日间 `ambientLum` 足够高时系数为 `1.0`，不改白昼；夜间最多 2.2×，仅放大真实天空/月光环境项，使深水保持深蓝体积层次而不接近纯黑。

### 2.4 本地九视图诊断层（默认关闭）

- 公共契约：`packages/renderer-core/src/water-params.ts`
  - `WaterDebugView = 'final' | 'base-color' | 'normal' | 'roughness' | 'metallic' | 'fresnel' | 'environment-reflection' | 'direct-specular' | 'water-depth'`
  - `WATER_DEBUG_VIEWS`、`waterDebugViewToInt`、`parseWaterDebugView`（大小写不敏感，支持 kebab/snake/camel 与常见别名）
  - `WaterMaterialParams.debugView` 默认 `'final'`
  - 从 `@ure/renderer-core` 与 `@ure/graphics/advanced` 导出。
- Uniform 通道：
  - WebGL2：新增 `uniform int u_waterDebugView`，`gl-water-uniforms.ts` 上传。
  - WebGPU：复用既有 288-float uniform 末尾 `riverC.z`（下标 286），不扩大 UBO。
- 诊断映射（`applyWaterDebugView` 位于 `packages/renderer-webgl2/src/water-debug-chunk.ts`，WebGPU 对应内联分支）：

| 编号 | 视图                     | 输出语义                                                                  |
| ---- | ------------------------ | ------------------------------------------------------------------------- |
| 0    | `final`                  | 正式合成；默认值，正式渲染路径不进入诊断分支                              |
| 1    | `base-color`             | 深/浅水色按光学深度混合的线性 HDR 基础水色                                |
| 2    | `normal`                 | 世界法线编码（放大 XY 坡度、预平方抵消 gamma，保持对比度）                |
| 3    | `roughness`              | `(specRough − 0.12) / 0.18` 蓝→橙热力映射                                 |
| 4    | `metallic`               | 纯黑 `vec3(0)`，确认水为介电体                                            |
| 5    | `fresnel`                | `sqrt(effFresnel)` 冷→暖映射                                              |
| 6    | `environment-reflection` | 原线性 `reflectCol`（天空/云/冠层反射分量）                               |
| 7    | `direct-specular`        | `(sunGlitter + dynSpecular) / (1 + spec) * 0.85`，压缩 HDR 便于看高光分布 |
| 8    | `water-depth`            | `clamp(depth / 2.2, 0, 1)` 的深蓝→青色深度梯度色阶                        |

- 诊断输出在开启后处理时保持线性 HDR 语义（单次 ToneMap + Gamma，避免双重编码洗白对比度）；关闭后处理直出时（`u_applyOutputEncoding == 1` / `encode(dbgCol)`）执行单次编码，保证 `?nopost` 下同样可读。双后端统一在诊断模式下写入 `specRough` 到表面 G-buffer。
- Seven World：`?waterDebug=normal` 等 URL 参数；`ArenaRenderer.setWaterDebugView(view)` / `getWaterDebugView()`；`?debug=1` 暴露只读诊断桥。
- 默认 `'final'` 时仅增加一次整型 uniform 上传和 Shader 顶层 `if (u_waterDebugView > 0)` 判断，不影响正常画面与 HUD。

### 2.5 Seven World 水体参数前后对比

`apps/seven-world/src/render/stage1-water.ts`：

| 参数                                          | 修复前                             | 修复后                                      | 目的                                           |
| --------------------------------------------- | ---------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| 程序化河流法线贴图 `strength`                 | `2.25`                             | `1.5`                                       | 降低高频法线振幅                               |
| 材质 `normalScale`                            | `1.45`                             | `1.0`                                       | 减少法线扰动主导反射                           |
| `normalDetailScaleB` / `normalDetailStrength` | `1.56` / `0.72`                    | `1.4` / `0.58`                              | 中高频层次重排，保留大中小层次                 |
| `shallowColor`                                | `(0.044, 0.146, 0.138)`            | `(0.058, 0.2, 0.185)`                       | 提亮浅水青绿                                   |
| `deepColor`                                   | `(0.012, 0.048, 0.054)`            | `(0.02, 0.085, 0.095)`                      | 深水保持蓝绿而非黑                             |
| `absorptionRgb`                               | `[1.62, 0.88, 0.96]`               | `[1.38, 0.78, 0.85]`                        | 降低过度吸收，浅水更清                         |
| `fresnelPower`                                | `4.6`                              | `5.0`                                       | 更接近 Schlick 曲线，正常角度不过强            |
| `reflectionTint` / `reflectionIntensity`      | `(0.4,0.6,0.58)` / `0.54`          | `(0.58,0.74,0.7)` / `0.64`                  | 恢复自然天空反射                               |
| `shoreEdgeDarken` / `shoreDarkenWidth`        | `0.34` / `0.68`                    | `0.16` / `0.62`                             | 减弱岸边黑边                                   |
| `canopyReflectionOcclusion`                   | `0.82`                             | `0.62`                                      | 减少岸边过度压暗                               |
| `specularRoughness`                           | `0.088`                            | `0.15`                                      | 高光加宽，原则上避免统一极低粗糙度             |
| `sunGlitterIntensity`                         | `0.032`                            | `0.55`                                      | 恢复自然太阳波光比例                           |
| `turbidity`                                   | `0.56`                             | `0.48`                                      | 提升清澈感                                     |
| Shader：动态灯 `glint` 粗糙度                 | `clamp(specRough*1.6, 0.06, 0.22)` | `clamp(specRough*1.8, 0.16, 0.28) * 0.85`   | 高光加宽降峰，去箔片                           |
| Shader：`volHalo` / `surfScatter`             | 高度差衰减 / `shallowRgb * 0.16`   | 水平足迹 / `mix(shallow, white, .5) * 0.14` | 高挂火炬产生适度暖色水面反馈，同时保持水体色相 |
| Shader：夜间体积散射                          | 无                                 | `nightScatterLift` 有界 1–2.2×              | 夜景深蓝可读，不接近纯黑，不改白昼             |

---

## 3. 文件清单

**新增**

- `packages/renderer-webgl2/src/water-debug-chunk.ts`（深度/天空反射辅助与 `applyWaterDebugView`）
- `packages/renderer-core/tests/water-dielectric-debug.contract.test.ts`
- `packages/renderer-webgl2/tests/water-dielectric-shading.contract.test.ts`
- `packages/renderer-webgpu/tests/water-dielectric-shading.contract.test.ts`
- `tests/integration/seven-world-water.test.ts`
- `docs/adr/0138-dielectric-water-specular-and-local-debug-views.md`
- `docs/development/seven-world-water-rendering.md`（本文）
- `docs/assets/screenshots/seven-world-water-*.jpg`（23 张：修复前后、9 场景 + 9 诊断视图 + 双后端对照）

**修改（水体相关）**

- `apps/seven-world/src/render/stage1-water.ts`（水体参数、`debugView` 与 `setDebugView/getDebugView`）
- `apps/seven-world/src/render/arena-renderer.ts`（`setWaterDebugView` / `getWaterDebugView`；文件同时含前序火焰集成，未回退火焰改动）
- `apps/seven-world/src/app/main.ts`（`?waterDebug=` 解析与 `?debug=1` 诊断桥；同时服务前序火焰任务）
- `packages/renderer-core/src/water-params.ts`、`packages/renderer-core/src/index.ts`
- `packages/graphics/src/advanced.ts`
- `packages/renderer-webgl2/src/water-chunks.ts`、`water-lighting-chunk.ts`、`water-shader.ts`、`gl-water-uniforms.ts`
- `packages/renderer-webgpu/src/wgsl-water.ts`、`wgsl-water-detail.ts`、`wgsl-water-lighting.ts`、`water-uniforms.ts`

> 前序火焰任务文件（`apps/seven-world/src/render/flame/*`、`docs/adr/0137-*`、`docs/development/seven-world-flame-system.md`、火焰截图与测试、WebGL2 实例化扩展相关文件）均保留未清理、未回退。

---

## 4. 实机验证与截图

运行环境：Windows 11 / Chrome 158 / NVIDIA GeForce RTX 4080（WebGL2 经 ANGLE D3D11，WebGPU Lovelace），内置浏览器 1920×1400 视口。分别强制 `?debug=1&backend=webgl2` 与默认 `?debug=1`（WebGPU）启动；控制台无新增 Shader 编译或运行时报错。

### 4.1 关键状态截图（WebGL2 为主，WebGPU 对照）

| 场景                             | 截图                                                                                   | 观察结果                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 修复前（动态点光开启）           | [before-bug.jpg](../assets/screenshots/seven-world-water-before-bug.jpg)               | 河面密集金黄金属箔碎高光、过曝；浅水透底被反射淹没。                                        |
| 修复前 A/B（关闭动态点光）       | [before-lights-off.jpg](../assets/screenshots/seven-world-water-before-lights-off.jpg) | 金色箔片完全消失，绿水清澈，证明根因在动态点光水体响应。                                    |
| 白昼河道（标准视角）             | [day.jpg](../assets/screenshots/seven-world-water-day.jpg)                             | 清澈青绿、河底石块与落叶清晰；高光收敛为自然柔性波光，无过曝/金属碎片；HUD 约 102–108 FPS。 |
| 黄昏河道（标准视角）             | [dusk.jpg](../assets/screenshots/seven-world-water-dusk.jpg)                           | 深蓝水面保留层次，桥头火炬在水面形成适度暖色反光，暗部不黑。                                |
| 月夜河道（标准视角）             | [night.jpg](../assets/screenshots/seven-world-water-night.jpg)                         | 月光反射与深蓝体积可见，石块/岸边轮廓可辨；未被夜色压成纯黑。                               |
| 白昼火炬近景                     | [torch-day.jpg](../assets/screenshots/seven-world-water-torch-day.jpg)                 | 石墩旁暖色反光柔和扩散，无金色箔片；水体保持青绿通透。                                      |
| 月夜火炬近景                     | [torch-night.jpg](../assets/screenshots/seven-world-water-torch-night.jpg)             | 火炬附近平滑暖色光斑与月光冷反射共存，无明显过曝白斑。                                      |
| 低角度掠射（白昼，pitch 40°）    | [grazing-day.jpg](../assets/screenshots/seven-world-water-grazing-day.jpg)             | 掠射角 Fresnel 提升，天空/环境反射清晰但不过曝，水面仍可透视。                              |
| 浅水河道（符印浅滩方向）         | [shallow-day.jpg](../assets/screenshots/seven-world-water-shallow-day.jpg)             | 浅水透明见底、石块细节清晰，浅色青绿；岸边无生硬黑边。                                      |
| 深水河道近景                     | [deep-day.jpg](../assets/screenshots/seven-world-water-deep-day.jpg)                   | 深水蓝绿吸收更明显，仍可见河床暗纹与水面动态波纹。                                          |
| 符文激活期河道（北浅滩潮汐符印） | [rune-active-day.jpg](../assets/screenshots/seven-world-water-rune-active-day.jpg)     | 符印青蓝光体通过水体散射扩散，角色涉水波纹/尾迹正常，浅水仍透明。                           |
| 无火炬动态光对照（白昼，同机位） | [no-torch-day.jpg](../assets/screenshots/seven-world-water-no-torch-day.jpg)           | 关闭火焰灯池后水面仍清澈青绿，无任何金色异常。                                              |
| 无火炬动态光对照（月夜，同机位） | [no-torch-night.jpg](../assets/screenshots/seven-world-water-no-torch-night.jpg)       | 去除全部暖色灯贡献后仍保留深蓝体积层次而非纯黑；有火炬时增加适度暖色反馈。                  |
| WebGPU 白昼                      | [webgpu-day.jpg](../assets/screenshots/seven-world-water-webgpu-day.jpg)               | 与 WebGL2 视觉一致：清澈青绿、透底、无箔片；`backendId === 'webgpu'`，无 WGSL 校验错误。    |
| WebGPU 月夜                      | [webgpu-night.jpg](../assets/screenshots/seven-world-water-webgpu-night.jpg)           | 深蓝夜景与暖色火炬反射与 WebGL2 对齐；`roughness`/`direct-specular` 调试视图同样可用。      |

### 4.2 双后端与调试入口实测

- WebGL2 与 WebGPU 均验证：`?waterDebug=final` 默认正常；`setWaterDebugView(...)` 切换 9 视图即时生效且正式渲染无残留；`?debug=1` 诊断桥正常读写 `getWaterDebugView()`。
- 符文激活截图通过逐步推进 `SimWorld` 至 `tidalRune.state === 'active'`（`tidal_rune_north`, `(0, -12)`）后锁定机位实拍。
- WebGPU `roughness` / `direct-specular` 诊断与 WebGL2 语义一致；WebGPU 实测约 116–147 FPS（无头测量见 §5）。

### 4.3 九种 Debug 视图验收（WebGL2，白昼标准河道视角）

| 视图                   | 截图                                                                                                         | 观察结论                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Final Composite        | [day.jpg](../assets/screenshots/seven-world-water-day.jpg)                                                   | 正式合成输出；默认关闭诊断。                                           |
| Base Color             | [debug-base-color.jpg](../assets/screenshots/seven-world-water-debug-base-color.jpg)                         | 显示浅水青绿→深水蓝绿基础水色与深度混合。                              |
| Normal                 | [debug-normal.jpg](../assets/screenshots/seven-world-water-debug-normal.jpg)                                 | 法线 XY 坡度对比清晰，可见大/中/小波尺度与流场扰动，无高频白噪声占满。 |
| Roughness              | [debug-roughness.jpg](../assets/screenshots/seven-world-water-debug-roughness.jpg)                           | 随波峰/斜率与距离变化的蓝→橙热力分布可读，非全黑或统一常数。           |
| Metallic               | [debug-metallic.jpg](../assets/screenshots/seven-world-water-debug-metallic.jpg)                             | 水面区域纯黑（Metallic = 0），确认介电水体，不存在金属基底。           |
| Fresnel                | [debug-fresnel.jpg](../assets/screenshots/seven-world-water-debug-fresnel.jpg)                               | 正常视角低反射、波峰与掠射区域更高，符合介电 Fresnel 趋势。            |
| Environment Reflection | [debug-environment-reflection.jpg](../assets/screenshots/seven-world-water-debug-environment-reflection.jpg) | 显示天空/云/冠层反射层，水色透明层被隔离。                             |
| Direct Specular        | [debug-direct-specular.jpg](../assets/screenshots/seven-world-water-debug-direct-specular.jpg)               | 水面大部分为黑，仅在火炬附近出现局部平滑暖色高光斑块，无密集箔片。     |
| Water Depth            | [debug-water-depth.jpg](../assets/screenshots/seven-world-water-debug-water-depth.jpg)                       | 浅滩→深槽深度梯度清晰，可与浅水透底/深水吸收对应。                     |

> 说明：诊断视图仍会经过场景后处理（ToneMap + LUT + Bloom）；已将 Shader 内输出改为线性 HDR 避免双重 gamma 洗白，但颜色仍用于相对分层判断，不等同于 HDR 数值读回。

---

## 5. 性能数据（修复前后同条件对比）

**方法**：在保持前序火焰系统、调试桥与地图逻辑不变的前提下，将水体相关 8 个 Shader/Uniform 文件与 `stage1-water.ts` 材质参数临时回退到 `6c0484d` 的修复前版本（真水体 A/B 基线），与当前修复后工作区分别使用无头 Chrome 运行同一 `tools/browser-check.mjs` 流程：1600×900、DPR 1、隐藏 Draft 弹窗并选择强化使战斗/VFX 正常运行、固定相机与昼夜模式、稳定后采集 150 帧 `requestAnimationFrame` 间隔（WebGL2 与 WebGPU × `dayRiver` 与 `nightTorch` 两场景）。采集指标为浏览器帧间隔与 HUD/Debug 渲染统计；Seven World 未暴露 GPU timestamp 读回接口，因此不伪造 GPU Pass 时间。

| 场景                | 指标                        | 修复前 WebGL2 | 修复后 WebGL2 | 修复前 WebGPU | 修复后 WebGPU |
| ------------------- | --------------------------- | ------------: | ------------: | ------------: | ------------: |
| 白昼河道标准视角    | 帧间隔中位数                |        6.3 ms |        6.3 ms |        6.3 ms |        6.3 ms |
| 白昼河道标准视角    | 帧间隔 P95                  |       12.5 ms |       12.6 ms |       12.5 ms |       12.6 ms |
| 白昼河道标准视角    | HUD FPS（采集时屏幕显示值） |           126 |           118 |           145 |           142 |
| 白昼河道标准视角    | Draw Calls                  |           130 |           130 |           130 |           130 |
| 白昼河道标准视角    | 场景三角形                  |       415,580 |       415,624 |       415,608 |       415,576 |
| 月夜火炬近景（d14） | 帧间隔中位数                |        6.3 ms |        6.3 ms |        6.3 ms |        6.3 ms |
| 月夜火炬近景（d14） | 帧间隔 P95                  |       12.5 ms |       12.5 ms |       12.5 ms |       12.5 ms |
| 月夜火炬近景（d14） | HUD FPS（采集时屏幕显示值） |           130 |           141 |           145 |           147 |
| 月夜火炬近景（d14） | Draw Calls                  |           107 |           107 |           107 |           107 |
| 月夜火炬近景（d14） | 场景三角形                  |       400,670 |       400,684 |       400,662 |       400,636 |
| 全场景              | 动态火光（火焰灯池）        |    8/8 active |    8/8 active |    8/8 active |    8/8 active |

**结论**：

- 修复前后中位帧间隔均为 **6.3 ms**，P95 为 **12.5–12.6 ms**，Draw Calls 完全一致（白昼 130 / 月夜 107），三角形数量差异 < 0.02%（战斗粒子/草丛实例数波动）；HUD FPS 在 118–147 间属采样与战斗波动，未见性能退化。
- 未新增 Draw Call、全屏 Pass 或额外纹理采样通道；新增仅少量算术（Schlick Fresnel、水平距离散射、夜间接系数）与默认关闭的整型诊断分支。
- 采样说明：
  - 一次修复后 WebGL2 `nightTorch` 无头运行首次启动时恰好遇到 Vite 依赖预构建缓存刷新，捕获到 193.7 ms 中位帧间隔；立即单独重跑后稳定为 6.3 ms / P95 12.5 ms（上表采用稳定重跑值）。
  - 交互式内置浏览器单标签实测：WebGL2 白昼约 100–116 FPS、月夜约 108–116 FPS；WebGPU 约 108–147 FPS（随战斗 VFX 数量波动）。
  - 观测仅代表 RTX 4080 本机；未采集独立 GPU Pass 时间戳，也未覆盖低端 GPU/移动端。

---

## 6. 验证记录

| 检查                          | 结果                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:arch`             | 通过（61 条既有文件大小 warning，0 error；`water-shader.ts` 447 行 ≤ 450 硬上限，诊断逻辑拆入 `water-debug-chunk.ts`）。                                                                                                                                                                                              |
| `pnpm typecheck`              | 通过（`tsc -b && tsc -p tsconfig.tests.json --noEmit`）。                                                                                                                                                                                                                                                             |
| `pnpm lint`                   | 通过（0 error / 0 warning）。                                                                                                                                                                                                                                                                                         |
| `pnpm check:graphics`         | **59 pass / 0 fail**（G001–G010 契约保持通过）。                                                                                                                                                                                                                                                                      |
| `pnpm seven-world:build`      | 通过（`tsc --noEmit && vite build`，475 modules，1.27s；chunk >500kB 为既有提示）。                                                                                                                                                                                                                                   |
| 水体针对性测试                | 6 个文件 / **12 tests 全部通过**：`water-dielectric-debug.contract.test.ts`（3）、WebGL2 `water-dielectric-shading.contract.test.ts`（3）、WebGPU `water-dielectric-shading.contract.test.ts`（2）、`seven-world-water.test.ts`（1）、`adr-0134-terrain-water.contract.test.ts`（2）、`ocean.contract.test.ts`（1）。 |
| 扩展回归测试                  | 12 个文件 / **44 tests 全部通过**（Seven World M0/M1/M2、env-assets、flame、水体契约与集成）。                                                                                                                                                                                                                        |
| 全量 `pnpm test`              | **219 文件通过 / 2 文件失败；657 tests 通过 / 2 tests 失败**。2 个失败均为本次未改动区域的既有失败：`tests/integration/phase7-terrain-materials-gtao.test.ts`（`borderDiffSum / 64 = 33.75` 不小于 24）与 `packages/renderer-webgl2/tests/webgl2-backend.contract.test.ts`（既有 `lodFade` 断言失败）。               |
| Prettier（本轮改动/新增文件） | 全部匹配仓库格式；未运行全仓 `format:check` 以避免触碰既有无关格式失败文件。                                                                                                                                                                                                                                          |
| 浏览器实机（WebGL2 + WebGPU） | 两后端启动成功，9 个调试视图、日夜/火炬/符文/浅深水场景工作正常；无新增 Shader 编译错误或运行时异常；截图见 §4。                                                                                                                                                                                                      |

---

## 7. 剩余边界与后续风险

1. **夜间可读性补偿**：`nightScatterLift` 是基于环境亮度、上限 `2.2×` 的有界补偿；极暗室内/洞穴或无月光场景仍可能压暗水体。若未来新增室内水域，应通过场景光照/曝光策略而非继续抬高上限解决。
2. **动态灯预算**：Seven World 火盆仍复用前序火焰任务的 8 盏距离优先灯池；水体点光不投射局部阴影，多灯重叠为物理叠加，极端多灯紧邻水面仍可能局部偏亮，需要时通过灯池预算/位置继续约束。
3. **反射模型边界**：未新增 SSR/平面实时反射；环境反射为解析天空、云与岸边冠层遮挡。若后续加入 SSR/反射探针，需要重新校核 Fresnel 能量与 `reflectionIntensity`。
4. **诊断视图显示链路**：诊断视图经场景 ToneMap/LUT/Bloom，适合层级定位，不是 HDR 线性数值读回；若需要自动阈值回归，应通过离屏浮点/8bit 读回接口在关闭后处理时采集。
5. **性能覆盖**：仅 RTX 4080 无头/交互实测；未测移动端、低端 GPU 与长稳内存曲线，也未获取独立 GPU Pass 耗时。
6. **既有失败**：`phase7-terrain-materials-gtao` 与 `webgl2-backend` 的 `lodFade` 断言为仓库既有失败，本轮未修改相关实现或测试断言。
