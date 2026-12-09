# ADR-0004: M1 子系统扁平依赖 DAG、渲染后端解耦边界与分阶段交付策略

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related Docs:** [URE-TD-001 §3, §7, §8, §9, §10, §17, §23](../architecture/URE-TD-001.md), [ADR-0002](./0002-monorepo-conventions.md), [ADR-0003](./0003-ai-native-low-coupling-and-responsive-architecture.md)

## Context

进入 M1（Rendering Foundation）阶段后，引擎将新增 Geometry、Scene Graph、Camera、Input、Renderer Core、WebGL2 Backend、Assets 与 Playground。如果放任同层子系统相互直接依赖（例如 Scene 依赖 Renderer、Camera 依赖 DOM/Input、Assets 依赖 WebGL2），系统耦合度将迅速恶化，导致未来替换 WebGPU 后端、升级物理引擎或由 AI 高速并行重构时牵一发而动全身。

## Decision

### 1. 扁平、同层零互依的 M1 依赖 DAG

所有 Layer 4 同级子系统互不直接依赖，仅向下依赖 `@ure/math`、`@ure/core`（以及纯数据几何包 `@ure/geometry`）：

| Package                        | 允许依赖的内部包                              | 关键边界约束                                                                 |
| ------------------------------ | --------------------------------------------- | ---------------------------------------------------------------------------- |
| `@ure/math`                    | `[]`                                          | 零依赖纯数学底座                                                             |
| `@ure/core`                    | `[]`                                          | 零外部运行时依赖，无 WebGL2/DOM 类型                                         |
| `@ure/geometry`                | `['@ure/math']`                               | 纯 CPU 几何与包围体，不绑定材质或 Shader                                     |
| `@ure/scene`                   | `['@ure/math', '@ure/core']`                  | 空间层级与世界矩阵传播，不依赖 Renderer/Physics                              |
| `@ure/camera`                  | `['@ure/math', '@ure/core']`                  | 投影与射线拾取，消费 `ViewportMetrics`，控制器仅收纯数值快照                 |
| `@ure/input`                   | `['@ure/math', '@ure/core']`                  | 统一输入状态与多指触控手势，DOM 绑定通过结构化接口解耦                       |
| `@ure/renderer-core`（M1.2）   | `['@ure/math', '@ure/core', '@ure/geometry']` | 定义 `IRenderBackend` 与渲染数据包，禁止出现 WebGL2/WebGPU 类型              |
| `@ure/renderer-webgl2`（M1.2） | `['@ure/core', '@ure/renderer-core']`         | 唯一接触 `WebGL2RenderingContext` 的渲染包，通过 `RENDER_BACKEND_TOKEN` 注入 |
| `@ure/assets`（M1.3）          | `['@ure/math', '@ure/core', '@ure/geometry']` | 输出后端无关 CPU 资产数据（纹理像素 / 网格 / glTF 场景结构）                 |

### 2. 跨系统协作统一走契约与轻量 Adapter

- **Camera ↔ Input**：相机控制器仅接收纯结构 `CameraControllerInput`，不依赖 DOM 或 `@ure/input` 具体实现。
- **Scene ↔ Renderer**：Scene 节点仅挂接数据型 `RenderableDescriptor`（引用 ID 与局部包围体），渲染提交由独立适配逻辑桥接，保持双向解耦。
- **Renderer Core ↔ Backend**：通过 `ModuleToken<IRenderBackend>` 反转依赖，确保 M1.2 可在 Node/Vitest 下使用 Mock Backend 无头测试完整渲染调度，并为 M7 WebGPU Backend 铺平无痛替换路径。

### 3. M1 三步稳步交付策略

- **M1.1**：无头空间、几何与输入底座（`@ure/geometry`、`@ure/scene`、`@ure/camera`、`@ure/input`）。
- **M1.2**：后端无关渲染核心（`@ure/renderer-core`）+ WebGL2 后端（`@ure/renderer-webgl2`）。
- **M1.3**：纹理与 glTF 2.0/GLB 加载（`@ure/assets`）+ 响应式浏览器验证场（`apps/playground`）。

## Consequences

### Positive

- 除 `@ure/renderer-webgl2` 外，M1 全部核心包均可在纯 Node/Vitest 下毫秒级无头回归测试。
- 未来 AI 修改或替换任意一个同级模块（Scene、Camera、Input、Physics、Renderer Backend）都不会引发跨包连锁破坏。

### Trade-offs & Risks

- 需要在应用组合层或轻量 Adapter 中显式桥接 `Input -> CameraController` 与 `Scene -> Renderer`。
- **缓解措施**：提供小而清晰的标准桥接辅助函数，并以集成测试与 Playground 验证全链路。
