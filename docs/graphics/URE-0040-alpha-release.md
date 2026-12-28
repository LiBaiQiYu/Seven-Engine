# URE-0040 · `@seven-engine/graphics@0.1.0-alpha.1` 自包含发布包验收证据

### URE-0040 · 单包自包含产物、干净房间消费者与 `main` 合流

- 日期：2026-12-28
- 分支：`dev-7w`（起点 `106993f`）→ 快进合入 `main` 并打标签 `v0.1.0-alpha.1`
- 关联决策：[ADR-0141](../adr/0141-graphics-alpha-single-package-distribution.md)、[ADR-0140](../adr/0140-governance-convergence-and-tier0.md)
- 验证硬件：Windows 11 / Chrome Headless / NVIDIA GeForce RTX 4080（其他厂商与移动端见 [device-coverage-matrix.md](../development/device-coverage-matrix.md)）
- 回退方案：保持 `packages/graphics/package.json` 为 `private: true`，回退新增打包脚本与 CI 步骤即可，不影响 monorepo 内部消费。

#### 1. 产物清单与体积实测（`pnpm pack:graphics`）

- Tarball：`dist/npm/seven-engine-graphics-0.1.0-alpha.1.tgz`（对外发布包名 **`@seven-engine/graphics`**，源码工作区保持 `@ure/graphics` `private: true`）
- 重写后 `.d.ts` 声明闭包：**`198` 个文件**（零 `@ure/*` 引用，零 `sourceMappingURL` 残留）
- 发布清单检查：`version === "0.1.0-alpha.1"`、无 `private: true`、`dependencies` 为空、无 `workspace:` 字样、`license === "Apache-2.0"`，附 `LICENSE`、`NOTICE`、`README.md`、`CHANGELOG.md`。

| 类型 | 入口 / 文件                      | 原始字节 (`B`) | gzip-9 (`B`) |
| :--- | :------------------------------- | -------------: | -----------: |
| ESM  | `dist/index.js`                  |         27,695 |        8,475 |
| ESM  | `dist/webgl2.js`                 |          1,053 |          541 |
| ESM  | `dist/webgpu.js`                 |            921 |          487 |
| ESM  | `dist/ibl.js`                    |         10,000 |        3,271 |
| ESM  | `dist/textures.js`               |         30,605 |        8,937 |
| ESM  | `dist/advanced.js`               |      1,089,179 |      291,544 |
| CDN  | `seven-graphics.min.js`          |        313,508 |       80,963 |
| CDN  | `seven-graphics-webgl2.min.js`   |        164,945 |       41,852 |
| CDN  | `seven-graphics-webgpu.min.js`   |        176,827 |       45,543 |
| CDN  | `seven-graphics-ibl.min.js`      |         36,103 |       11,024 |
| CDN  | `seven-graphics-textures.min.js` |         47,614 |       13,941 |

> 注：与 P11 初期基线（`dual 50.2 KB`）相比，体积增长源自后续合入的材质扩展、CSM/水体、GLB 资源构建与 PBR 管线能力；核心单文件与共享 chunk 仍保持零三方依赖与后端隔离。

#### 2. 六条出口标准验收结果

|  #  | 出口标准              | 验证方式                                                                                             | 实测结果                                                                                                | 结论 |
| :-: | :-------------------- | :--------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ | :--: |
|  1  | 产物形态拍板          | [ADR-0141](../adr/0141-graphics-alpha-single-package-distribution.md)                                | 单包自包含（8 个内部包继续 `private: true`），6 个 ESM 子路径 + 5 个 `./cdn/*` 单文件                   | 通过 |
|  2  | 零 `workspace:*` 产物 | `tools/test-graphics-pack.mjs` 读取安装后的 `package.json`                                           | 无 `workspace:`、`dependencies` 为空、无 `private: true`                                                | 通过 |
|  3  | 干净房间消费者测试    | `os.tmpdir()` 空目录离线 `npm install` tarball + 接入 `.github/workflows/engine-checks.yml` CI       | `Clean-room pack check PASSED`（`gl2 chunks=8`, `gpu chunks=8`，互不泄漏）                              | 通过 |
|  4  | Node ESM & 严格类型   | 纯 `node consumer.mjs` + `tsc --strict --skipLibCheck false`（`NodeNext` 与 `Bundler` 双模式）       | 6 子路径 + CDN 全部原生加载、跨子路径 `Vector3`/`Matrix4` 同身份、双模式类型检查 0 错误                 | 通过 |
|  5  | 版本与溯源            | `packages/graphics/package.json`、`CHANGELOG.md`、`packages/graphics/CHANGELOG.md`、`v0.1.0-alpha.1` | 已明确 alpha 破坏性变更警示并直链 [device-coverage-matrix.md](../development/device-coverage-matrix.md) | 通过 |
|  6  | 发布基线合回 `main`   | `git merge --ff-only dev-7w` + `git tag -a v0.1.0-alpha.1` + 推送                                    | Fast-forward 合入 `main` 并打标签 `v0.1.0-alpha.1` 推送至 `origin`                                      | 通过 |

#### 3. 真实浏览器干净房间冒烟（RTX 4080，零 Vite / 零 alias）

直接以 Node 静态 HTTP 服务挂载 `dist/npm/seven-engine-graphics/`，在无头 Chrome 启动：

| 入口                              | 请求后端 | 实际后端 | 画布宽 | 采样颜色数 (`unique`) | 控制台 / WebGPU 校验错误 |
| :-------------------------------- | :------- | :------- | -----: | --------------------: | :----------------------- |
| `/dist/cdn/seven-graphics.min.js` | `webgl2` | `webgl2` |    640 |                   243 | `[]`                     |
| `/dist/cdn/seven-graphics.min.js` | `webgpu` | `webgpu` |    640 |                   243 | `[]`                     |
| `/dist/index.js`                  | `auto`   | `webgpu` |    640 |                   243 | `[]`                     |

#### 4. 手动公网发布说明（本次未执行 `npm publish`）

无公网 npm token，本次仅完成本地打包、干净房间验收、CI 接入、`main` 合流与 `v0.1.0-alpha.1` 标签。后续由维护者在具备权限的终端手动发布：

```bash
pnpm pack:graphics
npm publish ./dist/npm/seven-engine-graphics-0.1.0-alpha.1.tgz --tag alpha --access public
```
