# Seven World 画面建模精修、开局卡顿根治与引擎深度优化总计划

> 状态：**设计基线（待分阶段评审实施）**  
> 适用分支：`dev-7w`  
> 关联文档：[AGENTS.md](../../AGENTS.md) · [ADR-0140](../adr/0140-governance-convergence-and-tier0.md) · [seven-world-scene-polish-perf.md](./seven-world-scene-polish-perf.md) · [bench-seven-world.mjs](../../tools/bench-seven-world.mjs) · [bench-seven-world-vfx.mjs](../../tools/bench-seven-world-vfx.mjs)

本文档基于对 `apps/seven-world/` 与 `packages/{renderer-core,renderer-webgpu,renderer-webgl2,graphics}/` 的源码级审计编写，覆盖 **防御塔分次攻击与仇恨指示重构、画面与建模深度美化、开局多次严重卡顿根因与根治、低性能设备专项适配、对标 Three.js / Babylon.js / Filament 的引擎深度优化** 五大专题及 **Phase 0 → Phase 5** 实施路线与量化验收 KPI。

---

## 0. 当前基线与架构边界纪律（ADR-0140）

### 0.1 已验证性能与质量基线（`dev-7w`，`1414x800`，`quality=balanced`）

| 指标                        |                                          WebGPU |                                          WebGL2 | 备注                                                         |
| --------------------------- | ----------------------------------------------: | ----------------------------------------------: | ------------------------------------------------------------ |
| 冷启动耗时 `initComplete`   |                                      `8,207 ms` |                                     `20,507 ms` | 含主线程同步 IBL 与程序化纹理烘焙                            |
| P1 VFX `radiant_tower_fire` | `dc=201 (sh=48)` / `tris=385,576` / `sub=1.8ms` | `dc=201 (sh=48)` / `tris=385,570` / `sub=2.7ms` | 0 控制台/校验错误                                            |
| P1 VFX `dire_tower_fire`    | `dc=151 (sh=30)` / `tris=372,798` / `sub=1.8ms` | `dc=151 (sh=30)` / `tris=372,812` / `sub=2.5ms` | 0 控制台/校验错误                                            |
| P1 VFX `backdoor_and_siege` |  `dc=116 (sh=9)` / `tris=372,354` / `sub=1.4ms` |  `dc=117 (sh=9)` / `tris=372,838` / `sub=1.6ms` | 蜂窝六边形护盾双端一致                                       |
| P1 VFX `tower_destruction`  |  `dc=118 (sh=3)` / `tris=372,854` / `sub=1.3ms` |  `dc=121 (sh=3)` / `tris=373,600` / `sub=1.9ms` | 碎石/烟火/折射冲击环双端一致                                 |
| 门禁基线                    |                                               — |                                               — | `231` 测试文件 / `712` 用例 / `60` 图形契约 / `143` ADR 全绿 |

### 0.2 应用层 vs 引擎层海关边界（严格遵循 ADR-0140）

| 归属层                                                       | 范围                                                                                                                                                                                                                        | 约束                                                                                                                          |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **应用层（`apps/seven-world/`）**                            | 防御塔分次攻击表现、仇恨视线、英雄/小兵/攻城车建模、防御塔结构、峭壁与色调、画质档位预设、Worker/IDB 纹理缓存、两帧隐式预热                                                                                                 | 零业务逻辑/RNG/确定性哈希改动，不污染 `@ure/*`                                                                                |
| **引擎通用层（`packages/renderer-*`、`packages/graphics`）** | WebGPU 分频 BindGroup 与单 Encoder/单 Submit、完整异步 `prewarm`、`RenderQueue` 材质排序、CSM 逐级视锥剔除、WebGL2 共享 `SceneUBO`/状态缓存、`static-batch` 接线、GPU IBL/PMREM、双端着色器漂移治理、`autoQuality`/DRS 门面 | 每项变更抽象为通用原语，必须配套 **新增 ADR + 契约测试（`*.contract.test.ts`）** 与 `node tools/check-adrs.mjs --write-index` |

---

## 1. 专题一：防御塔分次攻击与克制仇恨锁定指示重构

### 1.1 现状根因定位

在 `apps/seven-world/src/render/vfx/structure-combat-vfx.ts` 中，只要 `st.targetUnitId !== null`（防御塔索敌期间的每一帧），代码都在持续绘制：

- **天辉（Radiant）**：常驻粗亮奥术光束（`emitBeam`，宽 `0.16 * heatScale`）+ 高亮金色螺旋丝带（`emitSpiralHelix`）+ 塔顶与目标处强星芒；
- **夜魇（Dire）**：常驻 21 Hz 分叉分形闪电链（`emitFractalLightning`，10 段、2 股、2 分叉、宽 `0.11 * heatScale`）。

虽然 `sim-world.ts` 实际是**按攻速节拍发射独立弹体（`tower-shot`）**，但视觉上持续的闪电/粗光束让塔看起来像“连续激光塔 / 特斯拉电塔”，与独立飞行的炮弹严重违和且干扰团战可读性。

### 1.2 目标四段式表现设计（对标 Dota 2 / LoL 竞技可读性）

1. **克制仇恨锁定指示（Aggro Sightline）**
   - **彻底移除**索敌期间常驻的分形闪电链（`emitFractalLightning`）与常驻粗光束/金色螺旋丝带；
   - 改为极细、低透明度的**半透虚线/微光指示线**（`halfW ≈ 0.035`，`alpha ≈ 0.24–0.38`），颜色克制（天辉淡青蓝、夜魇暗橘红），仅在**锁定玩家英雄时**略微提升清晰度并附带克制提示音，锁定小兵时更弱（`alpha ≈ 0.16–0.22`），做到“余光可辨、不抢战场”；
   - 目标脚下仅渲染柔和微脉动锁定细环，不堆叠刺眼贴图。
2. **分次独立蓄力前摇（`attackChargeProgress ∈ [0.68, 1.0]`）**
   - 在每次发射前约 `0.35s`，塔顶水晶/熔火核亮度柔和收敛并加速自转，向内汇聚 2–3 枚细小能量微粒（`CRYSTAL_SHARD` / 熔火火星）；
   - 严格控制 `emissiveColor` 峰值，避免在 AgX 色调映射下过曝成奶白色球体。
3. **分次独立弹体发射与飞行（`towerFire` → `tower-shot`）**
   - 发射瞬间触发克制炮口星芒与瞬态点光闪光（低档关闭动态光）；
   - **天辉弹体**：刻面水晶长矛 + 细长清晰彗尾与少量晶尘拖尾；
   - **夜魇弹体**：裂纹玄武岩熔火陨石 + 轻薄火焰/烟雾尾迹（彻底脱离常驻闪电）；
   - 随连续攻击层数 `heatStacks` 递增，弹体尺寸与火核色温逐级微升，直观传递“塔伤叠层”信息。
4. **命中反馈**
   - 以阵营色彩火星飞溅/微弱碎光与目标边缘光（rim）脉冲代替当前刺眼的全白 `hitFlashMat`；
   - 塔对偷塔保护状态（`backdoorActive`）保留已验收的双端一致 sRGB 蜂窝六边形护盾。

### 1.3 涉及文件（纯表现层，零 sim/RNG 变更）

- [structure-combat-vfx.ts](../../apps/seven-world/src/render/vfx/structure-combat-vfx.ts)
- [vfx-ribbon-bank.ts](../../apps/seven-world/src/render/vfx/vfx-ribbon-bank.ts)（新增轻量虚线/细视线绘制辅助函数 `emitSubtleSightline`）
- [stage2-structures.ts](../../apps/seven-world/src/render/stage2-structures.ts)
- [combat-visuals.ts](../../apps/seven-world/src/render/combat-visuals.ts)

---

## 2. 专题二：游戏画面与建模深度美化方案

### 2.1 角色、小兵与攻城车建模升级（解决割裂感并暴降 Draw Call）

**源码审计瓶颈（[voxel-rig.ts](../../apps/seven-world/src/render/voxel-rig.ts)）：**

- 全文件共 **44 处 `out.push()`**，躯干/四肢/披风/头盔主要由裸 `createBoxGeometry` 拼接，方块感强，与精修石板、植被、水面风格割裂；
- 单名英雄每帧提交 **11–12 个非实例化 Draw Call**，其中 **7 个部件投射阴影** × 3 级 CSM 级联 = **21 次阴影 Draw Call / 英雄**；
- 单个近战/远程小兵约 **9 个 Draw Call**；
- 5v5 团战（10 英雄 + 14 小兵）仅单位就产生 **240+ 主通道 DC + 210+ 阴影 DC**，且 `hitFlashMat` 受击全白闪光破坏材质层次。

**升级方案：**

| 对象             | 建模与材质重构                                                                                                                    | 渲染管线路径                                                   |                   预计 DC（主通道） |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------: |
| 7 名英雄         | 统一倒角低多边形奇幻剪影（清晰肩甲、头盔、下摆/披风、武器与法杖比例）；顶点色烘焙 AO 与垂直明暗渐变；PBR 金属/布料/皮质粗糙度分层 | 接入引擎已有 **128 关节 GPU Skinning（`jointMatrices`）**      |         `1–2 DC / 英雄`（降约 85%） |
| 近战/远程/超级兵 | 合并骨架与护甲造型（盾牌、长剑、兜帽法袍、双肩护铁）；统一阵营识别色                                                              | **GPU Instancing + VAT Skinning（`vatTexture` + `animData`）** | 全波 14 兵合计 `3–4 DC`（降约 96%） |
| 攻城车（Siege）  | 独立雕刻木轮、铁箍车架、配重抛石/臼炮筒与阵营旗帜                                                                                 | Instanced Mesh + 车轮/炮管局部动画                             |                       `1 DC / 阵营` |
| 受击反馈         | 废除全白 `unlit` `hitFlashMat`                                                                                                    | 风格化边缘光脉冲（`stylized.rim`）+ 方向性受击火星             |                  零额外材质变体切换 |

### 2.2 防御塔、基地与建筑精修

- **夜魇防御塔顶部**：将当前光滑过曝的奶黄蛋形球体改为 **裂纹黑曜石笼架 + 内嵌暗红熔火核**（双层几何 + 克制自发光裂纹），远近景均具威胁感；
- **天辉防御塔顶部**：多面切割半透奥术棱晶 + 细化金属星盘环（倒角/金属度拉开与石材对比）；
- **塔身与基地细节**：补充底座磨损倒角、缺角台阶、布质阵营旗帜、接触阴影领口与 `< 42%` 血量时的裂缝贴花与暗烟火苗；
- **建筑受击**：延续 P1 已修好的“仅核心微脉冲、不白闪石鳍”，搭配细碎石屑与能量火花。

### 2.3 地形、峭壁、植被与全局色彩氛围

- **修复夜魇 T1 后方远景峭壁 UV 拉伸/暗斑**：在 `cliffDetails` / 悬崖几何处改为分段 UV 或启用三平面投影（Triplanar），增设阶梯岩台打破垂直黑墙感；
- **石板道路宏观变化**：增加跨块暖/冷色阶变化与边缘磨砂磨损，减少重复灰块观感；
- **双阵营冷暖分离（AgX + 克制 Bloom）**：
  - 天辉：冷青灰远雾 + 暖石灰石板 + 深森林橄榄绿 + 温暖日光；
  - 夜魇：深炭玄武岩 + 暗绯红枫叶/荆棘 + 克制熔岩琥珀橙；
- **水体与地表融合**：保持现有河道写实水体与已验收的蓝青色神符激活光效，不破坏可走区域与战术草丛玩法边界。

---

## 3. 专题三：开局多次严重卡顿（Stutter / Hitch）根因定位与根治方案

### 3.1 六项源码级根因清单

| 编号   | 现象与触发时机                                    | 源码证据                                                                                                                                                                                                                         | 根因说明                                                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **H1** | 启动黑屏/加载慢（WebGPU `8.2s` / WebGL2 `20.5s`） | [canyon-ibl.ts](../../apps/seven-world/src/render/canyon-ibl.ts)、[arena-renderer.ts](../../apps/seven-world/src/render/arena-renderer.ts)、[stage1-terrain-splat.ts](../../apps/seven-world/src/render/stage1-terrain-splat.ts) | 构造函数在主线程同步调用 CPU `bakeHdrEnvironment`（而 [compute-ibl-baker.ts](../../packages/renderer-webgpu/src/compute-ibl-baker.ts) 已存在 GPU Compute 版本）；同时主线程同步生成 `768×384` 地形图 + 4×2 图集、5× `createGeologicalCliffPbr`、8× `createBotanicalLeafCardPbr` |
| **H2** | 第 1 帧严重卡顿                                   | [gtao-pass.ts:43](../../packages/renderer-webgpu/src/gtao-pass.ts#L43)                                                                                                                                                           | WebGPU `GtaoPass` 未纳入 `runWebGpuPrewarm`，首帧同步编译 **4 条 RenderPipeline**                                                                                                                                                                                               |
| **H3** | 镜头首次移到中路河道时卡顿                        | [pipeline-prewarm.ts:46](../../packages/renderer-webgpu/src/pipeline-prewarm.ts#L46)                                                                                                                                             | `if (!entry.instanced && m.isWater && m.water) return Promise.resolve([])` **显式跳过了水体预热**                                                                                                                                                                               |
| **H4** | 镜头首次扫到羽状草丛时卡顿                        | [prewarm.ts](../../packages/renderer-core/src/prewarm.ts)、[pipeline-prewarm.ts](../../packages/renderer-webgpu/src/pipeline-prewarm.ts)                                                                                         | `BackendPrewarmPlan.hasGrass` 已计算，但 WebGPU `runWebGpuPrewarm` 未消费它，导致 `GrassPass` 首见草丛时同步编译                                                                                                                                                                |
| **H5** | 首次冒烟/塔毁爆炸/黑洞/调试线时卡顿               | [half-res-particles.ts:230,260](../../packages/renderer-webgpu/src/half-res-particles.ts#L230)、`distortion-pass`、`debug-lines.ts:93`                                                                                           | 半分辨率粒子降采样与合成、畸变解析、调试线管线均缺失 async prewarm                                                                                                                                                                                                              |
| **H6** | 单位/迷雾/多布局网格首次现身时卡顿                | [arena-renderer.ts](../../apps/seven-world/src/render/arena-renderer.ts)（prewarm 去重）、[voxel-rig.ts](../../apps/seven-world/src/render/voxel-rig.ts)                                                                         | 去重键仅用 `material.id                                                                                                                                                                                                                                                         | castShadow | hasEmissive`，**缺失顶点布局 `prim.layout.key`**；`armorMatCache`/`stealthMatCache` 及战争迷雾 overlay 切换也会在对局中懒编译 |

### 3.2 四步根治方案

1. **全管线异步预热闭环**
   - 补齐 WebGPU 与 WebGL2 全部缺失 Pass 的 `prewarm`：`WaterPass`、`GrassPass`、`GtaoPass`、`HalfResParticles`、`DistortionPass`、`DebugLines`、`FogPass`、`SsrPass`、`TaaPass`；
   - 修复 `arena-renderer.ts` 预热去重键，加入 `prim.layout.key`（静态/骨骼/实例化/法线/切线/顶点色维度），并对 `voxel-rig` 材质变体提前登记 representative item。
2. **GPU Compute IBL + Web Worker 纹理池 + IndexedDB 版本缓存**
   - WebGPU 后端启用已有 `bakeHdrEnvironmentWebGPU`（`compute-ibl-baker.ts`，预期 `< 15 ms`），WebGL2 改为轻量 GPU PMREM 或降采样 + 异步分帧；
   - 将 `ground-material-library`、`cliff`、`botanical leaf`、`terrain-splat` 纯数学纹理生成迁入 Web Worker 池（`Transferable ArrayBuffer` 零拷贝回传）；
   - 按“算法版本号 + `rockTexSize`/`leafTexSize` + 地图哈希”将生成结果写入 IndexedDB（二次打开热启动目标 `< 1.5 s`）。
3. **加载罩撤销前的 2 帧隐式 Warmup Drain**
   - 在 `#sw-loader` 淡出前执行 2 帧全要素离屏/预热渲染（强制触发一次水体、草丛、烟雾、畸变、GTAO、单位、迷雾覆盖层），确保加载完成后的首帧及首次移动视角实现 **0 次管线编译卡顿**。
4. **卡顿遥测纳入基准脚本与 HUD**
   - 在 [bench-seven-world.mjs](../../tools/bench-seven-world.mjs) 与 HUD 诊断信息中加入 `maxFrameMs`、`hitchCount33ms`（>33ms 帧数）与 `hitchCount50ms`（>50ms 帧数），以数据验证“开局零掉帧”。

---

## 4. 专题四：低性能设备专项适配方案（核显 / 轻薄本 / 老设备 / 移动端）

### 4.1 扩展四档画质 + `auto` 自动探测（替代现行 3 档）

| 参数                           | `ultra-low`（老核显/低端移动）                                      | `low`（集显/轻薄本）      | `balanced`（主流独显/M 系列） | `high`（高配独显）         |
| ------------------------------ | ------------------------------------------------------------------- | ------------------------- | ----------------------------- | -------------------------- |
| `dprCap`                       | `0.85`                                                              | `1.0`                     | `1.5`                         | `2.0`                      |
| 主通道 HDR / 后处理            | **直出交换链**（`applyOutputEncodingInMainPass`，零 `rgba16float`） | 简化 HDR 或关闭 Bloom     | 完整 HDR                      | 完整 HDR                   |
| 阴影                           | **静态 Blob 接触圆影**（关闭 CSM）                                  | `1024` / 2 级 / 无 PCF    | `1536` / 3 级 / PCF           | `2048` / 3 级 / PCF        |
| 接触阴影 / GTAO                | 关 / 关                                                             | 关 / 关                   | 开 / 开（单反弹）             | 开 / 开（多反弹）          |
| 水体                           | 轻量菲涅尔 + 程序波纹（零折射拷屏）                                 | 半分辨率折射              | 全分辨率折射                  | 全分辨率折射 + 金字塔      |
| Bloom / FXAA / Decal / 羽状草  | 关 / 关 / 关 / 关                                                   | 关 / 开 / 关 / 关         | 开 / 开 / 开 / 开             | 开 / 开 / 开 / 开          |
| 程序纹理（岩 / 叶 / 地形）     | `128` / `128` / `256×128`                                           | `192` / `192` / `512×256` | `256` / `256` / `768×384`     | `512` / `384` / `1024×512` |
| VFX 粒子倍率 / 动态光 / 畸变槽 | `0.30` / `0` / `0`                                                  | `0.55` / `0` / `0`        | `1.0` / `2` / `1`             | `1.25` / `4` / `2`         |
| 远景特效与纹理显存上限         | `64 MB`                                                             | `128 MB`                  | `256 MB`                      | `512 MB`                   |

### 4.2 自适应机制

- **硬件画像自动分级（`auto`）**：结合 `adapter.info`（WebGPU）/ `WEBGL_debug_renderer_info`（WebGL2）关键字（如 SwiftShader、Intel HD/UHD、Adreno/Mali 低端型号）、`navigator.hardwareConcurrency` 与 `deviceMemory` 初始化推荐档位；允许玩家手动覆盖并持久化至 `localStorage`。
- **带迟滞的动态分辨率缩放（DRS）**：维护滑动 60 帧 P90 帧时间窗口；仅缩放 3D Canvas 渲染分辨率（`1.0 → 0.85 → 0.72`），**保持 DOM HUD 始终以原生 DPR 清晰渲染**；设置降档 2 秒 / 升档 6 秒迟滞与最小变化阈值（避免反复抖动）。
- **视口外节流与显存预算**：屏幕外单位跳过骨骼矩阵与表情/披风物理更新；低档禁用额外 `halfRes` 与 `sceneCopy` 渲染目标，显著降低核显与移动端内存带宽消耗。

---

## 5. 专题五：图形库与渲染引擎深度优化（对标 Three.js / Babylon.js / Filament）

以下 9 项优化均来自对当前 `packages/renderer-*` 与 `packages/graphics` 源码的实测审查；如落地须按 ADR-0140 逐项建立 ADR 与契约测试。

| #      | 优化项与源码位置                                                                                                                                                                                                                                                                                                                                                          | 现状瓶颈                                                                                                                                  | 对标主流库做法                                                                                                  | 改造方案与预期收益                                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **E1** | **WebGPU 分频 `BindGroup` + 动态 Uniform Ring Buffer + 显式 `PipelineLayout`**<br>[mesh-pass.ts:315-370](../../packages/renderer-webgpu/src/mesh-pass.ts#L315)、[shadow-pass.ts](../../packages/renderer-webgpu/src/shadow-pass.ts)、[water-pass.ts](../../packages/renderer-webgpu/src/water-pass.ts)、[grass-pass.ts](../../packages/renderer-webgpu/src/grass-pass.ts) | 每帧按 `slots[this.cursor]` 顺序缓存，剔除/排序稍变即触发全量 `createBindGroup()` 重建与逐次 `writeBuffer()`，并全部使用 `layout: 'auto'` | Filament / Babylon WebGPU：按更新频率拆为 **Set 0（Frame）/ Set 1（Material）/ Set 2（Object Dynamic Offset）** | 共享显式 `GPUPipelineLayout`；Frame 与 Material 仅在脏时重建；Object 矩阵写入单一环形动态 UBO。预期消除 WebGPU 端 BindGroup 抖动并降低 JS 提交耗时 **35–55%** |
| **E2** | **WebGPU 每帧单 `GPUCommandEncoder` + 单 `queue.submit()`**<br>[shadow-pass.ts:274](../../packages/renderer-webgpu/src/shadow-pass.ts#L274)、[main-frame.ts:256](../../packages/renderer-webgpu/src/main-frame.ts#L256)、[post-pass.ts:406](../../packages/renderer-webgpu/src/post-pass.ts#L406)                                                                         | 单帧阴影级联 ×3 + 主通道 + 后处理共发出 **5–6 次 `queue.submit()`**                                                                       | Three.js WebGPURenderer / Filament：整帧录制到同一 Encoder，末尾一次提交                                        | FrameGraph 层统一持有帧级 `CommandEncoder`，仅在 `endFrame()` 提交 1 次；降低驱动同步开销与移动 GPU tile flush                                                |
| **E3** | **全管线异步 Prewarm + 模块化 WGSL 着色器**<br>[pipeline-prewarm.ts](../../packages/renderer-webgpu/src/pipeline-prewarm.ts)、`wgsl-pbr.ts`                                                                                                                                                                                                                               | 跳过水体/草/GTAO/半分辨率粒子/畸变；单一 uber-shader 导致变体编译重                                                                       | Babylon.js `ShaderStore` / Three.js TSL 按需拼接                                                                | 补齐所有 Pass 的 `resolveAsync`；拆出轻量 `unlit`/`basic`/`terrain` 独立 WGSL 模块，缩短冷启动管线编译耗时                                                    |
| **E4** | **`RenderQueue` 材质排序 + CSM 逐级视锥剔除 + 零分配 Command 复用**<br>[render-queue.ts:43](../../packages/renderer-core/src/render-queue.ts#L43)、[render-pass.ts:105](../../packages/renderer-core/src/render-pass.ts#L105)                                                                                                                                             | 不透明排序仅按 `shadingSortKey → mesh.id`，不聚合同材质；`ShadowRenderPass` 未按每级 CSM 视锥剔除；循环内逐 draw 创建命令对象             | Three.js `WebGLRenderLists`（`pipeline/material` 优先排序）与逐级阴影视锥裁剪                                   | 增加 `pipelineKey` + `material.id` 排序键；每个 CSM 级联独立执行 AABB 视锥测试（预计减少 **35–55%** 阴影 Draw Call）；复用 scratch command 对象消除 GC        |
| **E5** | **WebGL2 共享 `SceneUBO` + `WebGLState` 脏跟踪**<br>[gl-passes.ts](../../packages/renderer-webgl2/src/gl-passes.ts)、[gl-uniforms.ts](../../packages/renderer-webgl2/src/gl-uniforms.ts)                                                                                                                                                                                  | 每次绘制重复上传 **60–90 个 `gl.uniform*` / `bindTexture`**（含相机/太阳光/环境/阴影矩阵等帧级不变数据）                                  | Three.js `WebGLState` + `WebGLUniforms`（状态缓存 + 材质脏标记）                                                | 引入 `SceneUBO` 与 `MaterialUBO`，`GlStateAndResources` 增加材质 ID 与纹理单元绑定缓存；预期降低 WebGL2 JS CPU 开销 **50–65%**                                |
| **E6** | **接线 `static-batch.ts` + 标准化 VAT / Skinned Instancing**<br>`packages/renderer-core/src/static-batch.ts`                                                                                                                                                                                                                                                              | 静态合批工具已实现但未被 `ForwardRenderer` 调用                                                                                           | Three.js `BatchedMesh` / Unity SRP Batcher                                                                      | 支持同材质多子网格 `multiDraw` 或合批提交，并在 `@ure/graphics` 暴露标准化 VAT 动画实例接口                                                                   |
| **E7** | **GPU 原生 IBL/PMREM + 可选 KTX2/Basis 资产管线**<br>[compute-ibl-baker.ts](../../packages/renderer-webgpu/src/compute-ibl-baker.ts)                                                                                                                                                                                                                                      | 虽有 WebGPU compute baker，但 Seven World 仍走 CPU `bakeHdrEnvironment`；WebGL2 缺少 GPU PMREM                                            | Three.js `PMREMGenerator` + `KTX2Loader`                                                                        | 统一暴露 `bakeEnvironmentAsync()`（WebGPU Compute / WebGL2 GPU PMREM / CPU 回退），并完善 KTX2/Basis 压缩纹理接入文档与示例                                   |
| **E8** | **双端着色器漂移治理**<br>`wgsl-pbr-ext.ts` vs `pbr-ext-chunk.ts`、Clearcoat                                                                                                                                                                                                                                                                                              | 存在 `wgsl-pbr-ext.ts` 未接线及 clearcoat 双端实现近似差异                                                                                | Filament 单源材质参数 + CI 校验                                                                                 | 核实并补齐 `wgsl-pbr-ext.ts` 与 clearcoat 契约测试，禁止继续静默分叉                                                                                          |
| **E9** | **`@ure/graphics` 门面易用性升级**<br>`packages/graphics/src/`                                                                                                                                                                                                                                                                                                            | 缺少一键自动画质、DRS 与预热辅助 API                                                                                                      | Three.js/PlayCanvas 开箱体验                                                                                    | 增加 `detectQualityTier()`、`createDrsController()`、`prewarmScene()` 与轻量 `PerfOverlay` 辅助导出                                                           |

---

## 6. 专题六：分阶段实施路线图与量化验收 KPI

```mermaid
flowchart LR
  P0["Phase 0 (立即可做): 塔分次攻击/微弱仇恨指示 + 全管线异步Prewarm/2帧Warmup"] --> P1["Phase 1: Worker纹理池/IDB缓存 + GPU Compute IBL + 四档画质/DRS"]
  P1 --> P2["Phase 2: 角色/小兵/攻城车骨骼与VAT建模精修 + 塔核/峭壁精修"]
  P2 --> P3["Phase 3: 引擎深度优化 E1/E2/E4/E5 (BindGroup/单Submit/SceneUBO/CSM剔除)"]
  P3 --> P4["Phase 4: P2普攻弹体刀光 + P3/P4全英雄技能/状态特效"]
  P4 --> P5["Phase 5: 5v5团战压测 + 低端/SwiftShader/双端门禁验收"]
```

### 6.1 阶段范围、ADR 与门禁

| 阶段                      | 核心范围                                                                                                                                                           | 目标位置                                                                     | ADR / 契约要求                                      | 验证手段                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Phase 0**（最高优先级） | 防御塔分次攻击 + 克制仇恨视线 + 补齐 WebGPU/WebGL2 `prewarm` + 修复 dedup key + 2 帧隐式 Warmup + 卡顿遥测                                                         | `apps/seven-world/` + `packages/renderer-{core,webgpu,webgl2}/`              | 为补齐 prewarm 契约新增 ADR 与 `*.contract.test.ts` | 双端截图确认无常驻闪电、开局 `>33ms` hitch = `0`、`pnpm verify`                    |
| **Phase 1**               | `bakeHdrEnvironmentWebGPU` 接入、Web Worker 纹理池、IndexedDB 缓存、`ultra-low/low/balanced/high + auto`、DRS 控制器                                               | `apps/seven-world/`（可选上浮 `detectQualityTier`/`DRS` 至 `@ure/graphics`） | 若改 `@ure/graphics` 则补 ADR 与契约测试            | 冷/热启动基准对比、`ultra-low`/`low` 帧率验证                                      |
| **Phase 2**               | 7 英雄低多边形倒角骨骼模型（GPU Skinning）、小兵/超级兵 VAT 实例化、雕刻攻城车、夜魇裂纹黑曜石笼核、修复远景峭壁 UV 拉伸、边缘光受击脉冲                           | `apps/seven-world/src/render/`                                               | 纯应用层，零 `@ure/*` 改动                          | 角色特写/对线/双端截图、Draw Call 对比报告                                         |
| **Phase 3**               | 引擎深度优化：E1 分频 BindGroup + 动态 Ring UBO、E2 单 Encoder/单 Submit、E4 `RenderQueue` 材质排序 + CSM 逐级视锥剔除 + 零分配、E5 WebGL2 `SceneUBO` 与状态脏跟踪 | `packages/renderer-{core,webgpu,webgl2}/`                                    | 每项独立 ADR + 双端契约测试 + `pnpm bench`          | `pnpm bench` CPU 提交耗时与 `queue.submit`/BindGroup 计数验证                      |
| **Phase 4**               | 承接 VFX 总计划：P2 全单位普攻弹体/刀光渐隐/分级火花 + P3/P4 七英雄 35 技能与 5 种状态表现 + 环境联动                                                              | `apps/seven-world/src/render/vfx/`                                           | 纯应用层，保持确定性哈希不变                        | 技能连招与状态双端截图 + `seven-world-vfx-polish.test.ts`                          |
| **Phase 5**               | 5v5 团战高压基准（WebGPU `ultra-low`/`low`/`balanced`/`high` + WebGL2 `balanced` + SwiftShader）、双端着色器漂移清理（E8）与文档收口                               | 全仓测试与 `tools/bench-seven-world*.mjs`                                    | 同步 `docs/development/` 实测数据                   | `pnpm verify` + `pnpm check:plan` + `pnpm check:compat` + `pnpm seven-world:build` |

### 6.2 量化验收 KPI 目标表

| 验收维度                               |        当前基线（`balanced`） |                                                      目标值 | 测试条件                           |
| -------------------------------------- | ----------------------------: | ----------------------------------------------------------: | ---------------------------------- |
| 冷启动耗时（WebGPU / WebGL2）          |      `8,207 ms` / `20,507 ms` |                             **`≤ 2,800 ms` / `≤ 5,500 ms`** | 无缓存冷启（`1414x800`）           |
| 二次热启动耗时（IndexedDB 命中）       |                        未缓存 |                             **`≤ 1,500 ms` / `≤ 2,500 ms`** | 二次刷新同画质档位                 |
| 加载结束后卡顿帧（`>33ms` / `>50ms`）  |     首次扫河道/草/烟/爆炸卡顿 |                                               **`0` / `0`** | 首 30 秒全地图巡游 + 触发塔攻/爆炸 |
| 防御塔索敌视觉                         |   常驻粗光束 + 21 Hz 分形闪电 |             **细虚线微光（`alpha ≤ 0.38`）+ 独立蓄力/弹体** | 双端近景 + 正常对线视角人工复核    |
| 5v5 团战主通道 Draw Call（单位）       |       `240+`（含阴影 `450+`） |                                 **`≤ 35`（含阴影 `≤ 70`）** | 10 英雄 + 14 小兵 + 2 攻城车同屏   |
| WebGPU 每帧 `queue.submit()` 次数      |                      `5–6` 次 |                                                  **`1` 次** | 含 CSM 3 级 + 主通道 + 后处理      |
| WebGPU `balanced` 帧率（5v5 P95 帧时） |                        待压测 |                             **`≥ 90 FPS`（P95 `≤ 14 ms`）** | 独显 `1414x800`                    |
| WebGL2 `balanced` 帧率 / 提交耗时      | `sub = 1.6–2.7 ms`（P1 场景） |                            **`≥ 60 FPS`（`sub ≤ 1.4 ms`）** | 独显 `1414x800`                    |
| `ultra-low` / `low` 低配目标           |           未设 `ultra-low` 档 |                   **`ultra-low ≥ 45 FPS` / `low ≥ 60 FPS`** | 核显或软渲染/限速模拟环境          |
| 正确性与兼容性                         |                      `0` 错误 | **`0` 控制台错误、`0` WebGPU 校验错误、模拟哈希 100% 不变** | 双端实机 + Vitest 全绿             |

---

## 7. 风险与回退策略

- **WebGPU 显式 `PipelineLayout` 改动面大**：拆分为独立 PR / 阶段（Phase 3），保留与 `packages/renderer-core` 契约测试及 60 条图形数值契约逐一回归，不与美术建模改动混在同一次提交。
- **Worker 与 IndexedDB 兼容性**：检测到 Worker/IDB 不可用（隐私模式或受限沙箱）时，自动无感退回主线程分片生成，保证功能始终可用。
- **DRS 与竞技清晰度**：分辨率下限锁定在 `0.72` 且仅作用于 3D Viewport，绝不模糊小地图、血条数字与技能栏 HUD。
- **GPU Skinning / VAT 移行成本**：按“先 1 个英雄 + 1 种近战小兵做垂直切片并验证 DC/视觉 → 再批量铺开全部 7 英雄与小兵/攻城车”推进，避免一次性大规模重写导致回归。
