# Universal Realtime Engine

## 通用实时游戏引擎 — 技术架构设计文档

**Document ID:** URE-TD-001  
**Version:** 1.0  
**Status:** Architecture Proposal  
**Primary Language:** TypeScript  
**Initial Graphics Backend:** WebGL2  
**Target Platform:** Browser / Mobile Browser / Desktop Browser  
**Architecture:** Modular, Data-Oriented, Backend-Agnostic  
**Rendering Pipeline:** Forward Rendering  
**Physics:** Built-in Physics Engine  
**Editor:** Deferred  
**Future Graphics Backend:** WebGPU

---

# 1. 项目概述

## 1.1 项目定位

Universal Realtime Engine（以下简称 URE）是一个自研的通用实时游戏引擎。

项目目标是构建一套具有高性能、高可维护性、高扩展性的基础游戏引擎，支持 2D、2.5D 和完整 3D 场景。

引擎不绑定特定游戏类型，不将任何具体游戏的业务规则写入核心系统。

引擎提供通用的实时图形渲染、场景管理、资源管理、动画、物理模拟、音频和调试能力。

未来可以基于该引擎构建：

- MOBA 游戏。
- ARPG 游戏。
- RTS 和策略游戏。
- 3D 动作游戏。
- 2D 和 2.5D 游戏。
- 交互式 3D 可视化应用。
- 其他实时三维交互项目。

## 1.2 核心设计目标

| 目标     | 说明                                                     |
| -------- | -------------------------------------------------------- |
| 高画质   | 支持现代实时 3D 渲染技术、PBR、动态阴影和后处理          |
| 高性能   | 面向移动设备优化，充分利用 GPU 和现代浏览器能力          |
| 可扩展   | 模块化设计，允许增加新的系统、渲染技术和后端             |
| 可维护   | 明确模块职责、依赖方向、公共 API 和生命周期              |
| 可复用   | 不绑定特定游戏类型和业务规则                             |
| 跨平台   | 当前支持 WebGL2，未来支持 WebGPU 和其他运行环境          |
| 可测试   | 核心系统可独立测试，关键行为可重复验证                   |
| 联机准备 | 为未来多人游戏保留固定时间步长、状态序列化和模拟分离能力 |

## 1.3 核心设计原则

1. Engine Core 保持轻量，不允许业务系统侵入核心。
2. Rendering、Physics、Animation、Assets 等系统独立设计。
3. 游戏逻辑与图形表现严格分离。
4. 采用组合优先的设计方式，避免过度继承。
5. 优先解决真实需求，不进行无目的的过度抽象。
6. 性能设计贯穿整个开发周期，而非最后阶段补救。
7. 所有重要模块必须有清晰的接口、生命周期和测试。
8. 为未来扩展预留接口，但不提前实现完整的未来系统。

---

# 2. 技术栈与工程规范

## 2.1 技术选型

| 领域       | 技术                          |
| ---------- | ----------------------------- |
| 开发语言   | TypeScript                    |
| 类型系统   | TypeScript Strict             |
| 图形 API   | WebGL2                        |
| Shader     | GLSL ES 3.00                  |
| 数学       | 自研 Math Module 或 gl-matrix |
| 模型格式   | glTF 2.0 / GLB                |
| 纹理压缩   | KTX2 / Basis Universal        |
| 构建工具   | Vite                          |
| 包管理     | pnpm                          |
| Monorepo   | pnpm Workspaces               |
| 单元测试   | Vitest                        |
| 浏览器测试 | Playwright                    |
| 图形调试   | Spector.js                    |
| 代码规范   | ESLint + Prettier             |

## 2.2 技术原则

- 不使用 Three.js、Babylon.js 作为核心渲染实现。
- 可以研究成熟引擎的设计和实现，但必须掌握自己的核心系统。
- WebGL2 类型不得泄漏到 Engine Core 和业务无关模块。
- React 不得成为引擎运行时依赖。
- 所有核心模块必须能够在没有 UI 框架的情况下运行。
- 优先采用原生浏览器能力，避免引入不必要的运行时依赖。
- 第三方依赖必须经过必要性、体积、维护状态和许可证评估。

---

# 3. 总体架构

## 3.1 分层架构

引擎采用分层和模块化架构。

### Layer 1：Platform Layer

负责与具体运行环境交互。

包含：

- Browser Platform
- Mobile Browser Adaptation
- WebGL2 Context
- Input Device
- File Loading
- Timing
- Worker Support
- Audio Context

Platform Layer 封装平台差异，不允许底层平台 API 无限制地向上泄漏。

### Layer 2：Backend Layer

负责具体底层技术实现。

初始包含：

- WebGL2 Backend

未来预留：

- WebGPU Backend
- Alternative Runtime Backend

Renderer Core 不应直接依赖 WebGL2 的具体实现。

### Layer 3：Engine Core

引擎核心基础设施。

包含：

- Engine Lifecycle
- Module Manager
- Event System
- Time System
- Configuration
- Logging
- Error Handling
- Resource Lifecycle
- Capability Detection

该层不依赖具体游戏逻辑。

### Layer 4：Engine Systems

通用引擎系统。

包含：

- Math
- ECS
- Scene
- Camera
- Renderer
- Geometry
- Material
- Lighting
- Terrain
- Physics
- Animation
- Particles
- Assets
- Audio
- Debug

各系统通过明确接口和依赖注入协作。

### Layer 5：Application Layer

引擎使用者构建的应用。

例如：

- Playground
- Sample Applications
- Future Game Framework
- Game Applications
- Visualization Applications

具体游戏的英雄、技能、装备、地图规则等不属于引擎核心。

## 3.2 模块依赖规则

依赖方向应保持单向。

- Engine Core 不依赖 Renderer。
- Math 不依赖任何上层模块。
- Scene 不依赖具体游戏业务。
- Renderer 不依赖 Physics 的具体实现。
- Physics 不依赖 Renderer。
- Animation 不依赖具体游戏类型。
- Assets 不依赖 UI。
- Debug 可以读取各系统提供的统计信息，但不能成为系统运行的前置依赖。
- Application 可以组合引擎模块，但不能反向污染核心模块。

禁止循环依赖。

禁止通过全局单例访问任意模块内部状态。

---

# 4. Monorepo 工程结构

建议采用 pnpm Monorepo。

```text
universal-realtime-engine/
│
├── apps/
│   ├── playground/
│   │   ├── src/
│   │   └── index.html
│   │
│   └── examples/
│       ├── basic-scene/
│       ├── lighting/
│       ├── terrain/
│       ├── animation/
│       ├── physics/
│       └── particles/
│
├── packages/
│   ├── core/
│   ├── math/
│   ├── ecs/
│   ├── scene/
│   ├── camera/
│   │
│   ├── renderer/
│   │   ├── core/
│   │   ├── webgl2/
│   │   ├── materials/
│   │   ├── lighting/
│   │   ├── shadows/
│   │   └── postprocess/
│   │
│   ├── geometry/
│   ├── terrain/
│   ├── physics/
│   ├── animation/
│   ├── particles/
│   ├── assets/
│   ├── audio/
│   ├── input/
│   └── debug/
│
├── shaders/
│   ├── common/
│   ├── materials/
│   ├── lighting/
│   ├── shadows/
│   ├── terrain/
│   └── postprocess/
│
├── assets/
│   ├── models/
│   ├── textures/
│   ├── environments/
│   └── test-scenes/
│
├── docs/
│   ├── architecture/
│   ├── api/
│   ├── adr/
│   ├── development/
│   └── performance/
│
├── tools/
│   ├── asset-pipeline/
│   └── shader-tools/
│
├── tests/
│   ├── integration/
│   └── performance/
│
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.json
├── eslint.config.js
└── README.md
```

目录可以随着实际实现逐步建立，不要求第一天就创建所有空包。

每个 package 应拥有自己的：

- package.json
- tsconfig.json（必要时）
- src/
- tests/
- README.md
- 明确的 public exports

不要为了目录完整而提前创建没有实际内容的抽象模块。

---

# 5. Engine Core

Engine Core 是所有系统的基础。

## 5.1 Engine Lifecycle

提供统一引擎生命周期：

- initialize()
- start()
- pause()
- resume()
- update()
- render()
- dispose()

生命周期应支持模块依赖顺序、初始化失败处理和资源清理。

## 5.2 Module Manager

模块通过统一接口注册和管理。

建议接口：

```ts
interface EngineModule {
  readonly name: string;

  initialize(context: EngineContext): Promise<void>;

  update?(deltaTime: number): void;

  dispose(): void;
}
```

要求：

- 模块显式声明依赖。
- 初始化顺序遵循依赖关系。
- 释放顺序与依赖关系相反。
- 模块可以独立启用或关闭。
- 初始化失败时能够明确报告失败模块。
- 不允许模块随意修改其他模块内部状态。

## 5.3 Event System

提供类型安全的事件机制。

支持：

- 事件注册。
- 事件取消订阅。
- 一次性监听。
- 事件类型约束。
- 模块间解耦通信。

事件系统不能成为高频数据传输的默认方式。

例如，每帧大量实体的位置变化不应通过 Event Bus 传递，而应使用连续数据结构或直接系统访问。

## 5.4 Time System

提供统一时间系统：

- Delta Time
- Fixed Delta Time
- Simulation Time
- Frame Time
- Time Scale
- Pause / Resume

模拟与渲染使用独立更新节奏。

推荐固定模拟步长 1/60 秒作为初始默认值，具体频率允许配置。

使用 accumulator 模式处理固定时间步长。

必须处理：

- 页面失去焦点。
- 浏览器标签页切换。
- 长时间暂停。
- 单帧耗时异常。
- 页面恢复时的时间突变。

限制单帧最多执行的 Fixed Update 次数，避免出现 Spiral of Death。

---

# 6. Math System

Math 是整个引擎最底层的基础设施。

提供：

- Vector2
- Vector3
- Vector4
- Matrix3
- Matrix4
- Quaternion
- Plane
- Ray
- AABB
- OBB
- Sphere
- Frustum
- Bounding Volume
- Color
- Transform

设计要求：

1. 统一坐标系和矩阵约定。
2. 明确矩阵采用列主序还是行主序。
3. 明确左右手坐标系。
4. 统一角度单位。
5. 避免高频运算产生大量临时对象。
6. 提供必要的 in-place 运算接口。
7. 核心数学模块必须具备充分的单元测试。

建议采用右手坐标系，Y 轴向上，X/Z 作为水平平面。

世界坐标定义：

- X：水平横向。
- Y：高度。
- Z：水平纵向。

矩阵、法线、切线空间和 Shader 约定必须保持一致。

---

# 7. ECS 与 Scene System

ECS 和 Scene Graph 负责不同问题，不应混为一体。

## 7.1 ECS

ECS 负责高频运行时数据和系统更新。

主要组成：

- Entity
- Component
- System
- World
- Query
- Archetype 或其他高效存储结构

初期不必立即实现复杂的 Archetype ECS。

可以先采用易于验证的轻量 ECS，并在性能数据表明确有收益时演进存储结构。

## 7.2 Scene Graph

Scene Graph 负责空间层级和变换关系。

包含：

- Scene
- SceneNode
- Transform
- Parent / Child
- Local Transform
- World Transform
- Visibility
- Renderable

Scene Graph 应支持：

- 层级变换。
- 世界矩阵更新。
- 节点启用与禁用。
- 节点可见性继承。
- 局部包围体。
- 场景序列化基础能力。

## 7.3 两者的关系

ECS 负责实体运行状态。

Scene Graph 负责空间组织。

两者通过明确的适配关系连接。

不要要求所有 SceneNode 都必须是 ECS Entity，也不要要求所有 Entity 都必须具有 SceneNode。

---

# 8. Camera System

提供统一相机系统。

## 8.1 相机类型

- Perspective Camera
- Orthographic Camera

## 8.2 核心能力

- View Matrix
- Projection Matrix
- Viewport
- Frustum
- Near / Far Plane
- Screen To World
- World To Screen
- Ray Casting
- Camera Controller

## 8.3 相机控制

相机控制器与 Camera 本身分离。

提供：

- Fly Controller
- Orbit Controller
- Follow Controller
- Orthographic Controller

控制器负责交互和运动策略，相机负责投影和空间表达。

---

# 9. Rendering System

这是引擎的核心系统之一。

采用 Renderer Core + Backend 的架构。

## 9.1 Renderer Core

负责：

- Render Object Collection
- Visibility Culling
- Render Queue
- Material Binding
- Render Pass Scheduling
- Render State Management
- Draw Submission
- Frame Statistics

不直接依赖 WebGL2 的具体类型。

## 9.2 WebGL2 Backend

负责：

- WebGL2 Context。
- Buffer Management。
- Vertex Array Object。
- Shader Compilation。
- Program Linking。
- Texture Upload。
- Framebuffer。
- Renderbuffer。
- Draw Calls。
- GPU Resource Lifecycle。

所有 WebGL2 资源必须有明确的创建、使用和释放流程。

## 9.3 第一代渲染管线：Forward Rendering

初始版本采用 Forward Rendering。

原因：

- 架构简单。
- 适合逐步建立完整渲染能力。
- 透明物体处理相对直接。
- 移动设备兼容性较好。
- 有利于控制第一阶段的实现复杂度。

未来可以在 Forward 架构上增加 Forward+，但不要求第一版实现。

## 9.4 Render Pass

第一代建议包含：

1. Shadow Pass
2. Opaque Pass
3. Transparent Pass
4. Sky / Environment Pass
5. Post Process Pass
6. UI Pass

具体顺序和深度状态需要根据实际渲染依赖确定。

Render Pass 应有明确的输入、输出、资源依赖和状态要求。

不要在第一版就实现复杂的自动 Render Graph 编译器。

但 Render Pass 的接口需要支持未来的依赖声明和资源管理。

## 9.5 材质系统

采用基于物理的材质模型。

首期支持：

- Base Color
- Metallic
- Roughness
- Normal Map
- Occlusion
- Emissive
- Alpha Mode

支持：

- Opaque
- Mask
- Blend

Shader 采用模块化组织方式，避免所有材质共用一个巨大 Shader。

## 9.6 光照系统

首期支持：

- Directional Light
- Point Light
- Ambient Lighting
- Emissive Material
- 基础 IBL 环境光照能力

采用简化 Metallic-Roughness PBR 模型。

光照计算和材质参数定义需要统一。

## 9.7 阴影系统

首期：

- Directional Shadow Map
- Shadow Bias
- PCF 基础软阴影

后续：

- Cascaded Shadow Maps
- Point Light Shadows
- Contact Shadows
- 更高质量的阴影过滤

移动设备必须能够独立调整阴影分辨率、更新频率和采样质量。

## 9.8 后处理

首期保留 Post Process Pass 接口。

逐步增加：

- Tone Mapping
- Gamma Correction
- FXAA
- Bloom
- Color Grading

后处理效果必须可独立启用和关闭，并支持质量等级控制。

---

# 10. Geometry System

Geometry 负责几何数据的生成和管理。

支持：

- Vertex Buffer
- Index Buffer
- Vertex Attribute
- Mesh
- Primitive
- Bounding Volume
- Procedural Geometry

基础几何体：

- Plane
- Box
- Sphere
- Cylinder
- Cone
- Capsule

支持 glTF Mesh 导入。

几何数据与材质分离，避免 Mesh 内部绑定某个特定 Shader。

未来可以扩展：

- GPU Instancing
- Mesh LOD
- Procedural Mesh
- Mesh Optimization

---

# 11. Terrain System

Terrain 是一个独立的通用场景系统。

## 11.1 核心能力

- Heightmap
- Terrain Mesh
- Terrain Chunk
- LOD
- Normal Map
- Splat Map
- Terrain Material
- Terrain Raycast

## 11.2 高度查询

提供统一接口：

```ts
interface Terrain {
  getHeightAt(x: number, z: number): number;

  getNormalAt(x: number, z: number): Vector3;

  raycast(ray: Ray): TerrainHit | null;
}
```

高度查询必须与实际地形几何定义保持一致。

视差映射和 Parallax Occlusion Mapping 只能用于材质细节，不能代替真实地形高度。

## 11.3 Chunk 与 LOD

地形采用分块组织。

支持：

- Chunk Loading
- Chunk Unloading
- LOD Selection
- Frustum Culling
- Boundary Stitching
- Streaming Interface

初期不要求实现复杂的无限地形系统。

---

# 12. Built-in Physics System

本项目决定采用自研内置物理系统，不依赖第三方物理引擎作为核心实现。

物理系统必须独立于 Renderer。

## 12.1 设计目标

- 统一的物理世界。
- 固定时间步长模拟。
- 基础刚体。
- 碰撞检测。
- 碰撞响应。
- 射线检测。
- 力与力矩。
- 约束系统扩展接口。
- 通用力场。

优先实现稳定、可测试的基础物理能力，而不是一开始追求完整的商业物理引擎功能。

## 12.2 物理模块

建议划分为：

- PhysicsWorld
- RigidBody
- Collider
- BroadPhase
- NarrowPhase
- CollisionSolver
- Raycast
- Constraint
- ForceField

## 12.3 Collider

第一阶段支持：

- Sphere
- Box
- Capsule
- Plane

后续支持：

- Convex Hull
- Triangle Mesh
- Compound Collider

需要区分静态、动态和运动学物体。

## 12.4 碰撞检测

采用两阶段检测。

Broad Phase：

- AABB。
- Spatial Hash。
- Sweep and Prune。

初期可以选择 Spatial Hash 或 Sweep and Prune 中更适合实际工作负载的一种。

Narrow Phase：

- Sphere-Sphere。
- Sphere-Box。
- Box-Box。
- Capsule-Primitive。
- Plane-Primitive。

碰撞响应采用模块化求解器。

## 12.5 力学系统

支持：

- Force
- Impulse
- Torque
- Gravity
- Linear Damping
- Angular Damping

提供通用 ForceField 接口：

```ts
interface ForceField {
  apply(body: RigidBody, deltaTime: number): void;
}
```

未来可以实现：

- Gravity Field
- Repulsion Field
- Vortex Field
- Wind Field
- Attraction Field

## 12.6 物理与视觉分离

Physics World 负责真实模拟结果。

Renderer 负责展示。

Physics 不得直接修改 Mesh、Material 或 Shader。

需要提供从 Physics Transform 到 Scene Transform 的明确同步机制。

## 12.7 物理性能

- 固定时间步长。
- Broad Phase 空间加速。
- 减少临时对象分配。
- 物理对象池。
- 可配置的求解迭代次数。
- 独立物理 Profiling。
- 碰撞调试可视化。

物理系统应先以 CPU 实现为主，只有在实际性能数据证明必要时才引入 Worker 或 GPU 辅助计算。

---

# 13. Animation System

动画系统与具体游戏逻辑分离。

## 13.1 首期能力

- Skeleton
- Bone
- Skinning
- Keyframe Animation
- Animation Clip
- Animation Player
- Animation Blending

## 13.2 模型格式

采用 glTF 2.0 标准。

支持：

- 骨骼数据。
- 蒙皮权重。
- 动画关键帧。
- 动画插值。

## 13.3 未来扩展

- Animation State Machine
- Blend Tree
- IK
- Root Motion
- GPU Skinning

不在第一阶段实现完整的高级动画编辑工具。

---

# 14. Particle System

粒子系统独立于 Animation 和 Physics。

首期支持：

- Particle Emitter
- Particle Lifetime
- Velocity
- Acceleration
- Color Over Lifetime
- Size Over Lifetime
- Texture Animation
- Billboard
- Basic Collision

实现策略：

- CPU Particle System
- GPU Instanced Rendering

未来可增加：

- Transform Feedback
- GPU Particle Simulation
- 更多复杂粒子效果

考虑 WebGL2 没有通用 Compute Shader，GPU 粒子实现必须遵守实际 API 能力。

---

# 15. Asset System

资源系统负责所有外部资源的加载、缓存和生命周期管理。

## 15.1 支持资源

- GLTF / GLB
- Texture
- KTX2
- Shader
- Material
- Audio
- Environment Map
- Font

## 15.2 核心能力

- Async Loading
- Resource Cache
- Reference Counting
- Resource Preloading
- Resource Unloading
- Dependency Tracking
- Loading Progress
- Error Recovery

## 15.3 生命周期

每个资源必须具有明确的所有权和释放规则。

禁止无管理地创建 GPU 资源。

禁止资源被使用时提前释放。

对于 WebGL Context Lost，需要支持 GPU 资源重建。

## 15.4 资产管线

未来提供独立 Asset Pipeline：

- 模型检查。
- 纹理压缩。
- Mesh 优化。
- Mipmap 生成。
- 资源元数据。
- 资源依赖分析。

第一阶段优先完成运行时加载和资源管理。

---

# 16. Audio System

提供通用音频能力。

首期支持：

- Audio Source
- Audio Listener
- Play / Pause / Stop
- Volume
- Loop
- Basic Spatial Audio

基于浏览器音频能力实现，并通过平台接口隔离浏览器差异。

音频模块不依赖 Renderer。

---

# 17. Input System

输入系统统一处理不同设备的交互。

支持：

- Keyboard
- Mouse
- Touch
- Pointer
- Gamepad（后续）

设计要求：

- 输入事件统一化。
- 输入状态可查询。
- 输入映射可配置。
- 物理模拟可以读取输入快照。
- 不允许具体游戏业务直接依赖 DOM 事件。

未来可以支持 Action Mapping 和 Input Context，但不提前构建复杂的游戏输入框架。

---

# 18. Debug & Profiling System

调试系统是引擎开发的基础能力。

## 18.1 渲染调试

- Wireframe
- Normal Visualization
- Bounding Box
- Frustum Visualization
- Shadow Map Visualization
- Depth Visualization
- Overdraw Visualization（能力允许时）

## 18.2 物理调试

- Collider Visualization
- AABB
- Contact Point
- Contact Normal
- Raycast Visualization
- RigidBody State

## 18.3 性能监控

必须采集：

- FPS
- Frame Time
- CPU Update Time
- Physics Time
- Render Submission Time
- Draw Calls
- Triangle Count
- Texture Memory Estimate
- Geometry Memory Estimate
- GPU Timing（设备和扩展支持时）

Profiling 本身必须尽量减少对正常运行的性能影响。

---

# 19. 移动端性能策略

Mobile First 是项目的基础设计要求。

## 19.1 质量等级

至少提供三档：

### Performance

- 降低渲染分辨率。
- 降低阴影质量。
- 降低后处理成本。
- 降低粒子数量。
- 减少纹理内存占用。

### Balanced

- 平衡画质和性能。
- 默认质量配置。

### Quality

- 提高阴影分辨率。
- 增加后处理效果。
- 提高材质质量。
- 提高地形和模型细节。

## 19.2 动态分辨率

支持根据帧时间动态调整内部渲染分辨率。

动态分辨率必须具有：

- 最低分辨率限制。
- 最高分辨率限制。
- 平滑调整机制。
- 可配置目标帧时间。
- 用户手动覆盖能力。

## 19.3 资源管理

重点控制：

- GPU 显存估算。
- 纹理分辨率。
- 纹理压缩。
- Mesh 数据量。
- Buffer 数量。
- Draw Calls。
- Shader 数量。

## 19.4 目标性能

初期性能目标作为验证基准，而不是未经实测的保证。

- 高端移动设备：目标 60 FPS。
- 中端移动设备：目标 30–60 FPS。
- 桌面设备：根据场景复杂度和设备能力提供更高帧率。

必须通过真实设备测试调整性能目标。

不能只通过桌面浏览器模拟移动设备性能。

---

# 20. 跨平台与未来扩展

## 20.1 WebGL2 与 WebGPU

初始实现：

- Renderer Core
- WebGL2 Backend

未来：

- WebGPU Backend

Renderer Core 不允许直接暴露 WebGL2 API。

后端必须通过统一接口提供资源和绘制能力。

同时必须承认不同后端的能力差异。

通过 Capability System 声明：

- Feature Availability
- Texture Limits
- Buffer Limits
- Shader Capabilities
- Instancing
- Render Target Support

不能假设所有图形后端拥有完全相同的功能。

## 20.2 Worker 支持

预留 Worker 执行能力。

未来可用于：

- 资源处理。
- 地形生成。
- 物理模拟。
- 数据预处理。
- 其他后台计算。

不要为了使用 Worker 而过度拆分所有系统。

优先通过清晰的数据输入输出接口建立边界。

## 20.3 联机准备

当前不开发 Networking 模块，也不实现多人游戏系统。

但是以下能力应当成为基础架构的一部分：

- Fixed Timestep。
- Simulation 与 Presentation 分离。
- 可复现随机数。
- 输入数据与模拟状态分离。
- 状态序列化接口。
- 明确的 Simulation Tick。
- 不依赖浏览器时钟的核心模拟逻辑。

需要注意：浮点物理计算不天然保证跨平台位级确定性。

现阶段不承诺完整的跨平台确定性模拟，也不提前实现 Rollback。

---

# 21. 测试体系

## 21.1 Unit Tests

重点测试：

- Math
- Transform
- Scene
- Camera
- Geometry
- Collision
- Physics
- Asset Lifecycle
- Time System

## 21.2 Integration Tests

验证：

- Engine Lifecycle。
- Scene 与 Renderer。
- Physics 与 Transform。
- Animation 与 Skeleton。
- Assets 与 Renderer。
- Context Lost Recovery。

## 21.3 Browser Tests

通过 Playwright 验证：

- WebGL2 初始化。
- 基础场景渲染。
- 相机切换。
- 模型加载。
- 纹理加载。
- 移动端输入。
- 页面暂停和恢复。

## 21.4 Performance Tests

建立固定测试场景。

记录：

- 场景复杂度。
- 实体数量。
- 三角形数量。
- Draw Calls。
- CPU 时间。
- GPU 时间（可获取时）。
- 内存估算。

每次重要架构变更都应进行基准对比。

---

# 22. Playground

第一阶段不开发完整 Editor。

但必须建设 Playground。

Playground 负责：

- 展示引擎功能。
- 运行测试场景。
- 切换渲染配置。
- 调试相机。
- 调整材质参数。
- 展示性能数据。
- 展示物理调试信息。

Playground 是引擎开发和验证的主要工具，不应成为引擎本身的一部分。

未来 Editor 可以基于这些能力独立建设。

---

# 23. 开发路线图

开发采用分阶段交付。

每个阶段必须有实际可运行的 Demo、自动化测试和文档。

## M0 — Architecture Foundation

目标：

建立工程基础。

交付：

- Monorepo。
- TypeScript Strict。
- Package 依赖规范。
- Math 基础。
- Engine Lifecycle。
- Module Manager。
- Event System。
- Time System。
- 测试基础设施。

验收：

能够初始化、运行和释放一个最小 Engine。

## M1 — Rendering Foundation

目标：

建立 WebGL2 渲染基础。

交付：

- WebGL2 Backend。
- Shader。
- Buffer。
- Texture。
- Mesh。
- Scene Graph。
- Camera。
- 基础 Render Pass。
- Playground。

验收：

能够在浏览器中渲染立方体、球体、平面、Sprite 和 GLTF 模型。

支持正交和透视相机。

## M2 — Materials & Lighting

目标：

建立基础现代实时渲染能力。

交付：

- PBR Material。
- Directional Light。
- Point Light。
- Ambient Lighting。
- Shadow Map。
- Normal Map。
- Post Process Interface。

验收：

能够展示具有不同材质属性的 3D 场景，并产生合理的光照和阴影。

## M3 — Terrain & Environment

目标：

建立通用地形系统。

交付：

- Heightmap。
- Terrain Mesh。
- Chunk。
- LOD。
- Terrain Material。
- Terrain Raycast。
- Sky / Environment。

验收：

能够加载和展示具有高度差、材质变化和动态阴影的地形。

## M4 — Physics & Animation

目标：

建立自研物理与动画系统。

交付：

- RigidBody。
- Collider。
- Broad Phase。
- Narrow Phase。
- Collision Solver。
- Raycast。
- ForceField。
- Skeleton。
- Skinning。
- Animation Player。

验收：

能够展示基础刚体模拟、碰撞、射线检测和骨骼动画。

## M5 — Particles & Advanced Rendering

目标：

增强表现能力。

交付：

- Particle Emitter。
- Instanced Rendering。
- GPU Particle Prototype。
- Bloom。
- Tone Mapping。
- FXAA。
- 高级阴影接口。

验收：

能够在移动端运行一定规模的粒子场景和后处理场景。

## M6 — Asset Pipeline & Tooling

目标：

建立完整的资源和调试工具体系。

交付：

- Asset Manager。
- KTX2。
- GLTF 优化流程。
- Resource Lifecycle。
- Debug Visualization。
- Profiling Panel。
- 场景测试工具。

验收：

资源能够被正确加载、缓存、复用和释放，调试工具能够帮助定位性能问题。

## M7 — Optimization & Backend Expansion

目标：

提高稳定性与跨平台能力。

交付：

- 移动端性能优化。
- 压力测试。
- 内存优化。
- Context Lost Recovery。
- WebGPU Backend 可行性验证。
- Worker 计算能力验证。

验收：

在目标移动设备上完成规定场景的性能和稳定性测试。

---

# 24. 非目标与范围限制

以下内容明确不属于当前引擎项目：

- MOBA 游戏框架。
- 英雄系统。
- 技能系统。
- 装备系统。
- 游戏地图规则。
- 战争迷雾。
- 队伍和阵营。
- 匹配系统。
- 游戏服务器。
- 联机协议。
- 账号系统。
- 游戏编辑器。
- 完整的关卡编辑工具。

这些功能未来可以通过独立项目或上层框架建立。

引擎只提供通用能力，不提前对某种游戏类型进行特殊优化。

---

# 25. AI Agent 开发规范

本项目将使用 AI Coding Agent 辅助开发。

Agent 必须遵守以下规则。

## 25.1 开发前

- 先检查仓库结构。
- 阅读 README 和架构文档。
- 理解当前模块依赖。
- 明确任务范围。
- 制定实施计划。
- 不允许在不了解现有代码的情况下重写模块。

## 25.2 开发中

- 每次只处理明确的模块或任务。
- 不允许一次性实现整个引擎。
- 不随意修改公共 API。
- 不破坏已有模块边界。
- 不引入不必要的第三方依赖。
- 不允许通过大量 any 绕过类型系统。
- 不允许把所有逻辑塞入单个文件。
- 不允许用 Mock 结果冒充真实实现。
- 不允许通过跳过测试掩盖问题。

## 25.3 开发后

每项任务必须包含：

1. 实际代码实现。
2. 对应测试。
3. 可运行 Demo（适用时）。
4. API 或架构文档更新。
5. 完成情况说明。
6. 已知问题和未完成事项。
7. 必要的性能数据。

## 25.4 架构变更

涉及以下内容时必须创建 ADR：

- 核心模块职责变化。
- 公共 API 变化。
- 数据存储结构变化。
- 渲染架构变化。
- Physics 架构变化。
- 后端接口变化。
- 第三方核心依赖变化。

---

# 26. 第一阶段验收标准

第一阶段的目标不是做出一个完整游戏，而是证明引擎的架构和核心能力成立。

最终必须具备：

### Engine Core

- 可初始化和释放。
- 模块生命周期正常。
- 固定时间步长正常。
- 错误处理和日志正常。

### Rendering

- WebGL2 Backend。
- 正交和透视相机。
- 2D Sprite。
- 2.5D 场景。
- 3D Mesh。
- 基础材质。
- 基础光照。
- 基础阴影。

### Scene

- 场景树。
- 层级变换。
- 可见性管理。
- 坐标转换。

### Assets

- GLTF 模型加载。
- 纹理加载。
- 资源缓存。
- 资源释放。

### Debug

- FPS。
- Draw Calls。
- Triangle Count。
- 基础 GPU 资源统计。
- Scene Debug Visualization。

### Platform

- 桌面浏览器运行。
- 移动浏览器运行。
- WebGL Context Lost 恢复。

### Engineering Quality

- TypeScript Strict。
- 自动化测试。
- 模块文档。
- 架构文档。
- 可运行 Playground。

---

# 27. 最终架构原则

URE 的核心价值不是在第一版中实现尽可能多的功能，而是建立一个能够长期演进的引擎基础设施。

最终必须坚持：

**架构先于功能堆叠，但架构不能脱离实际需求。**

**性能是设计要求，而不是最后的优化任务。**

**模块化是为了降低维护成本，而不是为了制造抽象层。**

**跨平台是架构目标，但不为了未来平台牺牲当前平台的实现质量。**

**物理、渲染、动画和资源系统属于通用引擎能力，不属于任何特定游戏框架。**

第一阶段只专注于构建一个真正独立、可靠、高质量的通用实时游戏引擎。

未来所有具体游戏框架都应该建立在它之上，而不是反过来限制它的发展。
