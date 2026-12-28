# ADR-0029 · 双后端画面对照与 WebGPU 调试线管线

- **Status:** Accepted
- 日期：2026-12-13
- 关联：[ADR-0011](./0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)、[迁移计划](../development/webgpu-primary-migration-plan.md)

## 背景

模拟设备可以验证调用次数，但无法验证 WGSL 编译、管线绑定和像素输出。第一轮验收先隔离相机、线段、多批次上传与深度测试。WebGL2 继续作为游戏和现有示例的默认后端。

## 决策

Playground 的 `parity.html` 通过 `IRenderBackend` 绘制同一场景，分别使用各后端声明的裁剪深度。两张独立画布避免上下文冲突。设备申请、错误作用域和销毁由 WebGPU 包的 `openWebGpuSession` 负责。会话拥有设备，外部注入的设备仍由调用方管理。WebGPU 缺失或验证失败时明确报告，禁止用 WebGL2 的结果冒充通过。

WebGPU 的结构类型新增管线、绑定组创建及绑定方法，外部模拟设备需同步实现。调试线沿用七浮点顶点布局。按颜色格式、深度附件与测试模式缓存管线。每次提交内按绘制顺序独立复用相机和顶点缓冲，避免同一提交内的后续写入覆盖前一批。设备丢失后释放并重建缓存。

## 验收和限制

- `pnpm demo:parity` 打开对照页。`?mode=gl` 或 `?mode=gpu` 可单独检查一个后端。
- `pnpm test:parity` 需要 Chrome 或 Edge，可用环境变量 `CHROME_PATH` 指定路径。自动测试枚举线框与深度的四种组合，每个后端检查四个角标和中心线框。颜色容差为每通道 10/255，线框在中心 7×7 区域内检测，允许不同的线段光栅化规则。
- 验收独立于 Node 门禁。读回只用于诊断页，不能用作性能基准。后续应逐项增加网格、材质、阴影、离屏采样和时域效果的独立检查。
