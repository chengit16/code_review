---

layer: 规范
temporal: 约束未来
expires: 命令、门禁或规则集合变化时
watch: ["package.json", ".husky/**", "turbo.json"]
scope: common
rules: [OPS-1, DOC-1, DOC-2, PROC-1, PROC-2, PROC-3, PROC-4]
---

# 运行与验证

## 范围

管 workspace 根命令入口、提交门禁与全量规则映射。

## 命令注册表

| 命令                   | 作用                                 |
| ---------------------- | ------------------------------------ |
| `pnpm setup`           | 生成 Prisma Client 与 OpenAPI client |
| `pnpm dev`             | Turbo TUI 并行启动 api + web         |
| `pnpm build`           | Turbo 按依赖顺序构建全仓             |
| `pnpm generate`        | 生成 `apps/api` Prisma Client        |
| `pnpm codegen`         | 生成 `apps/web` OpenAPI client       |
| `pnpm export:openapi`  | 离线导出 `apps/api` OpenAPI 3.1      |
| `pnpm sync:contract`   | 串联 `export:openapi → web codegen`  |
| `pnpm lint` / `format` | 全仓 Biome 检查 / 写回               |
| `pnpm typecheck`       | 全仓类型检查                         |
| `pnpm test`            | 全仓单元、架构守护与组件测试         |
| `pnpm test:db`         | 运行 `apps/api` 真实数据库集成测试   |
| `pnpm check`           | `lint + setup + typecheck + test`    |
| `pnpm check:watch`     | 检查变更是否命中规范 `watch:` 路径   |

## 规则 → 检查映射

| 规则                                                                                             | 检查方式                                         | 类型 |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------ | ---- |
| WF-1 / OPS-1                                                                                     | `.husky/commit-msg` + `.husky/pre-commit`        | 机检 |
| WF-2 / WF-3 / WF-4 / PROC-1 / PROC-2 / PROC-3 / PROC-4                                           | MR 模板与收口审查                                | 人工 |
| STY-1 / CMT-1 / CMT-2                                                                            | `architecture.spec.ts` + `boundaries.spec.ts`    | 机检 |
| STY-2 / CMT-3                                                                                    | PR Review                                        | 人工 |
| SEC-1 / SEC-2 / SEC-3                                                                            | `http-security.spec.ts` + `e2e/auth.spec.ts`     | 机检 |
| DOC-1 / DOC-2                                                                                    | `docs.spec.ts`                                   | 机检 |
| WS-1 / WS-2                                                                                      | `turbo.json` + `pnpm sync:contract`              | 机检 |
| ARC-1 / ARC-2 / ARC-3 / FE-1 / FE-2 / FE-3 / FE-4 / WAPI-1 / WAPI-4 / UI-1 / UI-2 / UI-4         | `architecture.spec.ts` + `boundaries.spec.ts`    | 机检 |
| ARC-4 / ARC-5 / FE-5 / WAPI-2 / WAPI-3 / UI-3 / COMP-1 / COMP-2 / COMP-3 / ERR-1 / ERR-2 / ERR-3 | PR Review + `note-form.spec.tsx`                 | 人工 |
| API-1 / API-2 / API-3 / API-4                                                                    | `e2e/app.spec.ts` + `pnpm export:openapi`        | 机检 |
| DAT-1 / DAT-2 / DAT-3 / DAT-4 / DAT-5                                                            | PR Review + `prisma migrate status`              | 人工 |
| DAT-6                                                                                            | `architecture.spec.ts` + `pnpm test:db`          | 机检 |
| ATEST-1 / ATEST-2 / ATEST-3 / WTEST-1 / WTEST-2 / WTEST-3                                        | `vitest` + `env-example.spec.ts` + `env.spec.ts` | 机检 |
| ARUN-1 / ARUN-2 / WRUN-1 / WRUN-2                                                                | `env.ts` + `env.spec.ts`                         | 机检 |

## 提交门禁与文档规则

- **OPS-1** `pre-commit` 只运行 `lint-staged`，不得执行 `typecheck` 与 `test`。
- **DOC-1** 规范保持固定结构，每篇含完整 frontmatter（含 `watch:`），全局规则 ID 唯一且全部登记在本表。
- **DOC-2** 规范正文不得出现"建议 / 尽量 / 最好 / 酌情"。
- **PROC-1** 未执行即未验证。
- **PROC-2** 范围外不动；删除、移动、git 历史操作与推送必须有当次明确指令。
- **PROC-3** 不放宽断言、不删测试、不改 lint 配置来换绿。
- **PROC-4** 不编造命令、版本、路径或测试结果。
