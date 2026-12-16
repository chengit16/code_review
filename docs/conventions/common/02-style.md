---

layer: 规范
temporal: 约束未来
expires: 命名、注释或文案规则变化时
watch: ["**/src/**"]
scope: common
rules: [STY-1, STY-2, CMT-1, CMT-2, CMT-3]
---

# 风格、注释与文案

## 范围

管全仓文件与组件命名矩阵、标识符、注释白名单与去 AI 味文案规则。

## 文件与组件命名矩阵

| 端   | 类别           | 命名约定                                       | 示例                            |
| ---- | -------------- | ---------------------------------------------- | ------------------------------- |
| 通用 | 目录与源码文件 | 全 `kebab-case`                                | `note-form.tsx`                 |
| API  | 控制器/服务    | `<资源>.controller.ts` / `.service.ts`         | `note.controller.ts`            |
| API  | 领域构件       | `<资源>.entity.ts` / `<值>.vo.ts`              | `note.entity.ts`、`email.vo.ts` |
| API  | 仓储与映射     | `<资源>.repository.ts` / `.mapper.ts`          | `note.prisma.repository.ts`     |
| API  | 请求/响应 DTO  | `<动作>-<资源>.dto.ts`                         | `create-note.dto.ts`            |
| Web  | 组件与 Props   | `<组件>.tsx`，类型 `<Comp>Props`               | `NoteFormProps`                 |
| Web  | Hook 与事件    | `use-<用途>.ts`，外部 `onXxx`/内部 `handleXxx` | `use-debounce.ts`               |
| Web  | 契约访问       | `api/queries.ts` 与 `api/mutations.ts`         | `features/note/api/queries.ts`  |

## 硬约束

- **STY-1** 源码文件名统一全 `kebab-case`（测试文件统一 `*.spec.ts` / `*.spec.tsx`）。
- **STY-2** 类型与组件用 `PascalCase`，变量与函数用 `camelCase`，常量用 `UPPER_SNAKE`，布尔量以 `is/has/can` 开头，超 3 个参数改为命名对象参数。
- **CMT-1** 业务源码注释禁止出现模板/正则替换残留符号（`$1`、`$2`、`$&` 等）。
- **CMT-2** 业务源码注释禁止出现 `file://`、Markdown 链接 `[...](...)`、以及硬编码的本机或源码文件路径。
- **CMT-3** 默认零注释，只允许写不变量原因、工程避坑、协议引用与公开边界；错误提示遵循「发生了什么 + 下一步怎么做」，禁客服腔 AI 文案。

## AI 味反例 vs 工程师正例

| 维度       | 反例（禁止）                                    | 正例（采用）                                      |
| ---------- | ----------------------------------------------- | ------------------------------------------------- |
| 注释复述   | `// 获取用户列表并检查是否为空`                 | 零注释（函数名 `listUsers` 已自明）               |
| 废话 JSDoc | `@param id 笔记 ID  @returns 返回笔记`          | 仅写边界：`/** 软删除：读路径立即不可见 */`       |
| 错误提示   | `抱歉，出了一点小问题，请稍后重试哦`            | `邮箱已注册，请直接登录或更换邮箱`                |
| UI 文案    | `点击这里优雅地开启您的创作之旅` / `暂无内容呢` | 按钮 `新建笔记` / 空态 `还没有笔记。`             |
| 函数签名   | `create(a, b, c, d, e)`                         | `create(input: { title: string; body?: string })` |

## 验证

```bash
pnpm test
```
