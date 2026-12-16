---

status: accepted
date: 2026-12-16
supersedes: null
superseded-by: null
---

# ADR-000003 PostgreSQL 物理 Schema 隔离（public vs v2）

## 背景

存量 Python 服务维护 PostgreSQL `public` schema 下 84 张业务表、20 个触发器及 25 个自定义函数（Schema v59–v69）。若直接由 `apps/api` 的 Prisma 7 接管 `public` schema，会导致迁移历史冲突与隐式触发器行为不可控。

## 选项

| 选项                                | 优点                                          | 缺点                                     |
| ----------------------------------- | --------------------------------------------- | ---------------------------------------- |
| A. Prisma 直接接管 `public`         | 单 Schema                                     | 极易破坏既有触发器与线上迁移兼容         |
| B. 独立物理库                       | 完全物理隔离                                  | 运维翻倍，无法用视图或同库查询做只读联查 |
| C. 同库双 Schema（`public` / `v2`） | 零侵入旧表、同实例低运维、Prisma 迁移完全独立 | 跨 Schema 读写需显式边界约束             |

## 决定

选 C。`public` schema 继续由存量 Python 独占维护；`apps/api` 通过 `DATABASE_URL?schema=v2` 与 `DATABASE_SCHEMA=v2`（注入 `@prisma/adapter-pg`）独占 `v2` schema。禁止两边同时写入对方 Schema 的表；跨区读取优先经内部 HTTP API 或显式声明的只读视图。

## 后果

### 正面

- 现有生产库升级平滑，新老服务可共享同一 PostgreSQL 16 实例。
- Prisma 迁移链干净可回放，不受历史 SQLite→PG 遗留函数干扰。

### 负面 / 代价

- 跨域聚合查询无法直接在 Prisma 模型间建外键，需在应用层组合。

### 回滚

在测试或生产库执行 `DROP SCHEMA v2 CASCADE` 即可彻底清理新架构数据，不影响 `public` 业务数据。
