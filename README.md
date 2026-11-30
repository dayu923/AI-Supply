# DAYU.AI 商城

pnpm Monorepo，包含商城前台、管理端框架、共用组件和 NestJS、Prisma、PostgreSQL 店铺 API。上游采购使用 [12 个签名接口](接口文档.md)，默认基址为 https://dayuai.shop。

前台和后台右上角可切换中文 / English，选择保存在浏览器本地，并在两端共用。现有接口只返回原始分类名和商品名，目录内容按服务端原文显示。

首页提供分类、商品搜索和详情，帮助中心展示教程和视频。目录、账户、报价和订单通过同源店铺 API 提供。前台用 Framer Motion 处理过渡，并尊重系统的“减少动态效果”设置。

## 设计文档

- [NestJS 后端实施方案](docs/backend-plan.md)
- [自有 API 设计](docs/api-design.md)
- [PostgreSQL 与 Prisma 数据设计](docs/database-design.md)
- [架构与部署边界](docs/architecture.md)

## 本地运行

需要 Node.js 22 与 pnpm 11。

```bash
pnpm install
pnpm dev
pnpm dev:admin
```

前台开发地址为 `http://127.0.0.1:5173/`，后台为 `http://127.0.0.1:5174/admin/`。Vite 将 `/api/v1` 转发到本地 NestJS 服务，启动步骤见下方联调说明。

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

新版上线时，前台、管理端与自有 `/api/v1` 通过同一个 HTTPS 入口提供。现有根站入口无法配置时，可使用同域名下独立的 `shop.dayuai.shop`，部署步骤和前置条件见 [后端方案](docs/backend-plan.md#域名与部署)。

## 店铺后端本地联调

`apps/api` 使用 NestJS、Prisma 和 PostgreSQL。前台请求同源 `/api/v1`，Vite 开发代理转发到 `127.0.0.1:3000`。应用默认上游仍为 `https://dayuai.shop`，服务端只调用 [签名接口契约](接口文档.md)。

准备本地 PostgreSQL 数据库并安装工作区依赖。将 `apps/api/.env.example` 复制为 `apps/api/.env`，填入 `DATABASE_URL`。本地模拟收款使用 `SHOP_SANDBOX=1`，本地模拟采购使用 `PROCUREMENT_ENABLED=1` 和 `MALL_API_BASE=http://127.0.0.1:3090`。为模拟货源填写占位 `MALL_APP_ID` 和 `MALL_APP_KEY`。设置演示用 `SHOP_CURRENCY`，例如 `CNY`，并填入仅本地使用的 `ADMIN_KEY`、`PAYMENT_WEBHOOK_KEY` 和 64 位十六进制 `DELIVERY_KEY`。可用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成独立密钥。

从仓库根目录分别运行模拟货源、数据库迁移、API 和前台。

```powershell
pnpm.cmd install --frozen-lockfile
node apps/api/scripts/mock-upstream.cjs
```

```powershell
pnpm.cmd --filter @dayu/api db:deploy
pnpm.cmd --filter @dayu/api build
pnpm.cmd --filter @dayu/api start
```

```powershell
pnpm.cmd --filter @dayu/web dev --configLoader runner
```

把 `$adminKey` 设置为本地 `ADMIN_KEY` 后同步并发布演示商品。实站同步导入默认为未发布。当前仅发布可用默认规格购买、无需额外下单字段的商品，零售定价和上游成本须采用相同结算币种。

```powershell
$api = 'http://127.0.0.1:3000/api/v1'
$headers = @{ 'X-Admin-Key' = $adminKey }
Invoke-RestMethod -Method Post -Uri "$api/admin/catalog/sync" -Headers $headers
Invoke-RestMethod -Method Patch -Uri "$api/admin/products/1" -Headers $headers -ContentType 'application/json' -Body '{"price":"3.00","published":true}'
```

通过本地前台注册、登录、报价和创建订单，在「我的订单」中创建支付单。从仓库根目录使用后台脚本模拟到账，其中金额和币种以订单显示为准。相同参考号和参数可重复执行以检验事件幂等。随后在订单页查看交付。后台可用 `GET /api/v1/admin/orders?reference=…` 按零售单号、支付单号、支付参考号、采购请求号或上游单号核对。

```powershell
node --env-file=apps/api/.env apps/api/scripts/settle-sandbox.cjs PAYMENT_ID 3.00 CNY demo-001
```

当前实现的范围为默认规格商品、模拟收款、采购状态核对和文本交付。生产接入仍需确定支付服务商和币种，实现真实收退款回调、邮件验证与重置、运营账号和审计。多规格、动态字段、预选卡、预订和拼团待后续接入。沙箱采购仅允许本机模拟上游，且沙箱模式在生产环境不可启动。

登录后会回到原商品并保留数量，确认报价后进入该笔订单详情。要在非沙箱环境开放注册和待付款订单，可明确设置 `SHOP_OPEN_REGISTRATION=1`。此开关允许邮箱密码注册，邮箱所有权验证仍待接入。真实收款和采购在生产支付适配器接入前处于关闭状态。
