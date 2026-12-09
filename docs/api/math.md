# `@ure/math` API 参考

> 规范依据：[URE-TD-001 §6](../architecture/URE-TD-001.md)、[ADR-0001](../adr/0001-math-conventions.md)  
> 导出入口：`packages/math/src/index.ts`

---

## 1. 空间与内存约定

| 项           | 约定                                                                                   |
| ------------ | -------------------------------------------------------------------------------------- |
| 坐标系       | 右手坐标系（`+X` 向右、`+Y` 向上、`+Z` 朝向观察者，默认前向 `-Z`）                     |
| 矩阵主序     | 列主序（Column-Major，`Float32Array(9)` / `Float32Array(16)`），列向量右乘 `M * v`     |
| 角度单位     | 弧度制（Radians）；提供 `degToRad` / `radToDeg`                                        |
| 四元数       | 单位四元数 `(x, y, z, w)`，单位元 `(0, 0, 0, 1)`                                       |
| 裁剪空间深度 | 默认 WebGL2 `[-1, 1]`（`'minus-one-to-one'`），可选 WebGPU `[0, 1]`（`'zero-to-one'`） |
| 内存分配策略 | 热点运算全部原地修改或写入 `out` 参数，零隐式临时对象分配                              |

---

## 2. 模块清单

### 标量与确定性随机

- `scalar`: `EPSILON`、`PI`、`TWO_PI`、`HALF_PI`、`DEG_TO_RAD`、`RAD_TO_DEG`、`degToRad`、`radToDeg`、`clamp`、`saturate`、`lerp`、`inverseLerp`、`smoothstep`、`approxEqual`、`isPowerOfTwo`、`nextPowerOfTwo`、`wrapAngle`。
- `SeededRandom`: Mulberry32 可复现 32 位伪随机数生成器，提供 `nextUint32`、`nextFloat`、`nextRange`、`nextInt`、`nextBool`、`nextSign` 及快照保存/恢复 `getState` / `setState` / `clone`。

### 向量与色彩

- `Vector2` / `Vector3` / `Vector4`: 支持 `add`/`sub`/`multiply`/`scale`/`addScaledVector`/`dot`/`cross`/`normalize`/`lerp`/`min`/`max`/`equals`/`fromArray`/`toArray`；静态单位常量为 `Object.freeze` 只读对象（零全局可变单例）。
- `Color`: 支持 `fromHex` / `toHex`、`srgbToLinearChannel` / `linearToSrgbChannel`、`convertSRGBToLinear` / `convertLinearToSRGB`、`lerp`、`multiply`、`scaleRGB`。

### 旋转、矩阵与变换

- `Quaternion`: `fromAxisAngle`、`fromEuler`（6 种旋转序，默认 `YXZ`）、`fromRotationMatrix`（支持 `Matrix3`/`Matrix4`）、`fromUnitVectors`、`slerp` / `slerpQuaternions`、`nlerp`、`rotateVector3`、`conjugate`、`invert`。
- `Matrix3`: 列主序 `Float32Array(9)`，支持 `multiplyMatrices`、`determinant`、`invert`（奇异矩阵安全返回 `false`）、`transpose`、`fromQuaternion`、`fromMatrix4`、`normalFromMatrix4`（非均匀缩放法线矩阵 `transpose(inverse(upper3x3))`）。
- `Matrix4`: 列主序 `Float32Array(16)`，支持 `multiplyMatrices`（支持输入输出别名安全）、`determinant`、`invert`、`transpose`、`compose` / `decompose`（支持负缩放反射判定）、`makeTranslation`、`makeScale`、`lookAt`、`perspective`、`orthographic`、`transformPoint`、`transformDirection`、`transformVector4`。
- `Transform`: 组合 `position`/`rotation`/`scale`，带脏标记按需计算局部矩阵（`getLocalMatrix` / `copyLocalMatrixTo`）。

### 几何与包围体

- `Plane`: `dot(normal, p) + constant = 0`，支持 `normalize`、`distanceToPoint`、`projectPoint`、`fromNormalAndCoplanarPoint`、`fromCoplanarPoints`。
- `Ray`: `P(t) = origin + direction * t`，支持 `at`、`distanceToPoint`、`intersectPlane`、`intersectSphere`、`intersectAABB`（Slab 算法）、`transformByMatrix4`。
- `AABB`: 空哨兵判定、`expandByPoint`/`expandByAABB`/`expandByScalar`、`getCenter`/`getSize`/`getHalfExtents`、`containsPoint`/`containsAABB`/`intersectsAABB`、`transformByMatrix4`（Arvo 零分配算法）。
- `Sphere`: `containsPoint`、`distanceToPoint`、`intersectsSphere`、`intersectsAABB`、`expandByPoint`、`transformByMatrix4`。
- `OBB`: `center`、`halfExtents`、`orientation (Matrix3)`，支持 `fromAABB`、`containsPoint`、`closestPoint`、`intersectsSphere`、`intersectsOBB`（零分配 15 轴 SAT 分离轴检测）、`toAABB`。
- `Frustum`: `setFromViewProjection(vp, clipDepth)`（Gribb-Hartmann 兼容双深度范围）、`containsPoint`、`intersectsSphere`、`intersectsAABB`（p-vertex 快速剔除）。
- `BoundingVolume`: 统一判别联合体与 `boundingVolumeContainsPoint`、`frustumIntersectsBoundingVolume`。
