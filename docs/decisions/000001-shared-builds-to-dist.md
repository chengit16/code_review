---

status: accepted
date: 2026-11-20
supersedes: null
superseded-by: null
---

# ADR-000001 共享包构建到 dist 而不是源码直连

## 背景

apps/api 用 tsc 构建，apps/web 用 Next 打包器，两者对 packages/shared
的消费方式不同。可以让 shared 只导出源码（配合 transpilePackages），
也可以先构建到 dist 再消费。

## 选项

| 选项                            | 优点               | 缺点                         |
| ------------------------------- | ------------------ | ---------------------------- |
| A. 维持现状（共享代码放 api）   | 零配置             | web 无法复用类型             |
| B. 源码直连 + transpilePackages | 改动即时生效       | 两端编译选项耦合，类型边界松 |
| C. tsc 构建到 dist              | 边界清晰，两端一致 | 需要先构建 shared            |

## 决定

选 C。shared 产出 dist 与 d.ts，turbo 的 build / typecheck / dev
通过 ^build 先构建依赖，边界稳定。

## 后果

### 正面

- 两端消费同一份编译产物与类型；
- 新增依赖时只需在 shared 声明。

### 负面 / 代价

- 首次 dev 前必须构建 shared（由 turbo 保证）；
- 修改 shared 需要重新构建才能被两端看到。

### 回滚

改为 exports 指向 src 并在 web 配置 transpilePackages，
同时移除 turbo 的 ^build 依赖。
