# 12 · Feather — 程序化全羽毛蜂鸟（Seven Engine 移植）

把参考工程 `codevember-2026/12`（“A rigged hummingbird, perched, with iridescent feathers”，作者 Theo Tillberg）的**整只程序化蜂鸟与完整场景交互**移植到 Seven Engine 的自研渲染管线，**不使用 Three.js**。

参考工程为 Theo Tillberg 的 `codevember-2026/12`（不在本仓库内；本移植不复制其 Three.js 依赖，仅复用 `public/branch.glb` 资产）。

引擎/图形库能力缺口、当前近似与升级验收记录在
[`docs/graphics/feather-bird-port-gaps.md`](../../../docs/graphics/feather-bird-port-gaps.md)。

> **移植状态（2026-12-23）**：鸟体、行为层、场景生态、实时双场景 Reveal 开场、空间音频、设置面板与大部分引擎缺口升级已接入 WebGL2 / WebGPU 双后端；自动门禁、浏览器回归、仍保留的近似与未接入项见下方[验证记录](#验证记录)与[缺口清单](../../../docs/graphics/feather-bird-port-gaps.md) §10。

## 致谢与声明

- **原版作品**：Codevember 2026 · Day 12「Feather」（程序化全羽毛蜂鸟），作者 **Theo Tillberg**（[@ttillberg](https://github.com/ttillberg)）。
- **原版 GitHub**：<https://github.com/ttillberg/codevember-2026/tree/main/12>（仓库 <https://github.com/ttillberg/codevember-2026>，MIT License）。
- **原版在线演示**：<https://ttillberg.github.io/codevember-2026/12/>。
- **感谢**：感谢 Theo Tillberg 创作并开源原版作品；原版 README 致谢 Fable 5.2（鸟体与 Blender 栖枝）与 Opus 5.5（场景、后处理与整合）；Codevember 2026 企划由 @thespite 分享 prompt list。本移植复用原版 `branch.glb` 资产与创意设定，改写至 Seven Engine 自研 WebGL2 / WebGPU 管线，不使用 Three.js。
- **用途声明**：本项目**仅用于演示和测试 Seven Engine / `@ure/graphics` 图形库引擎以及学习交流**，非商业发行，不代表原版作者或 Codevember 官方；原版作品及相关美术、创意的版权与署名归原作者所有。

页面左上角常驻显示原版 GitHub 链接与用途说明，点击「致谢与说明」打开完整致谢/声明弹层。

## 运行

```bash
pnpm demo:feather-bird
# 或
pnpm --filter @ure/example-feather-bird dev

# 生产构建
pnpm demo:feather-bird:build

# 集成契约测试 / 类型检查
pnpm exec vitest run tests/integration/feather-bird.test.ts
pnpm exec tsc -p apps/examples/feather-bird/tsconfig.json --noEmit
```

默认地址 `http://127.0.0.1:5188/`；在线演示 `https://ure-feather-bird.pages.dev`（`pnpm demo:feather-bird:deploy` 或 `pnpm deploy:all --only=feather-bird,site`）；`?backend=webgpu` 走 WebGPU，其余走 WebGL2。空间音频使用 `@ure/audio` 的 Web Audio 后端，首次点击或按键后解锁。

## 操作

- 画面拖动：绕蜂鸟旋转镜头（受原版前方/背面机位限制）；滚轮：缩放；双击 / “复位”：回到默认镜头
- 指针移动到鸟喙附近：鸣叫；移动到脚爪附近：沿树枝跳一步；扫过右侧花枝：拨动花苞；点击画面：在指针位置投下一颗带冠毛的种子
- 开场：默认用 `SceneOverlayRenderPass` 实时渲染带深度遮挡的毫米方格纸线稿（皮肤/喙/舌/眼/眼睑/瞬膜/腿爪与栖枝，隐藏羽毛），与彩色场景共用同一相机与时间；加载与线稿展示期间后台 `prewarm()` 彩色管线，约 1.6s 后用 1.6s smoothstep 实时交叉淡入彩色画面（无抓帧冻结）。`?nopost` 才回退到 2D 线稿快照遮罩 + 预热帧
- 快捷键：
  - `W` /「线稿」按钮：切换纸面网状线稿与彩色画面
  - `Space`：惊跳（startle，有概率直接飞走）；`R` 蓬松理毛；`S` 鸣叫；`L` 弹舌；`E` 理羽（或按钮）
  - `F` 飞走并在几秒后飞回；`G` 放一只小虫或苍蝇；`C` 循环切换羽色（0.55s 平滑过渡）；`B` 绕到背面/回到正面
  - `D` 播放半分钟行为演示；`P` 暂停/恢复时间；`H` 头部剖切线框（沿 `neck2 → head` 的真实裁剪平面与线框覆写）；`U` 隐藏界面/全屏；`M` 声音开关
- 右上角：设置面板（相机/画面/鸟/声音/工作台，滑杆/开关/下拉/工作台动作，值自动记忆）与隐藏界面/全屏按钮
- 左上角：原版 GitHub 源码链接、致谢与用途说明；点击「致谢与说明」打开弹层（`Esc` / 点击遮罩 / 关闭按钮关闭）
- **HUD 与双语（Seven Engine 风格）**：HUD 采用 Seven Engine 网站同源的视觉语言——`Sora` 标题 / `JetBrains Mono` 数据与标签（字体及许可证在 `src/fonts/`）、等宽细线边框与四角刻度、实时状态读数（`LIVE / FPS / TRIS / DRAW / BACKEND`）、墨色半透明胶囊按钮与 `#7ce0a8` 实时绿、纸面模式下自动切换为深墨色。支持 **中文 / EN** 即时切换（`?lang=en|zh` 或右上角 `中文 / EN` 胶囊，选择写入 `localStorage: ure-feather-bird-lang`）：标题、致谢/用途声明、操作提示、全部动作按钮、设置面板标签/分组/动作/重置按钮、声音状态、暂停提示、工具提示与 `aria-label` 均同步切换；`English` 下 `document.title` 同步为英文。
- **移动端**：HUD 顶部品牌与语言/设置/全屏位于同一安全区栏；标题/致谢限制在安全区内自动换行；底部动作条为单行横向滑动（尊重安全区），设置面板为底部可滚动抽屉，致谢弹层为底部卡片；触控按钮 ≥38px；短屏横屏自动切换为紧凑顶部栏、单行动作条与右侧设置面板；`prefers-reduced-motion` 下禁用动画。
- 右下角功能按钮：理羽、蓬松、鸣叫、弹舌、惊跳、投食、放虫、飞走、转身、演示、暂停、羽色、复位、线稿、声音
- 鼠标/指针移动：蜂鸟转头跟随；静止约 0.3s 后回看镜头/自行观察；苍蝇飞过时会追视
- 声音：`@ure/audio` 纯程序化 PCM 声景（零外部音频文件）——森林环境风、鸣叫/进食满足啾鸣（`sing`/`ate`）、理羽/蓬松/惊跳/啄击/小虫嗡鸣、飞行翅膀嗡鸣（多普勒 + 空间衰减 + 空气吸收 + 背向头部遮蔽低通）；总线 `ambient / voice / sfx / ui`；暂停/隐藏页面时随引擎暂停

### 调试参数

| 参数                                                              | 作用                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------ |
| `?backend=webgpu` / `webgl2`                                      | 选择渲染后端（默认优先 WebGPU，不可用回退 WebGL2）           |
| `?nointro`                                                        | 跳过开场线稿，直接显示彩色画面                               |
| `?drawing`                                                        | 直接停留在纸面网状线稿模式（按 `W` 可退回彩色画面）          |
| `?nopost`                                                         | 关闭引擎后处理（对照/排障；线稿失去 4× MSAA 并使用 2D 回退） |
| `?procbranch`                                                     | 不加载 `branch.glb`，使用程序化树枝                          |
| `?still`                                                          | 关闭手持晃动（相机固定）                                     |
| `?clean`                                                          | 初始隐藏界面（仅保留画面，移动指针到右上角可显示全屏按钮）   |
| `?nofuzz`                                                         | 隐藏鸟的绒羽层（不隐藏树枝苔藓茸毛）                         |
| `?skin`                                                           | 隐藏全部轮廓/飞羽/绒羽，只保留皮肤/硬质部件                  |
| `?demo`                                                           | 开场结束后自动播放行为演示                                   |
| `?pose=front\|profile\|up\|back\|three`                           | 固定头部注视朝向                                             |
| `?gaze=yaw,pitch,roll`                                            | 固定头部朝向（角度）                                         |
| `?palette=0..4`                                                   | 选择调色板（Rufous / Anna's / Sapphire / Fiery 等色相变换）  |
| `?quiet`                                                          | 关闭自发行为（只保留基础呼吸与视线反射）                     |
| `?fluff=..&spread=..&fan=..&jaw=..&tongue=..&blink=..&arousal=..` | 固定对应姿态通道                                             |
| `?do=preen,ruffle,sing,lick,startle,flee,hop` + `?side=L\|R`      | 启动时触发行为                                               |
| `?noflash`                                                        | 关闭羽毛结构色闪变                                           |
| `?debug=normals\|depth`                                           | 引擎调试视图                                                 |
| `?gpuTiming=1`                                                    | WebGPU 硬件计时（由 `example-backend` 透传）                 |

## 已移植内容

- **骨架与蒙皮**：84 根骨骼（与参考工程一致；ADR-0108 把 GPU 蒙皮上限由 48 提升到 128），含逐根飞羽/次级飞羽/尾羽、喉盾 sheet、舌/眼睑/瞬膜/脚爪；WebGL2 `SkinPalette` UBO 与 WebGPU uniform palette 双后端一致。
- **放样身体与羽毛**：`species.ts`、`loft.ts`、`plumage-*.ts` 完整移植 145k 轮廓羽/扇贝喉盾/飞羽条带/尾羽/绒羽壳 + 身体底皮；按 ADR-0107 打包 `CUSTOM_0..7`，使用引擎 `shadingModel:'feather'` 渲染（Alpha-to-Coverage 羽枝、结构色/虹彩、下表面透光）。
- **硬质部件与眼睛**：喙/上下颌/口腔蹼/舌/眼球/眼睑/瞬膜/腿爪/底皮程序化重建；眼球用 1D 径向 cosine 虹膜贴图（`eye-texture.ts`）+ 低粗糙度 PBR，并通过 `MaterialShaderExtension`（`feather-bird.eye-glint`，ADR-0112）在 GLSL/WGSL 双后端程序化生成树冠天空间隙反射、主/补高光（`affectsShadow:false`）。
- **完整行为层**：`Posture → Breath → Gaze → Blink → Ruffle → Tail → Wings → Forage → Mouth → Preen → Hop → Startle → Flee` 全部移植：
  - `hop.ts`：沿栖枝蹲伏-抛物线跳步-落地缓冲，脚爪按栖枝局部斜率/粗细缩放，头部滞后；
  - `forage.ts`：注视种子/小虫，计算可达范围并自动沿树枝挪动，伸颈瞄准-啄击-叼住-卷舌吞下；
  - `flee.ts`：蓄力-起飞消失-数秒后从另一侧俯冲回来-张尾刹车-落枝-抖羽；`wingBlur.ts` 提供飞行拖影扇形网格；
  - `mind` 事件总线、饥饿/警觉/冻结/瞄准锁定等状态完整保留。
- **行为层之外的食物与生态**：
  - `scene/seeds.ts`：点击/投食生成带冠毛的种子；空中缓慢下沉/旋转/受风漂移；被叼住后折拢并随舌缩入；吞下后消失。
  - `scene/insects.ts` / `scene/bug.ts`：小虫盘旋/急转/躲避啄击，可被吞下；`scene/ambient.ts` 另有远处飞过的苍蝇（真实 3D 网格 + 双翼）。
  - `scene/ambient.ts`：40 个浮尘微粒（billboard additive，`bokeh:true, bokehMinPixels:1.4`，ADR-0121 按 CoC 散景展开）、落绒（ruffle 抖落的绒羽，alpha billboard，`depthWrite:true, alphaCutoff:0.12`）、苍蝇、过境种子；`ruffle` 会同步抖落浮尘与绒羽。
- **场景与栖枝**：
  - `branch.glb`（`public/branch.glb`）经 `@ure/assets` `parseGlb` + `EXT_texture_webp` 解码（ADR-0109），并迁至 `buildGltfResources` + `toGltfMaterialOptions`（ADR-0115，多图元拆分、PBR/ORM/法线/sheen、`normalScale`/`occlusionStrength`/`KHR_texture_transform`、GPU 纹理释放）；加载前用程序化树枝兜底；`?procbranch` 强制程序化。
  - 栖枝上叠加程序化苔藓/绒毛：`scene/branch-extras.ts` 从 `perch` 网格裁剪 `x > -3.25` 区域生成共享网格，14 层壳通过 `sway.createBranchFuzzExtension`（`feather-bird.branch-fuzz`，ADR-0112 扩展）在顶点沿法线按层高外推（0.016，握枝处衰减），片元以 UV 细胞哈希生成丝绒/苔藓束 `alpha-to-coverage` 裁切、绿苔/树皮混色与尖端提亮；14 次 draw（裁剪后约 25.6k tris/层），设置项 `Fuzz & moss shells / 绒羽与苔藓茸毛` 可开关。
  - `scene/sway.ts`：树枝悬臂弹簧、花枝/花苞二级滞后、鸟落脚/起跳冲量、指针拨动花枝；彩色模式下通过 `createShaderExtension`（`feather-bird.branch-sway`，ADR-0112）在 GLSL/WGSL 顶点着色器内做真实每顶点二次悬臂弯曲 + 花苞滞后，并同步阴影（`affectsShadow:true`）；鸟作为 rider 用 `phi(x)` 精确匹配；`matrixFor()` 仅保留给线稿叠加层同步。
  - `scene/forest.ts` / `forest-env.ts`：相机居中的 360° 程序化散景背景球（`feather-bird.forest-backdrop` 片元扩展，48 个 `mulberry32(7)` 光斑 + 3D 噪声 + 时间抖动，ADR-0112/0121）与同源预烘焙森林 HDR IBL，关闭重复 sky pass。
  - 补光/轮廓光：`env.directionalLights` 两盏方向光（强度 `0.77` / `2.2`，ADR-0123）替代原来的点光近似。
- **线稿与开场**：
  - `scene/sketch.ts` 用引擎 `topology:'lines'` 线网格（共享顶点/蒙皮缓冲）与 `SceneOverlayRenderPass` 做带深度测试的实时线稿（ADR-0111）；纸面毫米网格在 overlay 后处理中按 5/25/50 CSS-px 程序化生成，WebGL2 与 WebGPU 一致。`?nopost` 回退时走静态纸面纹理全屏 quad。
  - 开场与加载期间调用 `stage.prewarmColorScene()`（`ForwardRenderer.prewarm()`，ADR-0110）后台预热彩色管线（含隐藏动态物），成功后仅需 2 帧 warm-up；线稿保持约 1.6s 后 1.6s smoothstep 实时 Reveal。`?drawing` 启动时在后台预热，按 `W` 可直接切回彩色。
- **音频**：
  - `scene/sound-clips.ts`：确定性 PCM 合成器（森林环境、3 种啾鸣、振翅嗡鸣/惊跳快拍、理羽、理羽细碎、啄击、小虫嗡鸣）。
  - `scene/sound.ts`：接入 `@ure/audio` `AudioSystem`/`WebAudioBackend` 与总线、程序化生成器注册、`speedOfSound = 42`（场景单位≈10cm 以得到自然飞行多普勒）、空间源/一次性播放、后脑遮蔽低通与空气吸收、解说/暂停/可见性联动。
- **`H` 头部剖切**：沿当前 `neck2 → head` 骨骼方向实时更新正反两个世界空间裁剪平面（ADR-0113）；鸟体/皮肤/硬质非头部件材质裁剪保留切面以下，头部件实体提交由 `SubmissionOverrideBuilder` 过滤，6 个部件线网格用 `unlit` 白色材质保留切面以上；关闭 `H` 立即清零裁剪平面。
- **交互与工作台**：
  - 指针近喙鸣叫、近脚跳步、扫花枝拨动、点击投食、追视苍蝇；手持镜头晃动（`wobble` + 随机轻碰）、`B` 1.6s 绕到背面/回到正面、镜头极角/方位角/距离约束、`P` 暂停（时间停止仍可转镜头）、`D` 35s 行为演示脚本。
  - 设置面板（`src/ui/settings.ts`，14 行控件 + 4 动作）：相机（手持晃动、景深、曝光）、画面（色调映射 ACES/Reinhard/None、对比度、饱和度）、鸟（跟随指针、平静·警觉、喉盾闪光、绒羽与苔藓茸毛、树枝弹性）、声音（空间声音开关、主音量、林风环境）、工作台（演示/暂停/线稿/头部线框）；`localStorage` 记忆与恢复默认。
  - `?clean` + 右上角隐藏界面/全屏按钮（`U`）。
- **羽色**：5 套 palette 矩阵写入 `FeatherParams.palette`；`C`/点击循环切换带 0.55s 平滑过渡与喉部轻抖，`?palette=` 立即设置。
- **性能**：开场结束后的完整场景约 **687,972 三角形 / 39 draws**（`branch.glb` + 14 层苔藓壳 + 全部系统，含阴影与后处理；动态生态随活动数变化；`branch.glb` 未完成前约 235,742 tris / 21 draws）；line 模式 HUD 显示 `0 tris / 12 draws`（线图元计入 `FrameRenderStats.lines`，ADR-0116，HUD 未单列）；headless Chrome 1280×800 下 WebGL2 约 40–48 FPS、WebGPU 约 30 FPS（随环境/后端波动），线稿约 60 FPS。

## 验证记录

2026-12-23 验证（分支 `dev/nuc13-engine-fixes`，全部改动未提交）：

- `pnpm exec tsc -b`、`pnpm exec tsc -p tsconfig.tests.json --noEmit`、`pnpm exec tsc -p apps/examples/feather-bird/tsconfig.json --noEmit`、`pnpm exec eslint .`、`pnpm check:arch`（53 条既有文件体积 warning）、`pnpm check:graphics`（58 pass / 1 skip / 0 fail）、`pnpm exec vitest run`（**187 files / 538 tests** 全通过）、`pnpm --filter @ure/example-feather-bird build` 全部通过；相关改动文件 Prettier 检查通过（全仓 `format:check` 仍受历史 CRLF 文件影响）。
- 集成契约 `tests/integration/feather-bird.test.ts`（8 用例）：84 骨 rig、姿态/骨骼、羽毛 `CUSTOM_0..7` 打包、调色板矩阵、hop/flee/调色过渡、forage 叼取与吞咽、理羽颈部包络/喉径约束、空间音频啾鸣/飞走多普勒/理羽/后脑遮蔽。
- 无头 Chrome 双后端回归（无 console error）：实时 Reveal 开场（`intro-webgpu-*` 截图确认线稿→彩色）、`nointro` / `drawing` / resize、投食 watch→strike→hold→eat→swallow、放虫/苍蝇、hop、`F` 飞走返回、`wingBlur` 在 `approach` 阶段双翼可见并实际绘制、`B` 转身、`C` 调色、`H` 真实头部剖切（截图确认头壳线框 + 颈下切面）、设置面板（14 行含声音，恢复默认）、`M` 声音开关、暂停、`D` 演示、致谢弹层打开/链接。
- 移动端无头回归（WebGL2，390×844 / 360×740 / 844×390 横屏 / 768×1024 平板）：无横向页面溢出与控制台错误；顶部品牌/语言切换/设置/全屏不重叠，底部动作条单行横向滚动、设置抽屉与致谢卡片均位于视口内可滚动；桌面 1280×800 与 `?drawing` 纸面模式回归正常。
- 双语回归（WebGL2，1280×800 与 390×844）：`?lang=en` 默认英文、点击 `中文 / EN` 即时切回中文并持久化 `localStorage`；标题、致谢、控制提示、15 个动作标签、声音状态、设置面板 14 项标签/5 个分组/4 个动作/重置、致谢弹层及 `aria-label`/`title` 均只显示当前语言。
- 引擎缺口升级契约测试（ADR-0110..0125 新增，全绿）：`prewarm.contract.test.ts`、`pipeline-prewarm.contract.test.ts`、`render-pass-and-overlay.contract.test.ts`、`overlay-reveal.contract.test.ts`、`shader-extension.contract.test.ts`（core/WebGPU/WebGL2）、`clipping-and-overrides.contract.test.ts`、`clipping-planes.contract.test.ts`、`gltf-resource-builder.test.ts`、`wireframe-and-stats.contract.test.ts`、`frame-capture.contract.test.ts`、`alpha-map.contract.test.ts`、`worker-parser.test.ts`、`advanced-entry.contract.test.ts`、`billboard-dof-and-unlit-ext.contract.test.ts`、`post-grade.contract.test.ts`、`stage1-4.contract.test.ts`、`local-shadows.contract.test.ts`、`voxel-ibl.contract.test.ts` 等。

## 与参考工程仍存在的差异 / 近似

完整清单与升级验收见 [`docs/graphics/feather-bird-port-gaps.md`](../../../docs/graphics/feather-bird-port-gaps.md) §10，概要：

1. **苔藓茸毛（`fuzzShells`）**：已按原版思路迁移为 14 层沿法线外推壳 + 程序化丝绒 `alpha-to-coverage`（`scene/branch-extras.ts` + `sway.createBranchFuzzExtension`，ADR-0112），不再使用 hair cards；共享裁剪 perch 网格并同步枝条弯曲。
2. **wingBlur 透明度**：当前仍将包络与条纹烘进 128×32 RGBA 纹理并整层淡入；未改用 ADR-0118 的 `alphaMap`（绿通道滚动条纹）与 `useVertexAlpha`，`tilt`/每帧扇面抖动也未复刻。
3. **设置面板后处理**：引擎已实现 `AgX` / `Khronos PBR Neutral`、线性白平衡、Lift/Gamma/Gain 与物理薄透镜 DOF（ADR-0122），但设置面板仍为 ACES/Reinhard/None 与 `dofMaxBlur` 映射，尚未暴露这些新参数。
4. **`?nopost` 抓帧回退**：默认路径使用实时 `SceneOverlayRenderPass` Reveal；`?nopost` 无后处理时仍使用 2D `drawImage`/`toDataURL` 快照与预热帧，未改走 ADR-0117 的 `captureFrame()`。
5. **资产解析线程**：`branch.glb` 仍由示例 `branch-glb.ts` 在主线程 `fetch` 后同步 `parseGlb` + 异步 `buildGltfResources`；未接入 ADR-0119 的 `AsyncAssetParser`/`loadGlbAsync`。示例仍直接依赖各渲染包，未迁到 `@ure/graphics/advanced`。
6. **动作菜单 UI**：原版右下角为图标轮盘（长按滑选）；当前为同功能按钮条（投食/放虫/飞走/转身/演示/暂停/声音等）；右上角设置面板与隐藏界面/全屏按钮已对齐。
7. **移动端**：手机陀螺仪 tilt 视差、设置面板弹出时画面抬升 view offset、单指禁旋转未移植；`?clean`、自适应布局和点击调色板已支持。
8. **调试入口**：原版 `?wire`（bird skin wireframe 调试）与 `?bones`（SkeletonHelper）未移植；引擎侧无内置 SkeletonHelper，需借助 `DebugDraw` 自建。
9. **其余未移植引擎邻近项**：通用 `MeshSurfaceSampler`（示例在 `branch-extras.ts` 自写 CDF 采样）、跨后端自动截图 diff 回归（当前依赖无头 Chrome CDP 脚本）仍在缺口清单中。

## 引擎侧支撑（ADR-0107..0125）

- **ADR-0107**：程序化羽毛材质模型 `shadingModel: 'feather'` + 通用自定义顶点流 `CUSTOM_0..7`（双后端）。
- **ADR-0108**：GPU 蒙皮骨骼上限 48 → 128；WebGL2 `std140` `SkinPalette` UBO，WebGPU 统一缓冲调色板。
- **ADR-0109**：`@ure/assets` 支持 glTF `EXT_texture_webp`；示例加载 `branch.glb` 并实现引擎线图元开场线稿与淡入；WebGPU unlit 分支不再误乘 `COLOR_0` 顶点色（与 WebGL2 对齐，`unlit-parity.contract.test.ts`）。（前者已由 ADR-0115 的通用 `buildGltfResources` 接管。）
- **ADR-0110 / 0111**：`ForwardRenderer.prewarm()` / `GraphicsSession.prewarm()` + WebGPU `createRenderPipelineAsync`；公开自定义 `RenderPass` 编排与 `SceneOverlayRenderPass` 双场景实时 Reveal（毫米方格纸、墨水 overlay）。
- **ADR-0112**：`MaterialShaderExtension`（GLSL/WGSL 顶点/片元钩子、32-float `u_ext`、阴影同步、uniform 热更新、预编译缓存）。
- **ADR-0113**：局部世界空间裁剪平面（最多 4 个）与 `SubmissionOverrideBuilder` 提交覆写/过滤。
- **ADR-0114**：`@ure/audio` 空间音频总线、多普勒、空气吸收、背向遮蔽与自定义程序化 PCM 生成器。
- **ADR-0115 / 0119**：通用 glTF → GPU 资源构建器（`buildGltfResources` / `toGltfMaterialOptions` / `@ure/graphics` decoder/loaders）；`AsyncAssetParser` 后台 Worker 解析与 `AssetManager.loadGlbAsync/loadKtx2Async`。
- **ADR-0116 / 0117 / 0118**：`Material.wireframe` / `createWireframeMesh` / `FrameRenderStats.lines`；跨后端 `captureFrame()`；`Material.alphaMap` / `useVertexAlpha`。
- **ADR-0120**：`@ure/graphics` 能力分层与 `@ure/graphics/advanced` 高级子路径。
- **ADR-0121**：billboard 粒子 DOF 散景（CoC 展开/能量衰减）、`depthWrite` / `alphaCutoff` 与 unlit 片元扩展钩子。
- **ADR-0122**：`AgX` / `Khronos PBR Neutral`、线性白平衡、Lift/Gamma/Gain 与物理薄透镜 DOF。
- **ADR-0123**：多方向光（主光 + 最多 3 盏额外方向光）。
- **ADR-0124**：聚光/点光 4×4 图集局部动态阴影（最多 8 瓦片）。
- **ADR-0125**：原生 3D 纹理与体素化 IBL 方向遮蔽（`ibl-probe` 已接入）。
- 引擎/图形库缺口清单：[`docs/graphics/feather-bird-port-gaps.md`](../../../docs/graphics/feather-bird-port-gaps.md)（GAP-R01…GAP-Q02，含证据、当前状态、建议验收与 12-22/12-23 验证记录）。
- 仓库交接/长期记忆：[`docs/graphics/HANDOFF.md`](../../../docs/graphics/HANDOFF.md)（顶部 2026-12-23 增量交接）、[`docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md`](../../../docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)、[`AGENTS.md`](../../../AGENTS.md)。

## 目录

```
apps/examples/feather-bird/
  index.html / src/main.ts        引擎启动、音频模块/解锁、实时 Reveal/回退、快捷键/演示/查询参数、设置、致谢弹层
  src/style.css                   响应式界面、移动端底部单行动作条/抽屉/致谢卡片
  public/branch.glb               参考工程的 Blender 栖枝资产（树皮/苔藓/嫩芽/细毛）
  src/mathx.ts                    @ure/math 适配（旋转/基底/颜色）
  src/i18n.ts                     zh-CN / en 文案、属性本地化与 localStorage 持久化
  src/fonts/                      Sora / JetBrains Mono 字体与许可证（来自 Seven Engine site/fonts）
  src/bird/
    species.ts                    物种参数（原工程 Mountain Gem）
    loft.ts rig.ts util.ts        放样、84 骨骨架、数学
    plumage-builder.ts            羽毛 Builder 与着色/配种采样
    plumage-contour.ts            轮廓羽 + 扇贝喉盾（里程表排布）
    plumage-wing.ts               翼羽、折叠翼条带、尾羽
    plumage-fuzz.ts               3 层绒羽壳与身体底皮
    mesh-pack.ts                  羽毛/着色/蒙皮顶点缓冲打包（ADR-0107 契约）
    parts.ts / parts-geometry.ts  喙、舌、眼、眼睑、瞬膜、腿爪 + 眼睛 glint 扩展
    eye-texture.ts                眼部虹膜 1D 纹理
    wingBlur.ts                   飞行翅膀拖影扇形网格
    pose.ts                       姿态通道 → 骨骼 + FeatherParams 求解
    palettes.ts                   羽色变种矩阵
    types.ts                      Food / PerchFrame / 网格条目契约
    index.ts                      BirdHandle 组装、食物/栖枝/行为层与蒙皮矩阵更新
    motion/                       Mind、Posture、Breath、Gaze、Blink、Ruffle、Tail、Wings、Mouth、Preen、Startle、Forage、Hop、Flee
  src/scene/
    stage.ts                      相机/多方向光/IBL/后处理、SceneOverlay/裁剪/着色器扩展、指针交互、prewarm、branch.glb 切换
    sketch.ts                     引擎线图元线稿（纸面网格 + 深度测试线网格；overlay 与 2D 回退）
    branch.ts                     程序化苔藓树枝/嫩芽（加载前回退）
    branch-glb.ts                 branch.glb 解析（buildGltfResources）、栖枝采样器
    branch-extras.ts              栖枝裁剪网格与 14 层苔藓壳材质（ADR-0112）
    sway.ts                       树枝弹簧、花枝/花苞滞后、顶点着色器扩展与指针拨动
    seeds.ts / insects.ts / ambient.ts / bug.ts  种子、小虫/苍蝇、浮尘/落绒/过境种子
    forest.ts / forest-env.ts     360° 程序化散景背景球（unlit 扩展）与同源 HDR IBL 源
    sound.ts / sound-clips.ts     @ure/audio 空间声景控制器与程序化 PCM 生成器
    fx.ts / static-mesh.ts        简易网格与静态顶点色网格辅助
  src/ui/
    settings.ts                   设置面板（滑杆/开关/下拉/动作/记忆）
```

> `branch.glb` 资产来源：Theo Tillberg `codevember-2026/12`（Feather），随参考工程一并用于本次引擎移植演示。
