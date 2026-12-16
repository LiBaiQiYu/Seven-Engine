# `@ure/renderer-webgpu`

Universal Realtime Engine (URE) 的 **WebGPU 图形后端原型**（M7 可行性验证，遵循 [URE-TD-001 §20.1](../../docs/architecture/URE-TD-001.md) 与 [ADR-0011](../../docs/adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)）。

第七世界、Playground 和八个示例均支持显式 WebGPU、启动回退和运行中设备恢复。参见 [ADR-0067](../../docs/adr/0067-webgpu-world-and-app-recovery.md)。使用 `?backend=webgpu&gpuTiming=1` 请求可选的 `timestamp-query`。未开启或不支持时统计返回空值。计时只汇总渲染通道，详见 [ADR-0068](../../docs/adr/0068-webgpu-pass-timing.md)。

## 核心职责

- 实现 `@ure/renderer-core` 的 `IRenderBackend` 契约并通过 `RENDER_BACKEND_TOKEN` 注入，实现与 `@ure/renderer-webgl2` 的**零业务代码改动互换**。
- 原生采用 WebGPU `zero-to-one` 裁剪深度约定（[ADR-0001](../../docs/adr/0001-math-conventions.md)）。
- 内置 WGSL 着色器源码（PBR、Shadow Depth、Debug Lines）与严格最小 WebGPU 接口契约，零第三方运行时依赖。
- 提供浏览器运行时探测 `probeWebGPUSupport()` 与无头确定性契约测试。

## 浏览器验收

运行 `node tools/test-packed-vertices.mjs` 对照整数 UV 的归一化、原始数值与动态更新。非标准布局的转换成本见 [ADR-0085](../../docs/adr/0085-webgpu-packed-vertices.md)。

运行 `node tools/test-mesh-topology.mjs` 验证仅含位置的点、独立线段、折线、16 位及 32 位索引折线与阴影管线。

运行 `node tools/test-lit-basic.mjs` 对照基础光照和阴影。竞技场支持 WebGPU 硬件计时的版本可运行 `node tools/test-black-hole-timing.mjs --soak` 进行十分钟交替负载测试。

在仓库根目录运行 `node tools/test-black-hole.mjs`，对照竞技场黑洞、吸积盘、光子环与无视界旋涡。

运行 `pnpm playground` 打开主场景，添加 `?backend=webgpu` 请求 WebGPU。标题显示实际后端。WebGL2 可手动测试上下文恢复，WebGPU 丢失设备后会尝试申请新设备，失败时提示刷新。运行 `pnpm test:playground` 检查交互、画质、回退和恢复。双后端对照仍使用 `pnpm demo:parity`。详见 [ADR-0066](../../docs/adr/0066-webgpu-playground-and-device-recovery.md)。

运行 `pnpm demo:arena` 打开地形竞技场。默认 WebGL2，添加 `?backend=webgpu` 请求 WebGPU，标题显示实际后端。右键移动，按 E 后左键放置守卫，点击小地图移动镜头。可切换视野迷雾、昼夜、GI、SSR 和 TAA。嵌入模式使用 `?embed=1&backend=webgpu`。运行 `pnpm test:arena` 检查宽窄屏、两种回退和嵌入页。详见 [ADR-0065](../../docs/adr/0065-webgpu-elevation-arena.md)。

运行 `pnpm demo:ibl` 打开解析 IBL 展示台。默认 WebGL2，在地址后加 `?backend=webgpu` 请求 WebGPU。点击能力面板可对比环境高光、组合阴影、单图与级联阴影、SSR 和 TAA。HDR 环境立方体及两种 IBL 阴影仍缺失。运行 `pnpm test:ibl` 检查宽窄屏的画面、提交参数、交互和回退。详见 [ADR-0064](../../docs/adr/0064-webgpu-ibl-probe.md)。

运行 `pnpm demo:atmosphere` 打开大气示例。默认 WebGL2，在地址后加 `?backend=webgpu` 请求 WebGPU。按 C、X、V、B、R 切换级联阴影、接触阴影、体积雾、仅散射视图和 SSR。按 1 至 4 选择画笔并单击地面或台阶。Performance 档关闭后处理，贴花和体积雾等控件随之停用。运行 `pnpm test:atmosphere` 检查交互、画质切换与回退。详见 [ADR-0063](../../docs/adr/0063-webgpu-atmosphere-showcase.md)。

运行 `pnpm demo:nature` 打开自然示例，默认使用 WebGL2。添加 `?backend=webgpu` 请求 WebGPU，标题显示实际后端。按 1 至 4 切换视角，用 WASD 或单击地面操控铜球，按空格释放阵风，按 C 切换云层。运行 `pnpm test:nature` 验证宽屏和窄屏下的双后端及回退。详见 [ADR-0062](../../docs/adr/0062-webgpu-nature-showcase.md)。

运行 `pnpm demo:parity`，打开 `parity.html?scene=grass`。关闭风场后可单独观察踩踏，切换石柱投影、移动云影、光照探针和世界遮罩。开启表面调试可查看草叶法线与粗糙度。详见 [ADR-0061](../../docs/adr/0061-webgpu-interactive-grass.md)。

运行 `pnpm demo:parity`，打开 `parity.html?scene=trees`。推进风动并切换两侧阵风，观察橡树、实例化松树和投影。固定松树后，仅橡树随时间摆动。可切换单图和三级级联阴影。详见 [ADR-0060](../../docs/adr/0060-webgpu-foliage-wind.md)。

运行 `pnpm demo:parity`，打开 `parity.html?scene=cloth`。切换风场和推进风动，检查固定顶边、下摆形变、法线光照及墙面投影。关闭布料投影可单独观察衣料的明暗变化。详见 [ADR-0059](../../docs/adr/0059-webgpu-dynamic-mesh.md)。

运行 `pnpm demo:vfx` 打开特效广场。默认使用 WebGL2，在地址后加 `?backend=webgpu` 请求 WebGPU，标题显示实际后端。按 1、2、3 选择火、冰、雷，点击地面定点施放或按空格在广场中央施放。B 和 P 分别切换电弧束和传送门。运行 `pnpm test:vfx` 检查两种后端、设备申请被拒和 API 缺失时的回退。

打开 `parity.html?scene=particles` 对照火焰、烟雾、火花、冰霜与电弧。切换生命周期、速度拉伸、时间、光照和混合，检查粒子与立柱的软交界。详见 [ADR-0057](../../docs/adr/0057-webgpu-particle-fx.md)。

打开 `parity.html?scene=ribbon` 对照 HDR 条带。切换条带淡出、闪烁、光芯、混合、辉光和正交相机，检查右侧立柱前后的交界与遮挡。详见 [ADR-0056](../../docs/adr/0056-webgpu-ribbons.md)。

打开 `parity.html?scene=portal` 对照传送门。切换推进相位、关闭光环、增强旋涡与半分辨率抓帧，检查背景旋转及边缘渐隐。详见 [ADR-0055](../../docs/adr/0055-webgpu-portal.md)。

打开 `parity.html?scene=hologram` 对照全息扫描、透明遮挡和双面混合。详见 [ADR-0054](../../docs/adr/0054-webgpu-hologram.md)。

运行 `pnpm demo:parity` 打开对照页，或运行 `pnpm test:parity` 自动检查两个后端。默认显示网格与材质场景，取消“三维网格”切换至调试线。默认场景直接输出到画布，详见 [ADR-0029](../../docs/adr/0029-webgpu-parity-lab.md) 与 [ADR-0030](../../docs/adr/0030-webgpu-forward-mesh.md)。

PBR 网格支持最多 32 盏点光源与聚光灯，以及方向光单图、PCF 和级联阴影。启用「追加 30 盏点光」并保留默认点光和聚光即可检查满载场景。详见 [ADR-0031](../../docs/adr/0031-webgpu-lights-and-shadows.md)。

切换「实例换位」和「关节弯曲」检查主画面与投影是否同步。实例批次和四权重蒙皮共用主画面与阴影的顶点变换，详见 [ADR-0032](../../docs/adr/0032-webgpu-instancing-and-skinning.md)。

勾选「地形」或打开 `parity.html?scene=terrain`，可以对比四层高度混合、悬崖三平面投影、细节法线、视差遮蔽和分区着色。多级过滤默认开启，可切换到基础层。详见 [ADR-0033](../../docs/adr/0033-webgpu-terrain.md)。

在网格场景启用「网格法线」，或打开 `parity.html?scene=sky` 观察山脊、程序化太阳和体积云。环境光开关控制已有半球漫反射和解析 IBL。详见 [ADR-0034](../../docs/adr/0034-webgpu-sky-and-textures.md)。

打开 `parity.html?scene=fog` 检查柱脚接触阴影、局部雾和光束。勾选「仅散射」后切换「阴影图」与「级联阴影」观察遮挡。勾选「解析雾」可对比零步高度雾。详见 [ADR-0046](../../docs/adr/0046-webgpu-contact-and-volumetric-fog.md)。

打开 `parity.html?scene=gtao`，切换「仅遮蔽」「大半径」「多次反弹」与「地形表面」，观察山脊凹陷处的明暗与轮廓。运行 `pnpm demo:ssr` 后加 `?backend=webgpu&gtao=1` 检查与反射的组合。详见 [ADR-0045](../../docs/adr/0045-webgpu-gtao.md)。

打开 `parity.html?scene=dissolve` 对照世界空间溶解。切换「加深溶解」「细噪声」「溶解辉光」查看边缘变化，在「完全溶解」后切换「关闭溶解物投影」检查残影。详见 [ADR-0053](../../docs/adr/0053-webgpu-dissolve.md)。

打开 `parity.html?scene=sss` 查看次表面散射。分别开关「背面点光」「背面聚光」，对比玉石和琥珀色的透光、轮廓与阴影。详见 [ADR-0052](../../docs/adr/0052-webgpu-subsurface.md)。

打开 `parity.html?scene=parallax` 对照普通网格视差遮蔽。切换「固定基色 UV」「网格法线」「平铺高度图」「湿润石面」查看组合效果。开启三平面投影时跳过网格视差。详见 [ADR-0051](../../docs/adr/0051-webgpu-mesh-parallax.md)。

打开 `parity.html?scene=stylized` 对比高度渐变、轮廓光、选中高亮、清漆和三平面投影。开启「网格法线」可查看三平面法线，切换「探针 GI」与「重新烘焙」检查遮蔽贴图。详见 [ADR-0050](../../docs/adr/0050-webgpu-stylized-pbr.md)。

打开 `parity.html?scene=gi` 对照光照探针。切换「地形」「切换探针体」「重新烘焙」和「天空遮蔽」查看间接光与镜面反射。运行 `pnpm demo:gi`，在示例地址加 `?backend=webgpu` 打开 WebGPU 画廊。默认及回退使用 WebGL2。运行 `pnpm test:gi` 检查双端与回退。详见 [ADR-0049](../../docs/adr/0049-webgpu-probe-gi.md)。

打开 `parity.html?scene=dof` 对比景深。切换「远焦」观察清晰区域变化，切换「正交景深」检查正交投影，也可同时开启 TAA。详见 [ADR-0048](../../docs/adr/0048-webgpu-dof.md)。

打开 `parity.html?scene=taa` 检查多帧累积与 CAS 锐化。勾选「运动矢量」后切换「平移相机」观察深度重投影。详见 [ADR-0047](../../docs/adr/0047-webgpu-taa.md)。

打开 `parity.html?scene=post` 检查 HDR 合成、Bloom、FXAA、冷暖 LUT 和镜头效果。详见 [ADR-0035](../../docs/adr/0035-webgpu-hdr-postprocess.md)。

打开 `parity.html?scene=optics` 对照透明透镜与标准 Billboard 粒子。左侧检查磨砂、色散和前景遮挡，右侧检查粒子与立柱相交处的深度淡出。关闭深度淡出后可测试半分辨率抓帧。透镜依赖离屏场景，关闭后处理或选用 fallback 时退回透明混合。详见 [ADR-0036](../../docs/adr/0036-webgpu-snapshots-refraction-particles.md)。

打开 `parity.html?scene=effects` 检查平面水面、护盾、热浪和冲击波。切换「推进相位」可比较两组确定性波纹与扫描位置。全分辨率使用真实场景深度，半分辨率折射使用估计厚度并关闭依赖深度的对照开关。热浪与冲击波始终读取主场景深度。详见 [ADR-0037](../../docs/adr/0037-webgpu-optical-effects.md)。

打开 `parity.html?scene=ocean` 检查 Gerstner 海面、柱边涟漪、云层反射与海床焦散。勾选「潜入水下」观察临界角附近的透光范围，再切换「水下合成」比较雾化和光束。详见 [ADR-0038](../../docs/adr/0038-webgpu-ocean.md) 与[迁移清单](../../docs/architecture/webgpu-progress.md)。

打开 `parity.html?scene=ssr` 对照发光立柱的倒影。切换 SSR、独立反射、Hi-Z、半分辨率、粗糙表面和移动相机，检查追踪、双边滤波与历史帧合成。详见 [ADR-0043](../../docs/adr/0043-webgpu-temporal-ssr.md)。

打开 `parity.html?scene=hiz` 查看四级最小深度，切换正交投影和台阶检查前景遮挡。该模式按需构建深度金字塔。详见 [ADR-0042](../../docs/adr/0042-webgpu-hiz.md)。

打开 `parity.html?scene=decals` 对照十种贴花。切换「台阶与立柱」检查投影范围与遮挡，切换「推进相位」「淡出」检查动画和生命周期。打开 `parity.html?scene=surface` 切换水洼湿度与焦痕光滑度，或在海洋场景勾选「表面调试」。左半屏显示世界法线，右半屏的绿色表示光滑度，紫色表示反射权重。参见 [ADR-0041](../../docs/adr/0041-webgpu-surface-mrt.md)。详见 [ADR-0039](../../docs/adr/0039-webgpu-decals.md)。

打开 `parity.html?scene=waterfall`，切换水流速度、泡沫和世界遮罩。勾选「柱边涟漪」后可以用「更新涟漪」检查同一纹理原地更新。地形场景也可单独切换遮罩。

运行 `pnpm demo:ssr`，在示例地址加 `?backend=webgpu` 查看湿石板和动态倒影。按 1 至 4 切换合成、反射、深度和表面视图。`pnpm test:ssr` 验证示例后端选择、回退、动态反射、湿度和视口变化。`parity.html?scene=ssr` 的「湿石板」和「局部积水」可对照均匀湿润与程序化积水。详见 [ADR-0044](../../docs/adr/0044-webgpu-wet-surfaces-and-showcase.md)。

运行 `pnpm demo:fluid` 后在示例地址加 `?backend=webgpu` 试用 WebGPU。默认使用 WebGL2。标题显示实际后端，WebGPU 初始化失败时回退到 WebGL2。运行 `pnpm test:fluid` 检查两种后端和两种回退情形。WebGPU 路径已启用 SSR，非紧凑布局同时开启接触阴影。两端均启用 TAA 与 CAS，GTAO 沿用默认关闭配置。详见 [ADR-0040](../../docs/adr/0040-webgpu-cascade-overlay-and-ocean.md)。
