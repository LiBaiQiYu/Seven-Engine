# IBL Probe — 对照 Babylon IBL Shadows Demo 的引擎能力核对

> **Made by DeepSeek**：`apps/examples/ibl-probe` 与本文均由 DeepSeek AI 生成，用途是能力核对，不是产品代码，也不构成引擎 API 契约。

- **参考对象**：[playground.babylonjs.com/#8R5SSE#587](https://playground.babylonjs.com/#8R5SSE#587)（`IblShadowsRenderPipeline`，2025-03 版本）
- **探针应用**：[`apps/examples/ibl-probe`](../../apps/examples/ibl-probe)，启动命令 `pnpm demo:ibl`
- **前提约束**：**不修改 `packages/*` 任何一行**，只用现有公共契约；因此本报告测的是"引擎今天的能力"，不是"改完之后的能力"
- **结论**：参考 demo 的 7 个组成部分里，🟢 2 原生、🟡 2 近似、🔴 3 缺失。可以做出同一档次的"产品展示图"，但复刻不了它的核心技术点（IBL 阴影）

---

## 1. 参考 demo 拆解

| #   | 组成部分                         | 关键参数                                                                    |
| --- | -------------------------------- | --------------------------------------------------------------------------- |
| 1   | HDR 立方体贴图环境光（4 套可切） | `HDRCubeTexture(..., 512)` + irradiance 预过滤 + `environmentTexture`       |
| 2   | 环境旋转                         | `rotationY`，配 `resetAccumulation()`                                       |
| 3   | 天空盒 + 地面投影（伪无限地面）  | `BackgroundMaterial.enableGroundProjection`、`projectedGroundHeight/Radius` |
| 4   | 体素化                           | `resolutionExp: 6`（64³）、`triPlanarVoxelization: true`                    |
| 5   | 体素 IBL 阴影追踪 + 时域累积     | `sampleDirections: 3`、`shadowRemanence: 0.8`、`shadowOpacity: 1.0`         |
| 6   | 屏幕空间 IBL 阴影补洞            | `ssShadowsEnabled: true` + 4 个 `ssShadow*` 参数                            |
| 7   | 地面阴影接收材质                 | 自写 vertex/fragment `ShaderMaterial`，采样累积阴影图 + 径向淡出            |

另有两项工程配套：`FlightHelmet.gltf`（KTX2）资产、Babylon GUI 滑杆面板。

---

## 2. 无改动映射：参考项 → 本引擎实现

| 参考项              | 探针里的做法                                                                                                       | 实现位置                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 1 HDR 环境光        | **解析半球 IBL**：天/地双色插值 + 太阳高光                                                                         | [shader-chunks.ts `evaluateAnalyticIbl`](../../packages/renderer-webgl2/src/shader-chunks.ts#L243) |
| 2 环境旋转          | 只能转**太阳方位角** + 3 盏补光绕 Y 旋转；天空渐变本身无方位角                                                     | [main.ts `sunDirection` / `RIM_LIGHTS`](../../apps/examples/ibl-probe/src/main.ts)                 |
| 3 无限地面          | 400m 平面 + 体积远雾 `farHazeDensity` + 与地面同色的地平线天空                                                     | [studio-scene.ts](../../apps/examples/ibl-probe/src/studio-scene.ts)、`env.volumetricFog`          |
| 4 体素化            | **缺失**（无 3D 纹理、无体素 pass、无 compute）                                                                    | —                                                                                                  |
| 5 体素 IBL 阴影     | 用 **太阳定向阴影 + 接触阴影 + GTAO** 顶替，只覆盖直射光与近场 AO                                                  | `env.shadows` / `env.gtao`                                                                         |
| 6 屏幕空间 IBL 阴影 | **缺失**（GTAO 只算 AO，不追踪 IBL 可见性，无历史阴影图）                                                          | —                                                                                                  |
| 7 地面阴影接收材质  | **无法实现**：应用层没有自定义 shader 入口（`IRenderBackend` 只暴露 `renderSky` / `renderPostProcess` 等内置程序） | [render-backend.ts](../../packages/renderer-core/src/render-backend.ts)                            |
| 资产                | glTF / GLB / KTX2 解析 + 挂载（本次用程序化几何体替代头盔）                                                        | `@ure/assets`                                                                                      |
| GUI                 | DOM HUD 滑杆 + 开关，等价手感                                                                                      | [index.html](../../apps/examples/ibl-probe/index.html)                                             |

---

## 3. 缺口根因（架构层，不是"少写了个 shader"）

1. **`IRenderBackend` 只有 2D 纹理**：`createTexture(desc: TextureDesc)` 的 `TextureDesc` 没有 cube / 3D 语义。HDR cubemap 与体素网格都缺这块地基，属于**公共契约变更**。
2. **材质光照模型是解析 IBL**：`evaluateAnalyticIbl(N, V, sunDir, sunColor, skyColor, groundColor, …)` 用双色半球插值伪造环境光。金属反射里永远是"天空色 + 地面色 + 太阳高光"，没有实景细节——这正是参考 demo 观感的主要来源。
3. **没有应用层自定义着色器通道**：参考 demo 第 7 块（地面阴影接收材质）在 Babylon 里是 `ShaderMaterial`；URE 的渲染是"内置 program + 材质参数"模型，应用层无法注入 shader。
4. **没有体素/3D 纹理管线**：WebGL2 支持 `TEXTURE_3D`，但引擎从未使用；也不存在正交切片光栅化、3D 清屏、体素追踪这些 pass。

---

## 4. 用现有能力顶上去的东西（探针实测可开关）

| 特性                       | 作用                                     | 参考 demo 是否有                  |
| -------------------------- | ---------------------------------------- | --------------------------------- |
| 单图 / 3 级 CSM 定向阴影   | 产品特写的接触阴影与投影                 | ❌ 没有（它完全没有太阳直射阴影） |
| 接触阴影（屏幕空间短射线） | 物体与地面接缝处的压暗                   | ❌                                |
| GTAO（半分辨率双边）       | 铜环内圈、台座缝隙的 AO                  | ❌                                |
| Hi-Z 时域 SSR              | 地面真实反射核心与铜环                   | ❌ 只能反射 HDR 贴图              |
| TAA + CAS                  | 静止产品图边缘更干净                     | ❌                                |
| 体积远雾 `farHazeDensity`  | 把 400m 地面边缘溶进地平线，伪造无限地面 | ⚠️ 它用地面投影实现               |

也就是说：**这 5 项在参考 demo 里是缺的、在 URE 里是现成的**；而参考 demo 的 3 项核心（HDR cubemap、体素 IBL 阴影、屏幕空间 IBL 阴影）在 URE 里是缺的。两边缺的是不同的东西。

---

## 5. 若要补齐

| 路线          | 范围                                                                     | 估算（AI 协同口径）                             |
| ------------- | ------------------------------------------------------------------------ | ----------------------------------------------- |
| C（推荐先做） | HDR cubemap 环境光 + 预过滤链 + 天空盒地面投影                           | 12–20 h，`IRenderBackend` 仅需新增 cube texture |
| A             | 完整复刻 IBL 阴影（含 3D 纹理、体素化、SS 追踪、时域累积、地面接收材质） | 50–80 h，需新 ADR                               |

任一路线都触及公共契约（纹理格式 / 光照模型 / 新增 pass），按 [AGENTS.md](../../AGENTS.md) 必须先落 ADR。

---

## 6. 验证记录

| 项目                                                         | 结果                                                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `tsc --noEmit`（以包源码为解析目标）                         | ✅ 0 error                                                                                                           |
| `eslint`（仓库 strict 规则）                                 | ✅ 0 error                                                                                                           |
| `prettier --check`                                           | ✅ 通过                                                                                                              |
| 无头渲染冒烟（`MockRenderBackend` + 真实 `ForwardRenderer`） | ✅ 13 节点 / 12 renderable → 24 draw call、11 次阴影绘制、5,878 三角形；5 个材质全部进入提交                         |
| 浏览器真机画面                                               | ⚠️ **本环境未验证**：沙箱内浏览器无法启动（Chrome/Edge 均静默退出），需本地 `pnpm install && pnpm demo:ibl` 复核观感 |

冒烟脚本走的是真实渲染主循环：`buildStudioScene` → `scene.updateWorldMatrices()` → 遍历收集 `RenderSubmissionItem` → `renderer.renderFrame()`，与浏览器里跑的是同一条路径，只是后端换成了记录型 Mock。

---

## 7. 操作说明

| 操作                       | 效果                                                         |
| -------------------------- | ------------------------------------------------------------ |
| 左键拖拽 / 滚轮            | 环绕 / 推拉（阻尼跟随）                                      |
| 右侧「能力核对」点击任一行 | 关掉该项对应的替代方案，直观看到它承担了什么                 |
| `S` `C` `G` `R` `T` `F`    | 太阳阴影 / 接触阴影 / GTAO / SSR / TAA / 体积远雾            |
| `Q`                        | 重置到 32° 长焦产品机位                                      |
| 左侧滑杆                   | 太阳方位/高度/强度、环境光、IBL 高光、地面粗糙度、曝光、泛光 |

常驻对照入口：把「IBL 高光强度」拉到 0，金属会立刻退化成"只有太阳高光的塑料球"——这就是解析 IBL 与 HDR 环境光之间的差距；再把 `S`+`C`+`G` 全关，物体与地面会彻底脱开——这就是体素 IBL 阴影缺失的直接代价。
