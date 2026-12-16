---

layer: 规范
temporal: 约束未来
expires: <什么变化时本篇失效>
scope: api
rules: [ARC-1]
---

# <主题>

## 范围

管什么；不管什么（指向管它的那篇）。

## 规则

- **ARC-1** 必须 <祈使句>。
  反例：<错误写法>
  正例：<正确写法>

## 验证

```bash
pnpm test src/__tests__/architecture.spec.ts
```
