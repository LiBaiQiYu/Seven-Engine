# Seven World · 高性能写实环境火焰系统交付记录

- 日期：2026-12-27
- 分支：`dev-7w`（基于 `6c0484d`，本轮改动未提交）
- 范围：仅环境火焰系统及其必要的渲染引擎实例化扩展对齐；未修改地形、植被、水体、雾效、UI、MOBA 规则与建筑模型。

---

## 1. 现有工程分析（实现前）

| 问题                  | 结论（源码位置）                                                                                                                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 当前火炬如何创建      | `RoadBorderSystem` 在桥头、主路旁、坡道与高地角落放置石柱，并产出 28 个 `brazierAnchors`；`Stage1BiomePropsLayer` 在锚点处实例化一个由方块 + 圆柱合并的 `sw.bio.brazier` 火盆模型（径向/铁盆两套 PBR 材质）。           |
| 火焰原先如何渲染      | 两个 `InstancedMeshBatch`（`sw.bio.flameOuter` / `sw.bio.flameCore`）各自实例化一个 8×6 段球体，用 `unlit` 纯色材质（`#ff8c24` / `#ffe066`），每帧 CPU 改写 28×2 组 TRS（整体缩放闪烁 + 旋转），不是程序化火焰 Shader。 |
| 可复用粒子系统        | 渲染侧已有完整 `InstancedBillboardBatch` 管线（`shadingMode: 'fire'                                                                                                                                                     | 'smoke' | 'spark'`，速度拉伸、FBM 侵蚀、软粒子）；`Stage2VfxLayer` 原先把火盆火星混入共享 840 槽 billboard 池，没有独立 LOD/烟雾预算。`@ure/particles` 是通用模拟包，但 Seven World 未接入，本次优先复用渲染侧 billboard 管线。 |
| 程序化 Shader 动画    | `MaterialShaderExtension`（ADR-0112）已支持 PBR/unlit 静态与蒙皮网格，每材质 8×vec4 uniform；WebGPU 实例化入口已调用扩展顶点钩子，但 **WebGL2 实例化路径忽略扩展**（本次在 ADR-0137 补齐）。                            |
| 透明物体排序与混合    | `TransparentRenderPass` + `TransparentInstancedBatchSorter` 按批次质心距离从远到近提交透明实例化批次；支持 `alpha` / `premultiplied` / `additive`，`depthWrite:false`、`cullMode:'none'` 可用。                         |
| 可复用动态光源        | `RenderEnvironment.pointLights` 通过 32 盏前向灯光 UBO（`MAX_FORWARD_LIGHTS = 32`）驱动双后端。原实现给 28 个火盆各挂一盏点光，再加符文/神殿/裂隙 5 盏共 **33 盏，超过 32 上限**。                                      |
| 多火炬共享材质/Shader | 实例化批次共享 `Material`；原外/内焰为两个材质。`GlShaderExtensionCache` / WebGPU `resolveWgslMeshModule` 按 `ext.id` 缓存编译产物，支持 `clone()` 独立 uniform。                                                       |
| 可直接复用            | `InstancedMeshBatch` + 实例化自动包围盒裁剪、`MaterialShaderExtension` + `prewarm()`、`InstancedBillboardBatch`、`PointLightData`、`Stage2DayNightController` 的昼夜色 LUT/`nightFactor`。                              |
| 确实需要新增          | 程序化火焰体积网格与 GLSL/WGSL 双后端火焰 Shader、`FlameProfile` 配置与 4 类预设、零 GC 火星/烟雾池与 LOD 发射、距离优先级点光池、WebGL2 实例化扩展缓存/预热与 `extModel` 顶点钩子。                                    |

---

## 2. 实现架构

所有新增业务代码位于独立应用 `apps/seven-world/src/render/flame/`，未向 `packages/@ure/*` 写入任何业务语义。

| 文件                       | 职责                                                                                                                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flame/flame-profile.ts`   | `FlameProfile` / `FlameLightingProfile` / `FlameAnchorSpec`；4 类预设；LOD 阈值（42m / 70m）；确定性锚点解析与哈希。                                                                                                                         |
| `flame/flame-geometry.ts`  | 单个合并 Lathe 网格：外焰泪滴壳（`uv.y ∈ [0,1]`）+ 内焰白热核心壳（`uv.y ∈ [1,2]`），共 187 顶点 / 300 三角形，一次实例化绘制完成。                                                                                                          |
| `flame/flame-shader.ts`    | `seven-world.flame-body` 双后端 Shader 扩展（GLSL ES 3.00 + WGSL）：顶点高度加权摆动/扭转/径向呼吸/竖向抖动；片元 3D 值噪声域扭曲 + 角向舌瓣阈值切蚀 + 视角边缘柔化 + 距离 LOD 八度渐隐 + 黑体式 HDR 色带（根部蓝紫余烬→深橙→金→暖白核心）。 |
| `flame/flame-renderer.ts`  | 共享 `Material`（`unlit` / `blend` / `premultiplied` / 正面单面 `cullMode:'back'` / 不写深度）+ 静态实例数据（`version=1` 不再上传）按 48m 空间分块（6 块）交由渲染器视锥裁剪；每帧仅写一次 32-float uniform。                               |
| `flame/flame-particles.ts` | 零 GC SoA 池：火星 192 槽（复用 `shadingMode:'spark'` 速度拉伸 HDR 针状粒子，additive）、烟雾 64 槽（`shadingMode:'smoke'` 程序化受光 FBM 烟团，premultiplied）；按距离/朝向平滑降频，LOD1 约 45%，LOD2 停发。                               |
| `flame/flame-lighting.ts`  | 8 盏距离优先级暖色点光池（66m 截止），对相机焦点最近的火焰平滑交叉淡入淡出、轻微多频闪烁、随昼夜 `nightFactor` 提升强度；无动态阴影。                                                                                                        |
| `flame/flame-system.ts`    | 编排三层更新并输出实例化批次、billboard 批次、预热批次与 `FlameSystemStats`（锚点、分块、三角形、火花/烟雾、灯光、LOD、CPU 耗时）。                                                                                                          |

### 2.1 预设配置（统一接口）

| Profile                  | 尺寸（宽×高） | 温度/亮度/湍流     | 火星  | 烟雾          | 点光（日间强度 / 范围） |
| ------------------------ | ------------- | ------------------ | ----- | ------------- | ----------------------- |
| `small-torch` 小型火炬   | 0.34 × 0.56 m | 1.00 / 0.90 / 0.86 | 0.9/s | 默认关闭（0） | 7.0 / 8.2 m             |
| `large-torch` 大型火炬   | 0.46 × 0.84 m | 1.04 / 1.00 / 0.94 | 1.6/s | 关闭（0）     | 10.5 / 11.0 m           |
| `large-brazier` 大型火盆 | 0.80 × 1.04 m | 1.08 / 1.10 / 1.00 | 2.2/s | 0.2/s         | 18.0 / 14.0 m           |
| `campfire` 地面篝火      | 1.16 × 0.90 m | 1.02 / 1.06 / 1.16 | 3.2/s | 0.55/s        | 18.5 / 14.5 m           |

七世界地图现有 28 个 `RoadBorderSystem` 火盆全部以 `large-brazier` 接入（锚点基座 `anchor.y - 0.14` 使火焰根部落入火盆内）；其余三类只需通过 `FlameAnchorSpec.profile` 配置即可复用同一渲染/粒子/光照系统，单元测试覆盖全部 4 类。

### 2.2 关键集成改动

- `Stage1BiomePropsLayer`：移除原球体火焰网格、材质、实例缓冲与逐帧火焰更新，仅保留火盆模型与 28 个 `BrazierAnchor`。
- `Stage2VfxLayer`：移除旧的火盆火星混合发射（避免与新粒子系统重复），保留神殿/裂隙/瀑布/熔岩/战斗 VFX。
- `ArenaRenderer`：创建并更新 `FlameSystem`；预热阶段纳入其 6 个实例化批次与 smoke/spark billboard 批次；渲染阶段合并火焰 billboard 批次（烟雾先于火星）；新增 `getFlameStats()` / `getRenderStats()`。
- `main.ts`：仅在 `?debug=1` 时暴露只读诊断桥 `window.__sevenWorldDebug = { renderer, world }`，用于本轮性能/视觉复核与后续回归诊断，不影响普通启动。

### 2.3 引擎侧配套（ADR-0137）

- `packages/renderer-webgl2/src/instanced-mesh-shader.ts`：实例化顶点着色器加入 `u_ext[8]` 与扩展 marker，支持 `extLocalPos` / `extLocalNormal` / `extModel`。
- `packages/renderer-webgl2/src/gl-shader-ext.ts`：新增 `patchGlslInstancedVertexShader`、`getInstancedMeshProgram(gl, kind, ext)`，预热按 `instanced-unlit:${id}` / `instanced-pbr:${id}` 收集；普通网格缓存键保持不变。
- `flame/flame-shader.ts` 顶点随机种子改为实例平移 `extModel[3].xz`，保证同一火盆所有顶点共享相位，避免逐顶点坐标哈希导致撕裂。
- `ArenaRenderer` 使用 `simTime` 差分推导 `flameDt`（钳制 `<= 0.05s`）驱动火星/烟雾池，确保暂停/抽卡弹窗期间火焰主体与粒子同步冻结。
- `packages/renderer-webgl2/src/gl-instanced-mesh.ts` / `gl-sub-renderers.ts` / `webgl2-backend.ts`：实例化 draw 选择扩展程序并上传 `u_ext`；仅在真正使用 `instanced-unlit` 扩展程序时跳过 PBR 片段级绑定，保留风动/VAT 顶点上传及无扩展 `unlit` 回退到 `instancedPbrProgram` 时的完整 PBR 状态上传。
- `packages/renderer-webgl2/src/gl-shader-ext.ts` / `packages/renderer-webgpu/src/shader-ext-wgsl.ts`：阴影顶点补丁同步注入 `extModel`。
- `packages/renderer-webgl2/src/gl-prewarm-plan.ts`：带扩展的实例化 PBR 不再多编译内置 `instancedPbrProgram`；无扩展的实例化 `unlit` 预热 `instancedPbrProgram` 以对齐运行时回退。
- 限制：实例化阴影深度通道仍不执行扩展顶点变换；火焰 `castShadow: false`，不依赖该路径。

---

## 3. 视觉验证

运行环境：Windows 11 / Chrome 158 / NVIDIA GeForce RTX 4080（WebGL2 经 ANGLE D3D11，WebGPU Lovelace），内置浏览器 1920×1400 视口。分别强制 `?backend=webgl2` 与默认 WebGPU 启动，控制台除 `favicon.ico` 404 外无 Shader/运行时错误。

| 场景                           | 截图                                                                                               | 观察结果                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 单个火盆近景（白昼，WebGL2）   | [seven-world-flame-brazier-day.jpg](../assets/screenshots/seven-world-flame-brazier-day.jpg)       | 火焰根部嵌入火盆、盆沿受暖光；多火舌轮廓、外橙内金与暖白高光核心可辨；火星少量；烟雾为低饱和淡灰团；无矩形边界/黑边。 |
| 单个火盆近景（黄昏，WebGL2）   | [seven-world-flame-brazier-dusk.jpg](../assets/screenshots/seven-world-flame-brazier-dusk.jpg)     | 黄昏环境光下火焰层次更明显，盆沿/石柱顶面呈受控暖色反光。                                                             |
| 单个火盆近景（月夜，WebGL2）   | [seven-world-flame-brazier-night.jpg](../assets/screenshots/seven-world-flame-brazier-night.jpg)   | 火盆石沿、柱顶与邻近石砖形成明确但不过曝的暖色光池，外围地面保持夜色，未整体变橙。                                    |
| 中央石桥多火盆（白昼，WebGL2） | [seven-world-flame-braziers-day.jpg](../assets/screenshots/seven-world-flame-braziers-day.jpg)     | 4 个桥头火盆同时可见，共享同一实例化材质与 Shader，大小/相位/火舌形态存在差异，未出现排序错误或互相遮挡异常。         |
| 中央石桥多火盆（月夜，WebGL2） | [seven-world-flame-braziers-night.jpg](../assets/screenshots/seven-world-flame-braziers-night.jpg) | 多火盆夜景保持暖光池，火焰与战斗/水面/地形同时正常渲染。                                                              |
| 远距 LOD（62m，白昼，WebGL2）  | [seven-world-flame-lod-far.jpg](../assets/screenshots/seven-world-flame-lod-far.jpg)               | 远处火焰仍保留动态外形与橙黄层次（非静态圆点），粒子已自动停发/缩减；切换无突跳。                                     |
| WebGPU 近景/夜景/多火盆        | 双后端人工核对（同一 URL 去掉 `backend=webgl2`）                                                   | WebGPU 画面与 WebGL2 一致（火焰形状、颜色、烟雾、火星、暖光与受光石面）；`backendId === 'webgpu'`，无 WGSL 校验错误。 |

补充验证：白昼/黄昏/月夜、近景（distance=9/10）、常规 MOBA 视角（distance=27）与远距（distance=62，查看 `lod0=0, lod1=7, lod2=21`）均实机运行；镜头拖动/缩放与战斗单位持续渲染正常。

---

## 4. 性能数据（修改前后同条件对比）

**方法**：在 `6c0484d` 干净 detached worktree（修改前）与当前工作区（修改后）使用同一 `tools/browser-check.mjs` 无头 Chrome 流程：1600×900、DPR 1、默认出生点相机、隐藏 Draft 弹窗、预热稳定 3.5s 后采集 150 帧 `requestAnimationFrame` 间隔；WebGPU 与强制 WebGL2 分别测量。设备为上述 RTX 4080。帧间隔为浏览器端观测，不是独立 GPU 时间戳；Seven World 未暴露 GPU timestamp 读回接口，因此不伪造 GPU Pass 时间。

| 指标                                 |                                                 修改前 WebGPU |                                                             修改后 WebGPU | 修改前 WebGL2 |   修改后 WebGL2 |
| ------------------------------------ | ------------------------------------------------------------: | ------------------------------------------------------------------------: | ------------: | --------------: |
| 帧间隔中位数                         |                                                        6.3 ms |                                                                    6.3 ms |        6.4 ms |          6.4 ms |
| 帧间隔 P95                           |                                                       12.6 ms |                                                                   12.6 ms |       12.6 ms |         12.6 ms |
| HUD FPS（约 4s 窗口）                |                                                           120 |                                                                       118 |           108 |             105 |
| Draw Calls（HUD / `getRenderStats`） |                                                           285 |                                                                       285 |           285 |             286 |
| 场景三角形（`getRenderStats`）       |                                        未统计（基线无诊断桥） |                                                                   380,822 |        未统计 |         380,888 |
| 火盆/火焰实例数                      |                                                            28 |                                                                        28 |            28 |              28 |
| 火焰主体批次                         |                                   2（外球/内球各 1，28 实例） |                                  6 个空间分块（按视锥裁剪，可见子集提交） |             2 |               6 |
| 火焰主体三角形                       |                                          旧球体方案（未单列） |                                                         8,400（300/实例） |    旧球体方案 |           8,400 |
| 动态火盆点光                         |                          28（加其它 5 盏共 33，超过 32 上限） |                                                8 灯池（加其它 5 盏共 13） |   28（共 33） | 8 灯池（共 13） |
| 火星 / 烟雾粒子                      | 旧火星混入 `Stage2VfxLayer` 共享 840 槽池，无独立统计；无烟雾 | 独立有界池：192 / 64；出生点视角实测火星 8、烟雾 0（WebGPU）/ 2（WebGL2） |          同左 |  火星 8、烟雾 2 |
| 火焰系统 CPU 更新耗时                |                                                        未埋点 |                                              0.028 ms/帧（`updateCpuMs`） |        未埋点 |     0.033 ms/帧 |
| LOD 分布（LOD0/LOD1/LOD2）           |                                                             — |                                                                2 / 4 / 22 |             — |      2 / 4 / 22 |

**结论**：在相同场景与条件下，新旧方案中位帧间隔与 P95 帧间隔一致（6.3–6.4ms / 12.6ms），Draw Calls 差异在 ±1 内（WebGL2 火焰由 2 个批次变为可见分块批次，同时视锥裁剪剔除不可见分块），HUD FPS 波动属测量噪声范围；新方案在几何细节大幅提升（300 三角形/实例的程序化双壳火焰 + 独立粒子 + 共享 Shader）的同时，把动态点光从 28 个降到 8 个有界灯池，火焰实例数据完全静态（零逐帧实例上传），逐帧 CPU 更新约 0.03ms。由于基线无 GPU 计时读回与旧火焰 CPU 埋点，GPU Pass 耗时和旧火焰 CPU 更新耗时列为“未测量”，不以 FPS 单独充当 GPU 时间。

**额外场景观测**：在石桥标准视角（distance=27）实测 WebGL2 约 79–125 FPS / 460–480 draws（含战斗单位与 VFX 波动）；远距 62m 视角 LOD 分布 `0 / 7 / 21`、火星 7、烟雾 0、79 FPS / 480 draws。WebGPU 近景得知 `activeLights=8/8`、LOD `6/5/17`。

---

## 5. 文件清单

**新增**

- `apps/seven-world/src/render/flame/flame-profile.ts`
- `apps/seven-world/src/render/flame/flame-geometry.ts`
- `apps/seven-world/src/render/flame/flame-shader.ts`
- `apps/seven-world/src/render/flame/flame-renderer.ts`
- `apps/seven-world/src/render/flame/flame-particles.ts`
- `apps/seven-world/src/render/flame/flame-lighting.ts`
- `apps/seven-world/src/render/flame/flame-system.ts`
- `tests/integration/seven-world-flame.test.ts`
- `docs/adr/0137-instanced-material-shader-extensions.md`
- `docs/development/seven-world-flame-system.md`（本文）
- `docs/assets/screenshots/seven-world-flame-*.jpg`（6 张）

**修改**

- `apps/seven-world/src/render/stage1-biome-props.ts`（移除旧球体火焰，保留火盆与锚点）
- `apps/seven-world/src/render/stage2-vfx.ts`（移除旧火盆火星混合发射）
- `apps/seven-world/src/render/arena-renderer.ts`（火焰系统接入、预热、渲染合并、诊断接口）
- `apps/seven-world/src/app/main.ts`（`?debug=1` 诊断桥）
- `packages/renderer-webgl2/src/instanced-mesh-shader.ts`
- `packages/renderer-webgl2/src/gl-shader-ext.ts`
- `packages/renderer-webgl2/src/gl-instanced-mesh.ts`
- `packages/renderer-webgl2/src/gl-sub-renderers.ts`
- `packages/renderer-webgl2/src/gl-prewarm-plan.ts`
- `packages/renderer-webgl2/src/webgl2-backend.ts`
- `packages/renderer-webgpu/src/shader-ext-wgsl.ts`
- `packages/renderer-webgl2/tests/shader-extension.contract.test.ts`
- `packages/renderer-webgl2/tests/gl-instanced-emissive.test.ts`（部分 mock 保留真实 shader 常量导出）

---

## 6. 验证记录

| 检查                       | 结果                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:arch`          | 通过（61 条既有文件大小 warning，0 error；`webgl2-backend.ts` 保持 ≤ 450 行）。                                                                                                                                                                                                                                                        |
| `pnpm typecheck`           | 通过。                                                                                                                                                                                                                                                                                                                                 |
| `pnpm lint`                | 通过（0 error/0 warning）。                                                                                                                                                                                                                                                                                                            |
| `pnpm check:graphics`      | **59 pass / 0 fail**（含 G007 法线矩阵契约）。                                                                                                                                                                                                                                                                                         |
| `pnpm seven-world:build`   | 通过（`tsc --noEmit && vite build`，构建约 2.6s）。                                                                                                                                                                                                                                                                                    |
| 针对性集成/契约测试        | 10 个文件 / **60 tests 全部通过**（Seven World M0–M4、env-assets、新 flame 测试 4/4、双端 shader-extension、gl-instanced-emissive）。                                                                                                                                                                                                  |
| 全量 `pnpm test`           | **215 文件通过 / 2 文件失败；648 tests 通过 / 2 tests 失败**。失败为本次未改动区域：`tests/integration/phase7-terrain-materials-gtao.test.ts`（`borderDiffSum / 64 = 33.75` 不小于 24，程序化纹理文件本轮未修改）与 `packages/renderer-webgl2/tests/webgl2-backend.contract.test.ts`（既有 `lodFade` 断言失败，已记录于 12-27 交接）。 |
| Prettier（仅本轮改动文件） | 全部格式一致；未运行全仓 `format:check` 以免触碰仓库既有 31 个无关格式失败文件。                                                                                                                                                                                                                                                       |
| 浏览器实机                 | WebGL2 与 WebGPU 均启动成功，火焰/粒子/灯光工作，无新增 Shader 或运行时错误；截图见 §3。                                                                                                                                                                                                                                               |

---

## 7. 剩余边界与后续风险

1. 仅 `large-brazier` 在本轮接入七世界现有 28 个火盆锚点；`small-torch` / `large-torch` / `campfire` 已在配置接口与集成测试中支持，但地图尚未新增对应新模型/新摆放点（遵守“不改建筑与模型”的约束）。
2. 实例化阴影深度通道尚不支持扩展顶点变换；本火焰材质关闭投影（`castShadow: false`），若未来需要变形阴影需扩展 ADR-0137 契约。
3. Seven World 现有 `volumetricFog.enabled = false`；火焰未与体积雾体素耦合，仅在现有峡谷云/环境雾与昼夜/后处理管线下验证。
4. 性能仅在 RTX 4080 无头 Chrome 上实测；未覆盖低端 GPU、移动端与长稳内存曲线，也未采集独立 GPU timestamp。
5. 火焰动画与粒子均由 `simTimeSec`（及其差分 `flameDt`）驱动；暂停/抽卡弹窗期间同步冻结。
