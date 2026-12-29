# `@ure/renderer-core`

Universal Realtime Engine 后端无关渲染核心（遵守 [URE-TD-001 §9.1, §9.3–§9.4](../../docs/architecture/URE-TD-001.md)、[ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md) 与 [ADR-0142](../../docs/adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md)）。

## 子路径边界（ADR-0142）

| 子路径                            | 职责                                                                                                                             |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
| `@ure/renderer-core/contract`     | GPU 资源句柄、管线状态、抓帧、后端契约、预热计划、压缩纹理、候选选型与 `MockRenderBackend`                                       |
| `@ure/renderer-core/material`     | `Material`、通用实例级扩展槽 `MaterialExtensionToken<T>`、表面 FX、着色器扩展、裁剪平面、水体/地形/草地/丝状毛发/贴花/实例化批次 |
| `@ure/renderer-core/pipeline`     | 灯光、后处理、RenderPass、RenderGraph、队列/LOD/静态合批、预热、拾取、IBL 与 GI                                                  |
| `@ure/renderer-core/session`      | Core / Full 独立图形会话门面（`createCoreGraphicsSession` / `createGraphicsSession`）                                            |
| `@ure/renderer-core/procedural`   | 程序化 PBR 纹理、双阵营地形图集与辅助法线生成器                                                                                  |
| `@ure/renderer-core/experimental` | 受隔离的单示例历史契约（`feather-bird` 羽毛参数、`pelican-ride` 海天/奇点天空），**不**从根入口导出                              |

根入口 `@ure/renderer-core` 仅聚合再导出前五个稳定子路径作为兼容垫片；新代码请优先按职责导入子路径。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core', '@ure/geometry']`
- 严禁引用任何 WebGL2、WebGPU 或 DOM 平台类型，严禁依赖 Scene 或 Physics 具体实现。

## 纸面与水体扩展

启用后处理后可通过 `paperSketch` 混入纸面排线。水材质提供 `horizonFade` 远端渐隐和 `unitsPerMeter` 微波法线距离换算。默认值依次为 0、0、1。见 [ADR-0080](../../docs/adr/0080-paper-pigment-and-coastal-water.md)。
