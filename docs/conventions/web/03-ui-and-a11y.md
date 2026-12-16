---

layer: 规范
temporal: 约束未来
expires: Web 样式方案、Tailwind 写法或无障碍标准变化时
watch: ["**/components.json", "**/src/styles/**", "**/src/components/ui/**", "**/src/features/**/components/**", "**/src/app/**/*.tsx", "**/postcss.config.mjs"]
scope: web
rules: [UI-1, UI-2, UI-3, UI-4]
---

# Web 样式与无障碍

## 范围

管 Tailwind CSS v4、超长类名 `cn()` 分组换行、`components/ui/` 原语与无障碍规范。

## Tailwind `cn()` 分组换行正例

超长类名（超过 80 列或同时包含布局与视觉/交互态）必须用 `cn()` 按「布局定位 / 盒模型间距 / 视觉排版 / 交互与禁用态」分组换行：

```tsx
className={cn(
  'inline-flex items-center justify-center',
  'rounded-lg border px-4 py-2 text-sm font-semibold',
  'border-transparent bg-accent text-bg',
  'transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60',
  className,
)}
```

## 无障碍清单

- 每个输入控件必须绑定 `<label htmlFor="...">`，错误提示使用 `role="alert"`；自定义按钮与图标操作必须配可见文本或 `aria-label`。
- 禁止用 `<div onClick>` 代替 `<button>` 或 `<Link>`，保证键盘 `Tab` / `Enter` 可达。

## 硬约束

- **UI-1** 样式统一使用 Tailwind CSS v4 工具类与 `globals.css` 语义 `@theme` 变量；禁止用内联 `style` 代替常规布局。
- **UI-2** `components/ui/` 保持无业务语义，严禁 import `features/`；交互表单必须配 `label[htmlFor]` 与 `role="alert"` 错误播报。
- **UI-3** 超 80 列或跨职责的 Tailwind 类名必须使用 `cn()` 分组换行，禁止单行堆叠长类名字符串。
- **UI-4** `components/ui/` 采用 shadcn/ui + Tailwind CSS v4 + Radix UI + CVA 风格原语，严禁在 `apps/web` 中引入 `antd` 或 `@ant-design/*`（Ant Design 6 仅限存量 `frontend/`）。
