# Universal Realtime Engine (URE)

自研通用实时游戏引擎，基于 TypeScript（Strict Mode）与 WebGL2（未来扩展 WebGPU），采用模块化、面向数据、后端无关的分层架构，支持 2D、2.5D 与完整 3D 实时场景。

---

## 文档索引

- **AI 工程协作宪法**：[AGENTS.md](./AGENTS.md)
- **总体技术架构设计**：[URE-TD-001.md](./docs/architecture/URE-TD-001.md)
- **架构决策记录（ADR）**：
  - [ADR 模板](./docs/adr/0000-template.md)
  - [ADR-0001：自研 Math 模块与空间/矩阵约定](./docs/adr/0001-math-conventions.md)
  - [ADR-0002：Monorepo 工程结构与包命名/依赖规范](./docs/adr/0002-monorepo-conventions.md)
  - [ADR-0003：高性能、多尺寸兼容、低耦合可扩展与 AI-Native 架构规范](./docs/adr/0003-ai-native-low-coupling-and-responsive-architecture.md)
  - [ADR-0004：M1 扁平依赖 DAG、渲染后端解耦边界与分阶段策略](./docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)
  - [ADR-0005：自研低耦合物理引擎 `@ure/physics` 架构与可插拔管线契约](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md)
  - [ADR-0006：M2 PBR 材质、点光源、方向光 PCF 阴影与后处理管线架构](./docs/adr/0006-m2-pbr-shadows-and-postprocess-architecture.md)
  - [ADR-0007：自研低耦合骨骼动画系统 `@ure/animation` 与双路蒙皮架构](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md)
  - [ADR-0008：通用分块地形系统 `@ure/terrain` 与程序化大气天空管线架构](./docs/adr/0008-terrain-and-sky-environment-architecture.md)
  - [ADR-0009：低耦合粒子系统 `@ure/particles`、GPU Instancing、Transform Feedback 与 Bloom/FXAA 后处理管线](./docs/adr/0009-particles-instancing-and-advanced-postprocess.md)
  - [ADR-0010：M6 资产管线 (KTX2/glTF 优化)、调试可视化、性能剖析与空间音频架构](./docs/adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)
  - [ADR-0011：M7 WebGPU 后端原型、Worker 后台计算管线与移动端自适应优化架构](./docs/adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)
  - [ADR-0012：轻量稀疏集 ECS `@ure/ecs`、地形高度场碰撞体与碰撞/触发器生命周期事件架构](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)
- **API 文档**：
  - [`@ure/math` API 参考](./docs/api/math.md)
  - [`@ure/core` API 参考](./docs/api/core.md)
  - [M1 渲染与子系统 API 概览](./docs/api/m1-systems.md)
  - [M2 PBR、光照、阴影与后处理 API 参考](./docs/api/m2-materials-lighting.md)
  - [M3 地形系统与大气天空 API 参考](./docs/api/terrain-sky.md)
  - [`@ure/physics` API 参考](./docs/api/physics.md)
  - [`@ure/animation` API 参考](./docs/api/animation.md)
  - [M5 粒子系统、Bloom 与 FXAA API 参考](./docs/api/particles-postprocess.md)
  - [M6 资产管线、调试剖析与空间音频 API 参考](./docs/api/m6-assets-debug-audio.md)
  - [M7 WebGPU 后端原型、Worker 计算池与自适应优化 API 参考](./docs/api/m7-optimization-webgpu-worker.md)
  - [`@ure/ecs` 与 `@ure/physics` 高度场/触发器 API 参考](./docs/api/ecs-heightfield-triggers.md)
- **性能基线**：
  - [M0 性能微基准基线](./docs/performance/m0-baseline.md)
  - [`@ure/physics` 性能微基准基线](./docs/performance/physics-baseline.md)
  - [`@ure/animation` 性能微基准基线](./docs/performance/animation-baseline.md)
  - [`@ure/terrain` 性能微基准基线](./docs/performance/terrain-baseline.md)
  - [`@ure/particles` 性能微基准基线](./docs/performance/particles-baseline.md)
  - [M7 压力测试与移动端优化微基准基线](./docs/performance/m7-stress-baseline.md)
  - [`@ure/ecs` 与 `HeightfieldCollider` 性能微基准基线](./docs/performance/ecs-heightfield-baseline.md)

---

## 核心架构原则

1. **轻量核心与极低耦合**：Engine Core 不依赖 Renderer、Physics、UI 框架或 WebGL2 类型；所有核心系统基于强类型 `ModuleToken<T>` 与契约接口协作，支持独立升级与无痛替换。
2. **严格单向依赖与自动门禁**：`@ure/math` 为零依赖底座，禁止循环依赖、禁止全局可变单例、禁止跨包深路径导入，均由自动化架构检查门禁保障。
3. **高性能与全尺寸设备兼容**：热路径零隐式 GC 分配；内置平台无关的 `ViewportMetrics`（逻辑尺寸、受控 DPR、安全区、横竖屏）与质量/动态分辨率策略。
4. **面向 AI 强代码能力打造**：单文件高内聚、无头确定性可测、黑盒契约测试、微基准基线与一键全量校验 `pnpm verify`。
5. **按里程碑渐进演进**：不提前创建空抽象包；每个里程碑交付真实代码、自动化测试、可运行验证与文档。

---

## 里程碑进度

| 里程碑 | 名称                             | 状态                                     |
| ------ | -------------------------------- | ---------------------------------------- |
| M0     | Architecture Foundation          | 已完成（全门禁通过）                     |
| M1     | Rendering Foundation             | 已完成（全门禁 + 浏览器验收通过）        |
| M2     | Materials & Lighting             | 已完成（全门禁 + 浏览器验收通过）        |
| M3     | Terrain & Environment            | 已完成（全门禁 + 浏览器验收通过）        |
| M4     | Physics & Animation              | 已完成（全门禁 + 浏览器验收通过）        |
| M5     | Particles & Advanced Rendering   | 已完成（全门禁 + 浏览器验收通过）        |
| M6     | Asset Pipeline & Tooling         | 已完成（全门禁 + 浏览器验收通过）        |
| M7     | Optimization & Backend Expansion | 已完成（全门禁 + 压测 + 浏览器验收通过） |

---

## 快速验证命令

```bash
pnpm verify           # 架构门禁 + TypeScript Strict + ESLint + Prettier + 全量测试
pnpm playground       # 启动 WebGL2 响应式浏览器 Playground（Vite）
pnpm playground:build # 生产构建 Playground
pnpm demo:m0          # 运行 M0 无头最小引擎演示
pnpm bench            # 运行 @ure/math 与 @ure/core 热路径微基准
```

---

## 开发与 AI Agent 协作规范

所有开发者及 AI Coding Agent 在开始任何改动前，必须先阅读 [URE-TD-001.md](./docs/architecture/URE-TD-001.md)（特别是第 3 节模块依赖规则与第 25 节 AI Agent 开发规范），并在涉及核心模块职责、公共 API、数据结构或渲染/物理/后端边界变更时新增对应 ADR。
