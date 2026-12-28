# ADR-0109: glTF `EXT_texture_webp` 纹理解析与蜂鸟示例 `branch.glb` / 加载线稿

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联**：[ADR-0103](./0103-gltf-extensions-det-cull-flip-pbr-ext-and-vertex-attribs.md)、[ADR-0106](./0106-graphics-session-contract-hardening.md)、[ADR-0107](./0107-feather-material-and-custom-vertex-streams.md)、[ADR-0108](./0108-gpu-skinning-128-joints.md)

## 背景

参考工程 `codevember-2026/12` 的栖枝资产 `branch.glb` 只提供 `EXT_texture_webp` 纹理（6 张嵌入 WebP，8 个纹理槽；glTF `textures[i]` 没有核心 `source`，只有 `extensions.EXT_texture_webp.source`）。`@ure/assets` 的 `parseGltfImagesAndTextures()` 之前只读取 `textures[i].source`，导致该资产的纹理解析为空，材质退化为纯白未贴图。

同时，参考工程在页面启动时先显示**毫米方格纸 + 墨色线稿（网状结构）**：只画皮肤/喙/眼/脚与栖枝、隐藏全部羽毛和背景，待 `branch.glb` 与着色器就绪后再淡入完整彩色画面。移植示例此前缺少这一开场，并且使用程序化树枝代替了 `branch.glb`。

## 决策

1. **`@ure/assets` 支持 `EXT_texture_webp`**
   - `GltfTextureJson` 增加可选 `extensions.EXT_texture_webp.source`。
   - `parseGltfImagesAndTextures()` 按 `extensions.EXT_texture_webp.source ?? source` 解析纹理图像索引：WebP 源优先，同时保留核心 `source` 作为回退。
   - `GltfAsset.images/textures` 的输出结构与既有 glTF/GLB 路径完全一致；不改变其他属性和材质解析。
2. **示例加载 `branch.glb`**
   - `apps/examples/feather-bird/public/branch.glb` 携带参考工程（Thunder/Blender 制作，Theo Tillberg `codevember-2026`）的栖枝、芽、嫩枝、细毛、茎秆 5 个网格。
   - 新增 `scene/branch-glb.ts`：`fetch` → `parseGlb` → 用 `createImageBitmap` + 2D canvas 解码嵌入 WebP → `renderer.uploadTexture`（保留采样器过滤/包裹与 mipmap 生成）→ 逐材质构造引擎 PBR `Material`（baseColor/ORM/occlusion/normal 贴图及 `KHR_materials_sheen`）→ `renderer.uploadMesh`。
   - 加载完成前保留程序化树枝作为回退；成功后原子替换渲染提交列表；`?backend=webgl2|webgpu` 双后端走同一提交路径。
   - 阴影策略与参考工程一致：`perch` / `hairs` 不投影，`buds` / `shoot` / `twiglets` 投射并接收阴影。
3. **加载线稿与淡入开场（移植版）**
   - 新增 `scene/sketch.ts`：
     - `buildLineMesh()` 把任意三角形网格转换为 `topology: 'lines'` 网格（每个三角形 3 条边、6 个索引），复用原顶点缓冲与 `JOINTS_0/WEIGHTS_0` 蒙皮数据；线稿只提交非羽毛部件与栖枝线网格，不提交羽毛、森林与天空。
     - 纸面背景为全屏 `unlit` 四边形 + 动态生成的毫米网格 RGBA 纹理（5/25/50 CSS px、1 CSS px 宽，与参考工程 post 着色器的显示空间混色公式一致）；墨线材质为 `unlit` 深墨绿（等价于参考工程 `wireRT` 以 0.85 混合到纸面的颜色）。
     - 线稿模式保持 4× MSAA 后处理目标与 `gamma=2.2` 输出编码，但临时关闭 ACES/DOF/FXAA/暗角/颗粒/天空/阴影并改用纸色清屏；线条启用 `depthTest + depthWrite`，由硬件深度缓冲产生前后遮挡（WebGL2 `gl.LINES` / WebGPU `line-list`），相机矩阵由常规像素管线直接驱动，拖拽/缩放/双击复位时栖枝与鸟天然同步。
     - 修复着色器双后端差异：WebGPU unlit 之前经 `surface()` 路径误乘 `COLOR_0` 顶点色（带顶点色的喙/眼睑/脚爪/瞬膜会变黑），现与 WebGL2 一致只计算 `baseColor × baseColorMap + emissive`，并新增 `unlit-parity.contract.test.ts` 契约断言。
   - 开场流程：`engine` 初始化时进入线稿模式（`intro` 遮罩），等待 `stage.branchReady` 且线稿至少展示约 1.6 s；随后通过 2D 画布捕获当前线稿快照作为不透明遮罩（WebGL2 同步 `drawImage`，WebGPU `toDataURL` 解码），切到彩色渲染并先在遮罩下预热 8 帧（避免 WebGPU 首次 PBR/阴影管线编译卡顿吞掉淡入），再用 1.6s smoothstep 将遮罩透明度降到 0。`?nointro` 跳过，`?drawing` 直接保持线稿模式。
   - 运行中可按 `W` 或点击右下角「线稿」按钮切换实时线稿/彩色画面（`stage.setSketchMode()` 切换提交列表与环境参数）；`?drawing` 与 `?nointro` 作为调试/截图入口。
   - 线稿模式不再使用 2D Canvas 投影缓存：拖拽时树枝与鸟由同一引擎相机矩阵实时重绘，线稿约 60 FPS（headless 1000×1000）。

## 影响与验证

- 新增 `packages/assets/tests/ext-texture-webp.test.ts`（WebP-only 与核心 source 回退两条断言）。
- 新增 `packages/renderer-webgpu/tests/unlit-parity.contract.test.ts`（WebGPU unlit 不受 `COLOR_0` 顶点色影响，与 WebGL2 对齐）。
- `@ure/example-feather-bird` 新增 `@ure/assets` 工作区依赖（同步 `pnpm-lock.yaml` importer），Vite alias 增加 `assets`。
- 真实浏览器验证：WebGL2 与 WebGPU 均加载 `branch.glb` 贴图（棕色树皮/苔藓/嫩芽）且无控制台错误；`?drawing` 双后端均渲染带深度遮挡的实时线稿，拖拽镜头后树枝与鸟保持贴合（WebGL2/WebGPU 约 60 FPS，2 tris + 13 draws，纸面 1 张纹理 + 线网格）；默认开场在双后端均观察到约 1.6s 线稿保持 + smoothstep 淡入且无卡顿跳变。
- 场景统计：初版加载 `branch.glb` 后为 320,952 tris / 25 draws；2026-12-23 全场景收口（`buildGltfResources` + 实时 Reveal + 着色器扩展 + 音频）开场实测约 `329,190 tris / 26 draws`（含苔藓 hair cards、种子/虫/落绒/浮尘与阴影）；线稿模式 HUD `0 tris / 12 draws`（线图元计入 `FrameRenderStats.lines`，ADR-0116）；headless 约 30–60 FPS（1000×1000，随环境波动）。
- 受当时引擎材质模型限制，原版针对 GLB 栖枝额外叠加的程序化苔藓绒毛壳（`fuzzShells`）与自制绒毛着色器未逐像素复刻；GLB 自带树皮/苔藓贴图与 `hairs` 细毛网格已正常渲染；现以 `scene/branch-extras.ts` hair cards 近似（ADR-0112 已提供 `MaterialShaderExtension`，后续可切 14 层壳，见 gaps GAP-M01）。
- 后续全场景移植与引擎升级：行为层 `Forage/Hop/Flee`、`seeds/insects/ambient`、设置面板、`sway` 顶点着色器弯曲、`wingBlur`、空间音频（ADR-0114）、`scene/branch-glb.ts` 迁至通用 `buildGltfResources`（ADR-0115，取代本 ADR 的手写加载器）、WebGPU unlit `COLOR_0` 对齐修复，以及全部缺口/验证记录见 [`docs/graphics/feather-bird-port-gaps.md`](../graphics/feather-bird-port-gaps.md) 与[示例 README](../../apps/examples/feather-bird/README.md)。
