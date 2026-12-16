---

layer: 规范
temporal: 约束未来
expires: 研发流程、PRD 闭环或规范演进机制变化时
watch: ["AGENTS.md", ".gitlab/**", "docs/decisions/**", "docs/prd/**"]
scope: common
rules: [WF-1, WF-2, WF-3, WF-4]
---

# 工作流与规范演进

## 范围

管任务分级、PRD 需求闭环、缺陷回归与规范演进机制。不管具体命令（见 `common/04-operations.md`）。

## 硬约束

- **WF-1** 提交信息遵循 Conventional Commits（header ≤ 72 字符）；L2/L3 变更必须先列影响面与回滚路径再实施。
- **WF-2** 产品需求通过 `prd-delivery` 写入 `docs/prd/` 并带编号验收用例（`AC-1`）；实现测试必须绑定对应 AC。
- **WF-3** 代码变更命中规范 `watch:` 路径或被纠正写法时，收口必须提示审查规范；经确认后通过 `rules-update` 同步 ADR、规范与机检，严禁静默改规范过检查。
- **WF-4** 修复缺陷必须先编写可稳定复现问题的失败测试，再做最小化修复并跑通全量回归；严禁跳过测试直接猜改。

## 提交前自检清单

1. 运行 `pnpm check` 全绿，且未放宽断言或绕过 lint。
2. 运行 `pnpm check:watch`，确认命中规范是否需要同步更新。
3. 业务源码无 `$1`/`$&`、`file://`、Markdown 链接与硬编码本机路径注释。
4. 跨端接口变更已在 `workspace` 下执行 `pnpm sync:contract`。

## 验证

```bash
pnpm check && pnpm check:watch
```
