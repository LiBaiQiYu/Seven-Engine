# ADR-0128: 多级 HDR Bloom 金字塔

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md)、[URE-MEMO-001 §3.2](../architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)

## 背景

双后端后处理 Bloom 只有单个半分辨率层级（提取 -> 水平模糊 -> 垂直模糊），大范围光晕只能靠增大模糊半径，
小尺度高光细节与广域辉光难以兼顾；`URE-MEMO-001 §3.2` 将「多级 Bloom」列为通用能力缺口。

## 决策

1. **公共配置与几何规则**（`packages/renderer-core/src/bloom-config.ts`、`handles.ts`）
   - `PostProcessConfig.bloomLevels?: number`（默认 `1`，保持既有单级行为/测试；上限 `MAX_BLOOM_LEVELS = 5`）。
   - 层级 `i` 尺寸为 `max(2, floor(width / 2^(i+1))) × max(2, floor(height / 2^(i+1)))`；
     `resolveBloomLevelCount` 根据视口尺寸裁剪实际可用层数（最小维度不足 2 即停止）。
   - 层级权重 `bloomLevelWeight(i) = DEFAULT_BLOOM_LEVEL_DECAY^i`（衰减 `0.62`）；第 0 层权重为 1。
2. **WebGL2 实现**（`packages/renderer-webgl2/src/gl-bloom-pass.ts`、`advanced-shaders.ts`）
   - 新增内置程序 `bloomDownsampleProgram`（4-tap ±0.5 纹素 tent/box 滤波，既用于逐级 2× 降采样也用于上采样）。
   - `GlBloomPass` 维护每层 ping/pong HDR 目标：第 0 层从原场景 HDR 纹理做亮部提取；第 `1..N-1` 层改为从
     **上一层已模糊结果**渐进降采样（消除单采样点跳采导致的 firefly 闪烁），再执行可分离高斯模糊。
   - 上采样阶段由最粗层 `N-1` 逐级合并回第 `0` 层，每步显式调用 `gl.viewport(0, 0, dst.width, dst.height)`
     并使用 `gl.blendColor(0,0,0,DEFAULT_BLOOM_LEVEL_DECAY)` + `CONSTANT_ALPHA/ONE` 加性混合，逐级递推得到
     精确几何衰减权重 `1, d, d^2, ...`；结束后恢复 `BLEND` 关闭。
   - 通过数 `targetSwitches` 精确计数为 `4L - 1`（L=1 时仍为 3，既有测试不变）。
3. **WebGPU 实现**（`packages/renderer-webgpu/src/bloom-pass.ts`、`post-pass.ts`、`wgsl-post.ts`）
   - 新增 `WGSL_POST` 入口 `fs_bloom_downsample`（4-tap tent 滤波），并将 `fs_bloom_merge` 升级为 4-tap
     tent 上采样相加。
   - 独立 `WebGpuBloomPass` 持有两块独立 uniform 缓冲：`extractBuffer`（仅在 `draw()` 开始写入一次阈值/强度/
     半径，绝不被 merge 覆写，消除单 submit 内 `queue.writeBuffer` 竞态）与 `mergeBuffer`（固定写入衰减系数
     `DEFAULT_BLOOM_LEVEL_DECAY`）。第 0 层提取后逐级降采样模糊，再从最粗层逐级向上合并回第 0 层 `pong`。
   - `PostPass.prewarm` 通过 `post-prewarm.ts` 并发预编译基础阶段、`WebGpuBloomPass`（extract/downsample/
     horizontal/vertical/merge）及运动模糊阶段，预热后 `renderFrame` 不再同步创建管线。
4. **默认保持单级**：不配置 `bloomLevels` 时两后端渲染路径与既有截图/统计保持一致；应用可设
   `environment.postProcess.bloomLevels = 2..5` 启用多尺度辉光。

## 后果

- 正面：小尺度高光与广域氛围光可同时存在，无需单级大半径模糊造成的能量扩散/闪烁；WebGPU 预热覆盖新增管线；
  每层复用尺寸目标并在 resize/关闭时释放。
- 代价：每层增加 3 个全屏 pass 与 1 个合并 pass，显存随层数线性增长（每层 2 张 HDR 纹理）；默认 1 层不变。

## 验证

- `packages/renderer-core/src/bloom-config.ts` 单元规则由后端契约覆盖。
- `packages/renderer-webgl2/tests/bloom-pyramid.contract.test.ts`：层数/尺寸解析、单级 3 次绘制、3 级 11 次绘制、
  仅第 0 层采样原场景、深层渐进降采样与上采样显式恢复目标 `viewport`、几何衰减权重与目标复用/缩容释放。
- `packages/renderer-webgpu/tests/bloom-pyramid.contract.test.ts`：3 级目标分配与绘制数、独立 `extractBuffer`
  阈值不被 merge 覆写、二次复用、resize/降级/关闭释放；异步预热命中与 0 次同步编译。
- 浏览器双后端临时检查页启用 `bloomLevels: 3` + 运动模糊渲染并通过 `captureFrame` 回读无错误。
