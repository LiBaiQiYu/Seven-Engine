# `@ure/math`

Universal Realtime Engine 零依赖数学与空间几何底座（遵守 [ADR-0001](../../docs/adr/0001-math-conventions.md)）。

## 数学约定

- **坐标系**：右手坐标系，`+X` 向右、`+Y` 向上、`+Z` 朝向观察者（默认相机局部前向 `-Z`）。
- **矩阵主序**：列主序 `Float32Array`（`Matrix3` 为 9 元素、`Matrix4` 为 16 元素），可直接零拷贝上传 WebGL2 `uniformMatrix*fv`。
- **角度单位**：统一使用弧度（提供 `degToRad` / `radToDeg`）。
- **四元数**：单位四元数 `(x, y, z, w)`。
- **裁剪深度**：默认 WebGL2 `[-1, 1]`（`'minus-one-to-one'`），预留 WebGPU `[0, 1]`（`'zero-to-one'`）。

## 依赖规则

- 允许内部依赖：`[]`
- 允许第三方运行时依赖：`[]`
- 禁止引用任何 DOM、WebGL 或 Node 平台专属 API。

## 公共能力

- 标量与确定性随机：`scalar` 工具函数、`SeededRandom`
- 向量与色彩：`Vector2`、`Vector3`、`Vector4`、`Color`（含 Linear / sRGB 互转）
- 矩阵与变换：`Matrix3`、`Matrix4`、`Quaternion`、`Transform`
- 几何与包围体：`Plane`、`Ray`、`AABB`、`Sphere`、`OBB`、`Frustum`、`BoundingVolume`

## 验证命令

```bash
pnpm --filter @ure/math test
```
