# ADR-0027: 零 GC 寻路避障子系统 `@ure/nav`、世界空间血条飘字与 Web Audio 空间音频后端（Phase 9）

- **状态**：已采纳（Implemented）
- **日期**：2026-12-11
- **关联文档**：[URE-TD-001](../architecture/URE-TD-001.md)（§16、§23）、[AGENTS.md](../../AGENTS.md)、[ADR-0010](./0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)、[ADR-0013](./0013-animation-fsm-terrain-los-and-world-overlay-mask.md)

---

## 1. 背景与动机

在完成 Phase 7–8（Dota 2 地形材质、风格化 PBR、GTAO、32 动态光 UBO、双 3D LUT 昼夜循环与 GPU 实例化）及 2.5D 极坐标树林视野遮挡后，距离支撑完整 MOBA / RTS / ARPG 实战原型仍缺三块通用基础能力：

1. **真实寻路与群体避障**：英雄移动此前仅沿直线步进，面对高地悬崖与密集树林无法自动寻找石阶绕路，也缺少多单位防挤碰与大军流场基础设施。
2. **世界空间战术信息反馈**：单位头顶的分段血条/蓝条、守卫耐久条与技能伤害飘字需要与相机投影及战争迷雾严格联动，且不能引发高频 DOM 重排。
3. **真实浏览器空间音频**：`@ure/audio` 仅有无头 `MockAudioBackend`，缺少面向浏览器的真实 `WebAudioBackend` 后端实现。

---

## 2. 核心设计决策

### 2.1 新增独立无头包 `@ure/nav`

- **严格依赖边界**：仅允许依赖 `[@ure/math, @ure/core]`，禁止依赖 `Terrain`、`Scene`、`Physics`、`Renderer` 或 DOM；通过采样回调与障碍描述符解耦接入任意地形/关卡。
- **`NavGrid`**：以紧凑 `Uint8Array`（静态移动代价）与 `Uint16Array`（引用计数动态障碍）分离地形与动态障碍，支持 `O(r²)` 增量插拔树墙/技能屏障、螺旋最近可走点吸附与防切角 Supercover 格网视线检测。
- *_`NavPathfinder`（零 GC A_）**：预分配二叉最小堆与世代号（`generation++`）标记数组，免清零重用；严格禁止斜向切角穿树/穿崖，并内置贪心视线拉直（String Pulling）与不可达部分路径兜底。
- **`FlowField`**：环形队列单目标 Dijkstra 积分场 + 双线性 `O(1)` 方向采样，面向大群小兵/召唤物同时寻路。
- **`RvoCrowdSolver`**：确定性互惠速度障碍（RVO）群体避障，输出到预分配 `Float32Array`，消除窄路对撞死锁与单位重叠。
- **`NavigationModule` / `NAV_TOKEN`**：标准 URE 模块契约，支持多隔离 `Engine` 实例并发测试。

### 2.2 高 DPI 世界空间血条与伤害飘字层

- 通过 `@ure/camera` 的 `worldToScreen` 将单位 3D 锚点投影到独立透明 `<canvas id="world-hud">`（严格同步 `effectiveDpr`、零每帧 DOM 节点增删）。
- 支持 Dota 2 风格每 250 HP 分段刻度、白色延迟扣血残影、英雄蓝条/等级徽章、元素着色伤害飘字对象池，并严格受 `ArenaVisionSystem` 迷雾显隐裁剪（敌方躲入树林阴影或高地迷雾即刻隐藏血条）。

### 2.3 `@ure/audio` 新增 `WebAudioBackend`

- 在 `packages/audio/src/web-audio-backend.ts` 中以纯结构化接口封装 Web Audio API（`AudioContext` / `GainNode` / `StereoPannerNode` / `AudioBufferSourceNode`），零 DOM 类型耦合且可通过 `createContext` 工厂在 Node/Vitest 下 100% 确定性测试。
- 支持浏览器自动播放策略安全解锁（`unlock()` + 延迟 `resume()`）、`decodeAudioClip` 外部音频解码，以及零外部素材依赖的程序化合成音效预设（`move-click` / `chime` / `impact` / `fire` / `ice` / `lightning` / `blackhole` / `nova` / `cloak`）。
- 在 `IAudioSource` 契约上显式暴露 `readonly position: Vector3`，允许调用方实时更新空间声源坐标。

---

## 3. 验证与影响

- 新增 `@ure/nav` 至 `AGENTS.md` 依赖白名单、`tools/check-architecture.mjs`、`tsconfig.json`、`vitest.config.ts`。
- 配套覆盖：`packages/nav/tests/nav.test.ts`、`packages/audio/tests/web-audio-backend.test.ts`、`tests/integration/phase9-nav-audio-tactical.test.ts`，以及 `apps/examples/elevation-arena`（4174）全链路 Chromium 实机验证。
