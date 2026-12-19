# ADR-0104: WebGPU Compute 粒子管线与 `InstancedMesh` 每实例热辐射通道（`URE-0039`）

- **状态**: 已采纳（引擎双端管线与 `apps/examples/three-body` 场景集成均已完成并经桌面真实 GPU 双端实测验收）
- **日期**: 2026-12-19
- **关联任务**: `URE-0039`

## 背景

在独立三体观测台（`apps/examples/three-body`）与大规模 VFX 场景验收中，CPU SoA 粒子与 2D 公告板在万级微尘流体密度与近景 3D 热辐射碎块上存在两项结构上限：

1. CPU 每帧更新并上传 `>= 20,000` 个受多体引力与湍流驱动的粒子会产生明显的带宽与主线程开销；WebGPU Compute Shader + Storage Buffer 可将模拟与绘制完全驻留在 GPU。
2. `InstancedMeshBatch` 原先仅携带 `mat4` 世界变换与线性 RGBA `tint`（`MESH_INSTANCE_FLOATS = 20`），无法在单次实例化绘制中为不同实例表达独立的热辐射 / 冷却自发光强度与颜色。

## 决策

### 1. 可选每实例热辐射 / 自发光通道（双后端）

- `@ure/renderer-core`: 在 `InstancedMeshBatch` 中新增可选字段 `emissiveData?: Float32Array`（`instanceCount * 4` 浮点数，布局 `[r, g, b, intensity]`），并导出零分配写入工具 `packMeshInstanceEmissive(out, index, r, g, b, intensity)`。
- 保持 `MESH_INSTANCE_FLOATS = 20` 与默认实例顶点布局不变，避免破坏既有实例化与风动树木契约测试。
- **WebGL2 (`@ure/renderer-webgl2`)**: 在 `INSTANCED_MESH_VERTEX_SHADER` 新增 `layout(location = 13) in vec4 a_instEmissive` 与 `u_hasInstEmissive` 开关；`GlInstancedMeshRenderer` 按需分配/更新 `emissiveBuffer`（`divisor = 1`），`dispose()` 时同步释放；`PBR_FRAGMENT_SHADER` 将 `v_instanceEmissive.rgb * v_instanceEmissive.a` 并入 `emissiveTerm`。
- **WebGPU (`@ure/renderer-webgpu`)**: 在 `MeshPipelines` 中新增独立 `instancedEmissive` 管线布局（槽位 `2`，`location = 13`，`stepMode: 'instance'`）与入口 `vs_instanced_emissive`；`VertexStreams.bindInstances` 仅在 `bindEmissive === true` 且 `emissiveData` 有效时上传并绑定槽位 `2`，`MeshPass` 相应将默认缺失属性回退槽位顺延至 `3`；阴影通道沿用 `instanced` 布局不受影响。

### 2. WebGPU Compute 万级粒子模拟管线

- 新增 `packages/renderer-webgpu/src/wgsl-compute-particles.ts` 与 `packages/renderer-webgpu/src/compute-particles.ts`，从 `@ure/renderer-webgpu` 导出：
  - `COMPUTE_PARTICLE_FLOATS = 12`（48 字节：`[px, py, pz, life, vx, vy, vz, maxLife, r, g, b, size]`）
  - `COMPUTE_PARTICLE_WORKGROUP_SIZE = 64`
  - `supportsWebGpuComputeParticles(device)`：严格检测 `createComputePipeline` 与 `createCommandEncoder`，在 WebGL2 或无计算能力的设备上明确返回 `false`，绝不伪造 Compute 能力。
  - `buildDefaultComputeParticles(count, seed, radius)`：基于 Mulberry32 确定性 PRNG 的种子初始化。
  - `GpuComputeParticleSystem`：
    - 默认支持 `24,576`（`>= 20,000`）粒子，双缓冲 ping-pong `STORAGE | VERTEX | COPY_DST`。
    - `step(encoder, params)` 每帧仅上传 128 字节 uniform（dt、time、damping、maxSpeed、无散度三角函数 Curl-Noise、最多 4 个引力源与软化系数、确定性重生参数），零逐粒子 CPU 拷贝。
    - `render(pass, viewProj, right, up, format, hasDepth, samples)` 直接将当前 storage buffer 作为槽位 `0` 的 `stepMode: 'instance'` 顶点缓冲绘制 6 顶点公告板，支持 HDR 加色混合、可选深度测试与 `1/4` 倍 MSAA。
    - `handleDeviceLost()` / `restore(nextDevice)` / `dispose()` 支持设备丢失后重建管线并重放确定性种子。

## 兼容与回退

- 不启用 `emissiveData` 的批次零额外显存、零额外管线变体。
- 不支持 WebGPU Compute 的运行环境通过 `supportsWebGpuComputeParticles` 回退至既有 CPU SoA `@ure/particles` 管线。
- 后续可将 `GpuComputeParticleSystem` 与 `emissiveData` 接入 `apps/examples/three-body/src/tidal-disruption.ts` 并做双端画面实测验收。

### URE-0039 · 实测验收记录（2026-12-19）

- **场景集成**：`apps/examples/three-body/src/debris-and-dust.ts`、`apps/examples/three-body/src/tidal-disruption.ts`、`apps/examples/three-body/src/main.ts`（`debrisMaterial` + `computeMoltenRockMesh` 锐棱岩块 + `24,576` 粒子桌面 / `20,480` 粒子移动端 WebGPU Compute 四体引力与 Curl-Noise 星尘场）。
- **MRT 安全**：`wgsl-compute-particles.ts` 提取共享 `shadeParticle` helper 并新增 `fs_particle_mrt`（目标 1 `writeMask: 0`）；`WebGPUBackend.setPostSceneRenderHook` 通过 `invokePostSceneHook` 在 HDR 场景 pass 结束、bloom/tonemap 前叠加渲染。
- **桌面真实 GPU 双端验证**（无头 Chrome `1440×900`）：
  - `webgpu`: `computeActive: true`、`computeParticles: 24576`、`debrisCount: 28`、`160 FPS`、`LOGS(webgpu) 0 []`。
  - `webgl2`: `computeActive: false`、`computeParticles: 0`、`debrisCount: 30`、`160 FPS`、`LOGS(webgl2) 0 []`。
- **回退策略**：WebGL2 与无 Compute 能力设备严格返回 `false`，仅渲染 3D 实例化热辐射碎块与既有公告板；`handleDeviceLost` / `restore` 支持设备丢失重建。
