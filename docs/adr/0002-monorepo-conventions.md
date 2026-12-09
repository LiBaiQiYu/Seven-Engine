# ADR-0002: Monorepo 工程结构、包命名空间与依赖边界规范

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related Docs:** [URE-TD-001 §2, §3.2, §4, §25](../architecture/URE-TD-001.md)

## Context

URE 采用 pnpm Workspaces Monorepo 组织多个引擎子系统。在 M0 阶段需要明确包命名空间、TypeScript Strict 配置、模块依赖方向校验机制以及渐进建包原则，确保后续 M1–M7 演进时不会出现循环依赖、类型绕过或平台 API 向上泄漏。

## Decision

### 1. 包命名空间

- 所有引擎内部包统一使用 **`@ure/*`** 命名空间（例如 `@ure/math`、`@ure/core`、后续 `@ure/scene`、`@ure/renderer-core`、`@ure/renderer-webgl2` 等）。
- Workspace 内部依赖使用 `workspace:*` 协议声明。

### 2. 渐进建包原则

- M0 仅创建当前里程碑实际交付的包：`packages/math`（`@ure/math`）与 `packages/core`（`@ure/core`），以及根工程配置与测试基础设施（`tests/integration`、`tests/performance`）。
- 禁止提前创建无实质实现的空包目录。

### 3. TypeScript Strict 与代码规范

- 根配置启用 TypeScript Strict 全套严格检查：`strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride`、`noFallthroughCasesInSwitch`、`verbatimModuleSyntax`、`isolatedModules`。
- 使用 TypeScript Project References 管理包间增量构建与类型边界。
- 使用 ESLint Flat Config（`eslint.config.js`）+ `typescript-eslint` + Prettier，禁止隐式或显式 `any` 绕过类型系统。

### 4. 单向依赖规则强制化

- 在 ESLint / 依赖检查脚本中显式编码包依赖矩阵：
  - `@ure/math`：允许依赖 `[]`（零内部/外部运行时依赖）。
  - `@ure/core`：允许依赖 `[]`（或仅纯无平台副作用工具；M0 阶段保持零第三方运行时依赖，不依赖浏览器 DOM/WebGL2 全局类型作为公共 API 契约）。
- 严禁循环依赖；严禁包间跨过公共出口（`src/index.ts`）深路径导入内部文件。
- 严禁通过模块级可变全局单例共享引擎状态，所有系统状态归属具体 `Engine` 实例并通过 `EngineContext` 显式注入。

## Consequences

### Positive

- 清晰的公共包边界与强类型契约，从 M0 起杜绝循环依赖和隐式耦合。
- Project References + pnpm Workspaces 保证后续模块增多时仍具备快速增量编译与独立测试能力。

### Trade-offs & Risks

- `exactOptionalPropertyTypes` 与 `noUncheckedIndexedAccess` 会略微增加前期类型声明严谨度要求。
- **缓解措施**：统一在公共接口中显式标注 `T | undefined` 或使用边界安全工具，不采用 `any` 或随意 `!` 规避检查。

## Alternatives Considered

- **使用 `@seven/*` 命名空间**：与仓库本地文件夹名称一致，但与项目正式名称 Universal Realtime Engine（URE）及文档标识 `URE-TD-001` 不一致，故优先采用 `@ure/*`。
- **首日创建 URE-TD-001 §4 列出的全部空包**：违反 §4“不要为了目录完整而提前创建没有实际内容的抽象模块”原则，增加维护噪音。
