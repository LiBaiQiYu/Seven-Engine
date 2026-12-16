# Seven Engine · AI 开发交接

2026-12-16，分支 `codex/webgpu-iteration`，前一基线 `cff6d56`。本次保存到 URE-0025（P0–P2 闭环，P3 已完成 G002 菲涅耳、G003 Smith 可见性与 G004/G005 BRDF/Lambert 升级）。首先核对 Git 状态及 [任务队列](../development/engine-tasks.json)。旧记录中的“未提交”描述当时实验条件。最新代码以当前分支和本次交接为准。

## 已交付

- [P0 边界与回退](P0-boundaries.md) 和 [路线](README.md) 约定共享数学语义与行为契约，编译、执行、验证分离，保留 WebGL2 与 WebGPU 实现。[ADR-0081](../adr/0081-graphics-contracts.md) 仍是提案。未选定统一着色器编译器，未发布独立 Graphics 包。
- [收音机与 P2 Graphics Lab](../../apps/examples/studio-compare/README.md)：保留原 `index.html` WebGL2 双视图收音机，并新增 `lab.html`（[URE-0022](../development/ure-0022-graphics-lab.md)）实现 **CPU Float64 / Three.js r180 / Seven WebGL2 / Seven WebGPU** 四路同步对照、差异热力图、悬停四路像素探针、实时数值表与 `pnpm test:graphics-lab` 自动化采集。
- **P1（G001）**：[URE-0015](G001-ggx.md) 归档旧 GGX 反例，[0017](../development/ure-0017-lattice.md) 统一格点哈希，[0018](../development/ure-0018-taa-history.md) 隔离 TAA 历史，[0019](../development/ure-0019-ggx.md) 修正标准 GGX，[0020](../development/ure-0020-specular-aa.md) 几何法线 Specular AA，[0021](../development/ure-0021-specular-hdr-ref.md) 建立线性 HDR 多采样参考与硬件 GPU 计时。
- **P3（进行中）**：
  - [G002 / URE-0023](G002-fresnel.md)：建立 Schlick 菲涅耳契约，将 WebGPU 统一为具名精确五次多项式 `fresnelSchlick` / `fresnelSchlickRoughness`，Intel 双端 41,050 点最大误差 `2.78e-7`、端间 `5.96e-8`（1 ULP）。
  - [G003 / URE-0024](G003-smith.md)：归档旧可分离 Schlick-GGX 掠射崩塌（2,435×）与黄铜中角压暗（-30.8%）反例，将 WebGL2/WebGPU 直接光 PBR、清漆及 P2 Lab 参考同步升级至 Heitz 2014 高度相关 Smith GGX `visibilitySmithGGX`，Intel 双端 4,032 点相对误差 `1.84e-7`、端间 `1.67e-7`；P2 Lab 金属球对 Three.js 超 10 像素降 10 倍（`0.168% → 0.017%`），阶梯 PSNR `+1.19 dB`。
  - [G004 / G005 / URE-0025](G004-G005-brdf-lambert.md)：归档旧半金属 `kD = (1 - F) * (1 - metallic)` 黄铜偏绿反例（`brass-offpeak` 绿超红、损失 65.32% 红能量），验证 Lambert `1/π`、互易性与方向半球能量上界，并将双端直接光/解析 IBL/GI/地形及 P2 Lab 参考同步升级至 glTF 2.0 无色电介质 `fDiel` 混合；Intel 双端 48 通道相对误差 `2.42e-5`、端间 `3.32e-7`，P2 Lab 粗糙度阶梯对 Three.js 超 10 像素降 12.6 倍（`6.311% → 0.499%`，PSNR `37.25 → 43.08 dB`）。
- 不用显示通道差替代物理参考。整数哈希要求逐位一致，连续计算按误差预算验收。全图任一 RGB 通道差超过 10/255 的像素占比上限为 0.5%。不得用自动回退模拟双端成功。

## 接手复验

建议 Node 24、pnpm 10，使用 LF 换行。Windows PowerShell 若无法使用 pnpm.ps1，请使用 pnpm.cmd。仓库根目录依次运行：

```sh
git status -sb
git log -1 --oneline
pnpm install --frozen-lockfile
pnpm check:plan
pnpm verify
pnpm test:ggx --replay docs/graphics/evidence/G001-intel.json.gz
pnpm test:ggx --replay docs/graphics/evidence/G001-standard-intel.json.gz
pnpm test:fresnel --replay docs/graphics/evidence/G002-intel.json.gz
pnpm test:smith --replay docs/graphics/evidence/G003-legacy-intel.json.gz --legacy
pnpm test:smith --replay docs/graphics/evidence/G003-standard-intel.json.gz
pnpm test:brdf --replay docs/graphics/evidence/G004-legacy-intel.json.gz --legacy
pnpm test:brdf --replay docs/graphics/evidence/G004-standard-intel.json.gz
pnpm test:specular-hdr --replay docs/graphics/evidence/G001-hdr-intel.json
pnpm test:graphics-lab --replay docs/graphics/evidence/P2-lab-intel.json
```

真实硬件上依次执行 `pnpm test:lattice`、`pnpm test:ggx`、`pnpm test:fresnel`、`pnpm test:smith`、`pnpm test:brdf`、`pnpm test:specular-aa`、`pnpm test:specular-hdr`、`pnpm test:graphics-lab`、`pnpm test:parity` 和 `pnpm test:ride`。实测产物在 dist/graphics，长期证据在 docs/graphics/evidence。运行 `pnpm demo:lab` 可看四路 Graphics Lab。

## 给下一位 AI 的起始任务

先读 AGENTS.md、本文和 G004-G005-brdf-lambert.md，核对已存证据。P3 已完成 G002–G005，按目录顺序下一步推进 **G006（Linear ↔ sRGB）**：

1. 建立 IEC 61966-2-1 分段 sRGB 编解码契约、Float64 参考与双端无损读回，覆盖阈值 `0.0031308 / 0.04045` 两侧、往返误差与防重复编码检验。
2. 归档当前生产管线 `pow(1/2.2)` 近似与分段 sRGB 的实测差异（含 P2 Lab 灰阶 `encoding-greyscale` 的 `8/255` 暗部偏差），评估并统一双端输出/输入编码。
3. 随后继续 G007（法线矩阵）至 G010（白炉测试）。

不要改写原始归档或放宽阈值。移动端 URE-0009 仍需真机。按用户最新指示接续。
