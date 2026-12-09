# DAYU.AI 商城

pnpm Monorepo，包含商城前台及其管理后台、共用组件和 NestJS、Prisma、PostgreSQL 店铺 API。上游采购使用 [12 个签名接口](接口文档.md)，默认基址为 https://dayuai.shop。

前台和后台通过 react-i18next 共用中英文词库。右上角切换语言会保存浏览器偏好，首次访问默认中文。切换语言时 URL 保持原样，已有的 `/zh` 和 `/en` 链接会自动去掉前缀。现有接口只返回原始分类名和商品名，目录内容按服务端原文显示。

首页提供分类、商品搜索和详情，帮助中心展示教程和视频。目录、账户、报价和订单通过同源店铺 API 提供。前台用 Framer Motion 处理过渡，并尊重系统的“减少动态效果”设置。

## 设计文档

- [NestJS 后端实施方案](docs/backend-plan.md)
- [自有 API 设计](docs/api-design.md)
- [PostgreSQL 与 Prisma 数据设计](docs/database-design.md)
- [架构与部署边界](docs/architecture.md)
- [一级代理与客户定价](docs/single-level-agent-plan.md)
- [账户中心、邀请报价与结算](docs/account-channel-settlement.md)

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

准备本地 PostgreSQL 数据库并安装工作区依赖。将 `apps/api/.env.example` 复制为 `apps/api/.env`，填入 `DATABASE_URL`。本地模拟收款使用 `SHOP_SANDBOX=1`，本地模拟采购使用 `PROCUREMENT_ENABLED=1` 和 `MALL_API_BASE=http://127.0.0.1:3090`。为模拟货源填写占位 `MALL_APP_ID` 和 `MALL_APP_KEY`。设置演示用 `SHOP_CURRENCY`，例如 `CNY`，并填入本地测试用的 `PAYMENT_WEBHOOK_KEY` 和 64 位十六进制 `DELIVERY_KEY`。可用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成独立密钥。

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

在 `apps/api/.env` 中设置唯一顶级管理员的登录邮箱，然后重启 API。该账号须已验证邮箱、未归属任何代理，且自身不是代理。

```dotenv
SUPER_ADMIN_EMAIL=admin@example.com
```

留空时没有顶级管理员。已有顶级管理员也须配置邮箱才能继续使用管理权限。更换配置并重启后，旧账号的已有会话也会失去管理权限。 更换前请结清旧管理员已认领的提现，处理中提现仍绑定原经办人。

本地无邮件的沙箱可用测试收件箱完成邮箱验证。端到端脚本会在隔离沙箱数据库准备已验证的测试管理员。以管理员登录商城后点「后台管理」，同步并发布演示商品。现有商品更新接口为 `POST /api/v1/admin/products/:id`。新导入商品默认未发布，零售定价与上游成本须采用相同结算币种。

通过本地前台注册、登录、报价和创建订单，在「我的订单」中创建支付单。从仓库根目录使用后台脚本模拟到账，其中金额和币种以订单显示为准。相同参考号和参数可重复执行以检验事件幂等。随后在订单页查看交付。后台可用 `GET /api/v1/admin/orders?reference=…` 按零售单号、支付单号、支付参考号、采购请求号或上游单号核对。

```powershell
node --env-file=apps/api/.env apps/api/scripts/settle-sandbox.cjs PAYMENT_ID 3.00 CNY demo-001
```

本地模拟收款、采购状态核对和文本交付使用上述流程。模拟或支付宝沙箱付款只允许连接本机模拟上游。

启动 `pnpm dev` 后，在 `http://localhost:5173/admin/` 打开后台。商品页可同步、改价、上下架并查看操作记录，订单页可按状态和订单或交易编号核对，余额页可查看签名账号余额。后台复用商城登录会话，可按邮箱查询并启用、停用一级代理。采购扣款金额取上游下单响应，超时或历史数据没有该金额时，按采购请求号或上游单号人工核对。

用独立的沙箱数据库、模拟上游和沙箱 API 进行端到端验收。脚本会修改模拟商品的价格和上架状态，并写入测试订单。

```sh
node --env-file=apps/api/.env apps/api/test/sandbox-flow.cjs
```

也可以运行 `DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5432/TEST_DB pnpm test:e2e`。命令在本地测试库为交易、结算和支付宝三套回归分别建立隔离 schema，应用迁移，并启动模拟货源与 API。支付宝回归使用临时 RSA 密钥验证收银台签名、通知验签和服务端查单，不向支付宝网关发请求。完成后清理进程及测试 schema。GitHub Actions 使用同一命令。

`GET /api/v1/health` 可用于检查 API 和数据库是否就绪。

### 非沙箱账户与后台配置

- 配置 `SHOP_PUBLIC_URL` 为店铺的 HTTPS 地址，配置 `SHOP_EMAIL_FROM` 为 [Resend 已验证域名](https://resend.com/docs/dashboard/domains/introduction) 下的发件地址，并向 API 注入 `RESEND_API_KEY`。生产登录要求已验证邮箱，存量用户可在登录页申请验证邮件。密码重置链接有效期为 30 分钟，成功重置后旧会话失效。准备就绪后设置 `SHOP_OPEN_REGISTRATION=1`。
- 后台 API 由顶级管理员会话授权。生产的 Cookie 写请求校验 `Origin` 与 `SHOP_PUBLIC_URL` 的站点来源一致。启用代理前先核实首位顶级管理员可登录并操作后台。
- 默认生产 API 监听 `127.0.0.1`。同机反向代理需覆盖 `X-Forwarded-For` 为访问方 IP，以便认证接口按客户端限流。迁移前备份数据库，迁移后核对 `/api/v1/health`。用上游账号的余额和商品目录接口先做只读验收。

本地如需在端到端测试中加入邮件流程，给沙箱 API 和测试脚本设置相同的 `SANDBOX_MAIL_OUTBOX`（独立的临时文件），并给 API 配置测试用的 `SHOP_PUBLIC_URL=https://example.test`、`SHOP_EMAIL_FROM=shop@example.test` 和 `RESEND_API_KEY=test-fixture`。在 `apps/api` 目录用 `node --env-file=.env --require ./test/mail-outbox.cjs dist/main.js` 启动 API。使用新建的测试数据库和临时收件文件，验收完成后清理。

一级代理场景与执行记录见[测试验证文档](docs/single-level-agent-test-plan.md)。没有可用的收款渠道时，前台仍可展示商品和价格，API 仅允许核对已有订单的幂等提交。

目录同步保留响应里缺失的已上架商品。运营确认货源已移除后可以直接下架，后台下架无需实时询价。相同 ID 明确换成新货源时仍会自动下架待核对。

### 支付宝网站支付

1. 在支付宝开放平台创建应用并签约 [电脑网站支付](https://opendocs.alipay.com/open/028r8t?scene=22)，按 RSA2 公钥模式上传应用公钥。在后端配置 `ALIPAY_APP_ID`、签约商户的 `ALIPAY_SELLER_ID`（支付宝 PID）、应用私钥 `ALIPAY_PRIVATE_KEY` 和支付宝公钥 `ALIPAY_PUBLIC_KEY`。密钥通过部署环境注入，可使用 PEM 或 Base64 正文。
2. 设置 `SHOP_CURRENCY=CNY`、`SHOP_SANDBOX=0` 和实际公网 HTTPS `SHOP_PUBLIC_URL`。用支付宝沙箱凭据联调时，设置 `ALIPAY_ENV=sandbox` 并在非生产 API 中测试。正式接入使用独立的生产凭据、`ALIPAY_ENV=production` 和 `NODE_ENV=production`。留空 `ALIPAY_ENV` 会关闭支付宝。
3. 备份并执行 `pnpm --filter @dayu/api db:deploy`，构建并重启 API 和前台。公网入口将 `POST /api/v1/webhooks/payments/alipay` 转发给 API，并允许支付宝提交表单。网站异步通知地址和订单返回地址由后端基于 `SHOP_PUBLIC_URL` 生成。
4. 先通过 Verify 工作流。生产验收期间仅让测试账号访问商城，并保持支付宝通知地址公网可达。设置 `PROCUREMENT_ENABLED=0`，用一笔小额订单从商城进入支付宝收银台，核对异步通知、商户流水、原订单金额、站内状态与佣金。从订单后台执行「支付宝查单」，核对交易结果与站内订单一致。
5. 暂停该订单履约，在支付宝商户后台原路退款，以退款请求号登记并核对订单、退款实付金额和收益冲减。开启生产上游采购后再做一笔受控小额订单，核对采购扣款、交付及佣金。收款、退款、采购与交付验收通过后开放客户访问。

### 支付宝退款和日常对账

- 订单管理员在「全部待核对异常」处理金额不符、逾期、付款时间不明和渠道退款差额。通过「支付宝查单」核对已签名的交易结果，并按原采购请求号核对已发出的采购及扣款。
- 发起退款前选择「暂停履约，准备退款」，再在「处理订单」选择「发起支付宝整单退款」，核对实收金额并确认。商城用同一个退款请求号重试，退款请求号也可在订单流水中查看。支付宝确认后，在结算页用退款请求号、金额和件数登记。部分退款由支付宝商户侧发起。商城逐笔向支付宝验签核验，同一请求号重复提交不重复冲减收益。金额不符的订单按渠道交易总额整单退款。采购已发出但结果未确认的退款订单，核对上游后再结案。
- 未从商城提交支付宝退款请求的订单，管理员在支付宝核实没有在途或漏记的退款后，可选择「取消退款暂停，恢复原订单状态」并填写核对依据。商城查单确认交易仍为付款成功后才恢复。已从商城提交请求的订单保持暂停，待同一退款请求核对后登记。
- 结算经办人每天用支付宝交易账单核对前一日的交易及退款。用商户订单号或支付宝交易号定位商城订单，用退款请求号和金额核对每笔退款。补登漏记的退款。金额与件数不符时，暂停该单履约并保留原始渠道凭证，待差额核清再结案。渠道通知带回累计退款金额时，商城会挂起尚未登记完的订单。

应用按账号和 IP 限制报价、下单和创建支付单的频率，每个账号最多同时保留 5 张有效未付的支付宝支付单。频率计数保存在 API 实例内，多实例部署应在入口配置共享限流。

应用签约手机网站支付后，设置 `ALIPAY_WAP_ENABLED=1`。手机浏览器会跳转手机收银台，取消或完成付款后可返回原订单。两种收银台共用支付单和异步通知。
