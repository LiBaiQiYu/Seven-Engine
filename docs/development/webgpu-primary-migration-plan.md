# WebGPU 主力后端迁移与 WebGL2 兼容改进计划

**Status:** Planned（长期演进储备）  
**Target Strategy:** WebGPU Primary + WebGL2 Automatic Fallback  
**Related ADR:** [ADR-0011](../adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md) · [URE-TD-001 §20.1](../architecture/URE-TD-001.md)

---

Stage 5 的跨设备证据见 [URE-0009 设备档案](ure-0009-device-coverage.md) 和[真机复测操作单](device-field-guide.md)。当前仅有 Windows / NVIDIA 的桌面实测，移动档位和第二款桌面 GPU 仍待验。继续默认 WebGL2。

## 1. 背景与现状基线

- **架构解耦就绪**：仓库内其余 19 个 `@ure/*` 核心包（Math / Core / ECS / Scene / Camera / Input / Physics / Nav / Animation / Terrain / Water / Dynamics / Particles / Audio / Debug / Assets / VFX / Geometry / Renderer-Core）已严格隔离于 `IRenderBackend` 契约之后，**零 WebGL2 类型泄漏**，迁移至 WebGPU 时上层业务与玩法代码 **0 改动**。
- **当前后端体量对比**：
  - `@ure/renderer-webgl2`（生产后端）：**66 个文件，14,482 行**，覆盖 Phase 1–9 全部实时渲染能力。
  - `@ure/renderer-webgpu`（M7 原型）：**6 个文件，1,069 行**，已具备 `navigator.gpu` 能力探测、基础 Buffer/Texture 上传、简单 PBR/Unlit WGSL 管线与契约测试。
- **演进定位**：桌面端与新版移动端优先走 **WebGPU**（发挥低 CPU 开销与 Compute Shader 上限），存量安卓机 / 旧版 iOS / 嵌入式 WebView 自动无缝降级至 **WebGL2**。

---

## 2. 预期收益边界

- **显著提速场景**：
  - 高 Draw Call / 多 Pass 场景（`RenderBundle` + 预编译 `GPURenderPipeline` + `BindGroup`）：CPU 提交开销降低约 **30%–60%**。
  - GPU 计算密集型系统（Hi-Z 深度金字塔、GTAO、Bloom 降采样、十万级粒子、2D 浅水波涟漪、PBD 布料、GPU 视锥剔除）：切换至 **Compute Shader + Storage Buffer** 后吞吐可提升 **2×–10×**。
  - 多光源渲染：可从当前 32 盏光源扩展至 **Clustered Forward+** 百级动态光源。
- **基本持平场景**：纯像素填充受限的简单全屏着色场景（与硬件 ALU/带宽上限绑定）。

---

## 3. 分阶段迁移路线与工时预估

| 阶段                                         | 核心交付范围                                                                                                                                                                                              | 传统手写工时 | AI 深度协同工时 | 验收标准                                                                |
| :------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------: | :-------------: | :---------------------------------------------------------------------- |
| **Stage 1：管线底座与自适应回退**            | `RenderGraph` / 瞬态 Target 池映射至 `GPUTexture`、`BindGroupLayout` 与管线缓存、WGSL 16 字节对齐 UBO/SSBO 封装、设备丢失恢复、`createAdaptiveRenderBackend({ prefer: 'webgpu', fallback: 'webgl2' })`    |    40–60h    |    **8–12h**    | `IRenderBackend` 全契约通过；无 WebGPU 环境自动无感回退 WebGL2          |
| **Stage 2：主场景 PBR / 光影 / 地形（MVP）** | PBR + 32 光源 UBO、2×2 图集 3 级 CSM + 接触阴影、GPU 骨骼蒙皮、通用 `InstancedMeshBatch`、四层高度混合地形 + 三平面悬崖 + POM、风格化单位 PBR、大气天空 + 体积云、世界迷雾遮罩                            |   80–110h    |   **14–20h**    | `elevation-arena` 主场景在 WebGPU 下稳定运行，基础画面与 WebGL2 一致    |
| **Stage 3：屏幕空间与高级光照**              | `SceneColorPyramid`、Compute 版 Hi-Z 深度金字塔、Hi-Z 时域 SSR、Compute 版半分辨率双边 GTAO、16× Halton TAA + Motion Vectors + CAS、L2 球谐 GI、体积光雾 / God Rays                                       |   90–130h    |   **16–24h**    | `ssr-showcase`、`gi-taa-showcase`、`atmosphere-showcase` 全 Pass 跑通   |
| **Stage 4：流体、光学特效、粒子与生态**      | 流体水体（Gerstner + Snell 折射 + 焦散 + 水下）、透镜/护盾/黑洞扭曲、深度投影盒贴花（含 MOBA 战术贴花）、双混合元素粒子 + HDR 条带、2 万 GPU 草地 + 三层级风动树木、双 3D LUT / ACES / Bloom / DOF 后处理 |   90–130h    |   **16–24h**    | `fluid-ocean`、`vfx-showcase`、`nature-showcase`、`playground` 全部跑通 |
| **Stage 5：跨端兼容与全量回归**              | Windows (D3D12) / macOS (Metal) / Android (Vulkan) 驱动适配、全 8 个 Demo 双后端逐帧视觉回归、WebGPU 契约测试与性能微基准对比                                                                             |    60–90h    |   **10–16h**    | `pnpm verify` 0 错误，双后端画面偏差在容差内，性能无退化                |
| **合计（1:1 对齐 WebGL2）**                  | **Phase 1–9 全特性完整迁移**                                                                                                                                                                              | **360–520h** |   **64–96h**    | **WebGPU 成为默认主力后端，WebGL2 作为保底后端**                        |

### Stage 6（可选增强 — WebGPU 原生代差能力）

- 预估额外工时：**15–25h（AI 协同）** / **80–120h（手写）**。
- 核心方向：Compute Shader 十万级 GPU 粒子模拟、GPU 2D 浅水波涟漪场求解、Indirect Draw GPU 视锥剔除、Clustered Forward+ 百盏动态光源。

---

## 4. 关键技术风险与强制约束

1. **NDC 深度范围与纹理坐标系差异**：
   - WebGL2 裁剪空间 $Z \in [-1, 1]$，WebGPU $Z \in [0, 1]$，且纹理采样 $V$ 轴原点在左上角。
   - **对策**：在 `@ure/renderer-webgpu` 内部统一封装投影矩阵深度重映射、线性深度重建与世界坐标重建工具函数，严禁污染 `@ure/math` 与 `@ure/camera` 的公共约定（[ADR-0001](../adr/0001-math-conventions.md)）。
2. **WGSL 严格内存对齐**：
   - Uniform / Storage Buffer 严格遵守 `vec3` 与数组元素 16 字节对齐，必须为所有 UBO 布局编写字节偏移单元测试。
3. **跨平台驱动特性分级**：
   - 对 `float32-filterable`、`timestamp-query`、非过滤深度采样等扩展按 `BackendCapabilities` 动态降级，确保在 D3D12 / Metal / Vulkan 上均零报错。
4. **分步实施原则**：
   - 在首个实战游戏项目原型验证阶段，保持 WebGL2 为稳定生产后端；待玩法闭环跑通后，按 **Stage 1 → Stage 2（MVP）→ Stage 3 → Stage 4 → Stage 5** 渐进式迁移，每阶段独立验收并新增正式 ADR。
