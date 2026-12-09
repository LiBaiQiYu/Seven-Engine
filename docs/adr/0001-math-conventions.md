# ADR-0001: 自研 `@ure/math` 模块与空间/矩阵数学约定

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related Docs:** [URE-TD-001 §2.1, §6, §20.3](../architecture/URE-TD-001.md)

## Context

URE-TD-001 §2.1 将数学层列为“自研 Math Module 或 gl-matrix”二选一，同时 §6 要求在编码前彻底统一坐标系、矩阵主序、角度单位、内存分配策略与 Shader 一致性。Math 是整个引擎最底层的基础设施，后续 Scene、Camera、Renderer、Geometry、Terrain、Physics、Animation、Particles 均依赖该层。

## Decision

### 1. 全自研 `@ure/math`（零运行时外部依赖）

- 完全自主实现 `@ure/math`，不引入 `gl-matrix` 或其他第三方数学库。
- `@ure/math` 不依赖任何上层引擎模块或浏览器/WebGL API，可在浏览器、Worker 与 Node.js 环境中无差异运行。

### 2. 空间与坐标系约定

- **右手坐标系（Right-Handed）**：
  - `+X`：向右（水平横向）
  - `+Y`：向上（高度）
  - `+Z`：朝向观察者（水平纵向；默认局部前向为 `-Z`，与 glTF 2.0 及 OpenGL/WebGL 相机约定一致）
- **角度单位**：核心 API 统一使用 **弧度（Radians）**，提供显式 `degToRad` / `radToDeg` 辅助函数。
- **四元数**：单位四元数，分量顺序 `(x, y, z, w)`，单位元为 `(0, 0, 0, 1)`，与 glTF 2.0 一致。

### 3. 矩阵与投影约定

- **列主序存储（Column-Major）**：`Matrix3` 使用 `Float32Array(9)`，`Matrix4` 使用 `Float32Array(16)`，列向量右乘（`M * v`）。
- 该存储格式可直接零拷贝传入 WebGL2 `uniformMatrix3fv` / `uniformMatrix4fv(..., false, elements)`，并与 GLSL ES 3.00 和 glTF 2.0 保持一致。
- **裁剪空间深度约定**：
  - 默认 `perspective` / `orthographic` 生成 WebGL2 NDC 深度范围 `[-1, 1]`（标记为 `ClipSpaceDepth.MinusOneToOne`）。
  - 投影函数支持可选深度范围参数（预留 `ClipSpaceDepth.ZeroToOne`），为未来 WebGPU Backend 避免破坏性重写。

### 4. 内存与高频运算约定

- `Matrix3`、`Matrix4` 内部直接持有定长 `Float32Array`，面向 GPU 零拷贝上传。
- `Vector2`、`Vector3`、`Vector4`、`Quaternion`、`Color` 采用数值字段存储以减少小型对象间接寻址，同时提供 `fromArray(array, offset)` / `toArray(out, offset)` 与 `Float32Array` 高效互操作。
- 所有热点数学运算提供 **in-place / `out` 参数** 接口，严禁在帧更新或物理步进热点路径中隐式分配临时对象。

### 5. 可复现随机数

- 在 `@ure/math` 中提供无外部依赖的确定性伪随机数生成器（`SeededRandom`），供未来粒子、程序化生成及模拟逻辑共享，满足 URE-TD-001 §20.3 的联机准备要求。

## Consequences

### Positive

- 100% 掌控数学语义、类型定义（Strict TypeScript）、零拷贝缓冲契约与性能特征。
- 避免第三方库风格割裂（如 gl-matrix 函数式纯数组与面向对象 `Transform`/`Frustum`/`OBB` 混用）。
- 天然适配 GLSL ES 3.00、glTF 2.0 与未来 WebGPU 裁剪深度差异。

### Trade-offs & Risks

- 需要自行维护矩阵求逆、分解、四元数插值、OBB SAT 检测等算法的数值稳定性。
- **缓解措施**：在 M0 建立高覆盖率单元测试（涵盖数学恒等式、退化/奇异输入、边界精度）与微基准测试。

## Alternatives Considered

- **基于 `gl-matrix` 封装**：可减少初期代码量，但仍需手写 `Plane`、`Ray`、`AABB`、`OBB`、`Sphere`、`Frustum`、`Color`、`Transform`，且引入外部依赖与包装层开销。
