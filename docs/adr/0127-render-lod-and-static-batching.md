# ADR-0127: 离散 LOD 选择与静态网格合批

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0106](./0106-graphics-session-contract-hardening.md)、[URE-MEMO-001 §3.1–3.2](../architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)

## 背景

`ForwardRenderer` 目前只做 CPU 视锥剔除：每个提交项只对应一个网格/材质，缺少按投影尺寸切换离散 LOD 的
公共契约；大量共享材质的静态物件必须每帧逐实例提交。大场景降载与合批能力此前只能由应用各自实现。

## 决策

1. **每提交离散 LOD**（`packages/renderer-core/src/lod.ts`、`render-queue.ts`、`bounds-culling.ts`）
   - `RenderSubmissionItem` 新增 `lods?: readonly RenderLodLevel[]`（基项为 LOD 0，`lods` 为 LOD 1..N）。
     `RenderLodLevel` 可覆盖 `mesh` / `material` / `worldBounds` / `localBounds` / `renderOrder` /
     `layerMask` / `castShadow` / `jointMatrices`，并带 `maxScreenRadius` 阈值。
   - `computeScreenSpaceRadius(bounds, camera)` 将世界 AABB 包围球按投影矩阵类型计算归一化屏幕半径
     （`1` = 半视口高度）：透视相机为 `radius * max(|P[0]|, |P[5]|) / max(distance, near)`；正交相机
     （`|P[15] - 1| < 1e-4 && |P[11]| < 1e-4`）直接返回 `radius * scale`，避免随距离坍缩。
   - `selectLodLevelIndex(screenRadius, levels)` 遍历全部层级，返回满足 `screenRadius <= maxScreenRadius`
     且阈值最小（同值取较后项）的索引，不依赖数组预先排序；无匹配回退基项 LOD 0。
   - `SceneCuller.submitSubmissions` 复用单个可变的 `RenderSubmissionOverride` 与 `RenderQueue.submit`
     的覆写参数完成选层，不复制提交对象；仅在队列接受（未被视锥/层掩码剔除）时累计
     `culler.lodSelections`，并由 `ForwardRenderer` 写入 `FrameRenderStats.lodSelections`。
2. **静态合批工具**（`packages/renderer-core/src/static-batch.ts`）
   - `buildStaticBatches(entries, { id? })` 按 `Material` 对象引用身份 + `material.id` + `castShadow` +
     `receiveShadow` + `layerMask` + `renderOrder` 分组（避免同 `id` 不同材质实例误合并），用
     `mergeMeshPrimitives` 烘焙每个实例的 `worldMatrix`（含负行列式翻面绕序与切线手性 `w` 翻转）为一个共享网格；
     返回 `StaticBatchGroup`（含 `mesh`、`material`、渲染状态、来源索引与三角形数）。
   - `mergeMeshPrimitives` 已支持保留并合并 `TANGENT` / `COLOR_0` / `TEXCOORD_1`（混合输入时缺失属性以合理默认值
     填充，避免丢数据）；`buildStaticBatches` 仅拒绝线/点拓扑、蒙皮以及 `CUSTOM_*` 等自定义顶点属性。输入网格不被修改。

## 后果

- 正面：应用可用统一契约实现离散 LOD 切换并得到 `lodSelections` 遥测；静态场景可将 N 次同材质同状态提交
  合并为 1 次 draw（每个分组需调用方上传一次 `mesh`），在零引擎改动前提下直接受益。
- 限制：当前 LOD 阈值为归一化屏幕半径而非像素（不依赖 viewport 传入）；静态合批是 CPU 一次性预处理，
  动态/蒙皮网格不适用；GPU 视锥/遮挡剔除与 indirect draw 仍为后续阶段（见 URE-MEMO-001 Phase 3/4）。

## 验证

- `packages/renderer-core/tests/lod-static-batch.contract.test.ts`：屏幕半径（含正交相机距离无关）、乱序 LOD 阈值
  选层、按距离切换网格/材质与 `lodSelections` 统计、层掩码/材质回退/视锥剔除交互；静态合批分组、负缩放烘焙与
  `TANGENT` 手性翻转、`COLOR_0`/`TEXCOORD_1` 保留、同 `id` 不同材质拆分、以及对蒙皮/线拓扑/`CUSTOM_0` 的拒绝。
