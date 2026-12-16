# 01 · 调频收音机 & 02 · P2 Graphics Lab

从仓库根目录运行 `pnpm install --frozen-lockfile`、`pnpm typecheck` 和 `pnpm --filter @ure/example-studio-compare dev`。打开 http://127.0.0.1:5186/ 查看收音机对照，打开 http://127.0.0.1:5186/lab.html（或运行 `pnpm demo:lab`）查看 **P2 四路 Graphics Lab**（CPU Float64 参考 / Three.js r180 / Seven WebGL2 / Seven WebGPU + 差异热力图与实时数值表）。测试运行 `pnpm --filter @ure/example-studio-compare test`、`pnpm --filter @ure/example-studio-compare build` 与 `pnpm test:graphics-lab`。

本例只依赖 WebGL2。Three.js r180（MIT）仅在示例中负责建模及 A 侧参考渲染，B 侧通过 Seven 公共 API 上传同一份世界空间顶点、UV 和法线。两个渲染器同页运行，按需重绘，包体积和帧率均不代表单个引擎。

## 对照步骤

1. 重置并选择并排。默认 30° 垂直视场，线性 RGB 颜色、同向主光和半球光。Three 的 HemisphereLight 强度乘 π 以匹配 Seven 漫反射的辐照度约定。关闭色调映射、抗锯齿和环境镜面反射。两边保留原生 BRDF、输出编码和 PCF 实现。Seven 使用 gamma 2.2，Three 使用 sRGB。
2. 选择滑动对比，移动分界线核对把手、刻度及轮廓。关闭投影，两边都应无投影。主光设为 0，检查漫反射暗部。恢复主光并改变角度，观察金属包边和接触阴影。
3. 打开环境对照，改变外壳粗糙度。Three 使用 RoomEnvironment 和 PMREM，并通过 onBeforeCompile 移除额外环境漫反射，保留半球光。Seven 使用解析天空反射。两边的环境并非同一份辐射数据，此项用于比较能力，不能据此判定哪个 BRDF 更准确。
4. 下一轮先用灰阶和纯色样本隔离输出编码，再测试粗糙度阶梯、照明与 PCF。每次只改一项，保持同一窗口尺寸、DPR、机位和输入。不要以单个静物推断性能。

几何回归固定为 69,872 个三角形（含无缝背景）。更新模型时先记录原因，再调整测试基准。
