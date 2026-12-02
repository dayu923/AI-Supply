# 架构设计

目标架构与实施顺序见 [NestJS 后端方案](backend-plan.md)。上游接入以 [12 个签名接口](../接口文档.md) 为准。

```text
客户浏览器 ── HTTPS ── 自有店铺的静态前台和 /api/v1
                         │
                         ├── NestJS HTTP 服务 ── PostgreSQL / Prisma
                         │                           │
                         ├── 支付服务商 ── 回调 ───────┤
                         │                           │
                         └── NestJS Worker ── dayuai.shop/shared/*
```

- `apps/web`：React、Vite、React Router、TanStack Query、Axios 和 Zustand。目标是接入本店 API，提供目录、账户、结账、查单、交付与帮助中心。
- `apps/web/src/admin`：商城内的管理后台，入口为 `/admin`。接入本店后台 API 后提供商品、价格、订单、采购异常与退款处理。
- `apps/api`：计划新增的 NestJS 应用，提供 HTTP 和 Worker 入口，负责业务模块、签名和外部支付适配。
- `packages/ui`：现有共用组件与主题。
- 当前前端仍有旧站点的客户端、Vite 代理和测试。它们描述迁移前的现状，下一阶段按页面替换；NestJS 方案尚未实施。

上游基址继续使用 `https://dayuai.shop`。如现有站点入口不能配置，在同一已购买域名下使用自有子域名 `shop.dayuai.shop` 提供新版服务。浏览器只访问本店入口，上游鉴权在 NestJS 内完成。
