# DAYU.AI 商城

pnpm Monorepo，包含商城前台及其管理后台、共用组件和 NestJS、Prisma、PostgreSQL 店铺 API。上游采购使用 [12 个签名接口](接口文档.md)，默认基址为 https://dayuai.shop。

前台和后台通过 react-i18next 共用中英文词库。右上角切换语言会保存浏览器偏好，首次访问默认中文。切换语言时 URL 保持原样，已有的 `/zh` 和 `/en` 链接会自动去掉前缀。现有接口只返回原始分类名和商品名，目录内容按服务端原文显示。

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
```

前台开发地址为 `http://127.0.0.1:5173/`，后台为 `http://127.0.0.1:5173/admin/`。Vite 将 `/api/v1` 转发到本地 NestJS 服务，启动步骤见下方联调说明。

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
pnpm.cmd install --frozen-lockfile --ignore-scripts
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

当前实现的范围为默认规格商品、模拟收款、采购状态核对和文本交付。沙箱采购仅允许本机模拟上游，且沙箱模式在生产环境不可启动。

启动 `pnpm dev` 后，在 `http://localhost:5173/admin/` 打开后台。商品页可同步、改价、上下架并查看操作记录，订单页可按状态和订单或交易编号核对，余额页可查看签名账号余额。后台密钥只在浏览器当前页面的内存中使用。采购扣款金额取上游下单响应，超时或历史数据没有该金额时，按采购请求号或上游单号人工核对。

用独立的沙箱数据库、模拟上游和沙箱 API 进行端到端验收。脚本会修改模拟商品的价格和上架状态，并写入测试订单。

```sh
node --env-file=apps/api/.env apps/api/test/sandbox-flow.cjs
```

`GET /api/v1/health` 可用于检查 API 和数据库是否就绪。

### 非沙箱账户与后台配置

- 配置 `SHOP_PUBLIC_URL` 为店铺的 HTTPS 地址，配置 `SHOP_EMAIL_FROM` 为 [Resend 已验证域名](https://resend.com/docs/dashboard/domains/introduction) 下的发件地址，并向 API 注入 `RESEND_API_KEY`。生产登录要求已验证邮箱，存量用户可在登录页申请验证邮件。密码重置链接有效期为 30 分钟，成功重置后旧会话失效。准备就绪后设置 `SHOP_OPEN_REGISTRATION=1`。
- 配置 `SHOP_OPERATORS` 为以运营人员名称为键的 JSON 对象。每人使用独立的 64 位十六进制密钥，可用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成。生产后台只接受实名配置的运营密钥。密钥轮换通过更新部署环境并重启 API 生效。商品同步和更新会记录到该运营人名下。
- 默认生产 API 监听 `127.0.0.1`。同机反向代理需覆盖 `X-Forwarded-For` 为访问方 IP，以便认证接口按客户端限流。迁移前备份数据库，迁移后核对 `/api/v1/health`。用上游账号的余额和商品目录接口先做只读验收。

本地如需在端到端测试中加入邮件流程，给沙箱 API 和测试脚本设置相同的 `SANDBOX_MAIL_OUTBOX`（独立的临时文件），并给 API 配置测试用的 `SHOP_PUBLIC_URL=https://example.test`、`SHOP_EMAIL_FROM=shop@example.test` 和 `RESEND_API_KEY=test-fixture`。在 `apps/api` 目录用 `node --env-file=.env --require ./test/mail-outbox.cjs dist/main.js` 启动 API。使用新建的测试数据库和临时收件文件，验收完成后清理。

真实收款和真实采购在生产支付适配器接入前处于关闭状态。
