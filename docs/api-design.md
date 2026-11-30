# 自有 API 设计

本文件定义拟由 NestJS 实现的零售 API，统一前缀为 `/api/v1`。上游采购协议见 [接口文档](../接口文档.md)，由服务端的 `UpstreamModule` 负责调用。现有商城前台通过同源 `/api/v1` 访问店铺账户、目录、报价和订单。下表保留完整目标契约。当前可运行接口、沙箱结算方式和上线待办见 [本地联调](../README.md#店铺后端本地联调)。

## 传输约定

- 自有 API 默认用 JSON，接收支付服务商回调时按渠道规定读取原始请求。前端通过同源相对地址访问。
- 所有金额用十进制字符串和币种传输，订单 ID、订单号、支付单号与上游订单号用字符串。列表用游标分页，响应为 `{ "items": [], "nextCursor": null }`。
- 使用 HTTP 状态码，错误返回 `{ "code": "QUOTE_EXPIRED", "message": "报价已过期", "requestId": "…" }`。常见状态为 `400` 参数错误、`401` 未登录、`403` 权限不足、`404` 资源不可见、`409` 状态或幂等冲突、`429` 限流、`503` 上游暂不可用。错误响应只返回前端所需信息。
- 创建订单、创建支付和运营退款使用 `Idempotency-Key`。后端按账户、操作、幂等键和请求摘要持久化。相同键和参数复用结果；相同键但参数不同返回 `409`。

## 店铺 API

| 方法与路径 | 权限 | 请求和响应 |
| --- | --- | --- |
| `POST /auth/register` | 公开、限流 | 接收邮箱和密码，创建待验证账号并发验证邮件。 |
| `POST /auth/verify-email`、`POST /auth/resend-verification` | 公开、限流 | 验证令牌或请求重发。令牌有有效期和使用次数限制。 |
| `POST /auth/login`、`POST /auth/logout`、`GET /auth/me` | 登录公开，其余需会话 | 登录签发本店会话 Cookie，退出撤销会话，`me` 提供身份和角色信息。 |
| `POST /auth/forgot-password`、`POST /auth/reset-password` | 公开、限流 | 发起或完成密码重置，重置后撤销旧会话。 |
| `GET /catalog/categories`、`GET /catalog/products` | 公开 | 返回本店已发布分类与商品。支持分类、关键词和游标参数。 |
| `GET /catalog/products/:id` | 公开 | 本店商品 ID、详情、规格选项、动态字段和零售价格提示。 |
| `GET /catalog/products/:id/draft-cards` | 需会话 | 按允许的规格分页查询预选卡描述和加价。仅启用预选商品时开放。 |
| `POST /quotes` | 需会话 | 接收本店商品 ID、规格、数量和可选预选卡，返回 `quoteId`、零售金额、币种、可用性和 `expiresAt`。 |
| `POST /orders` | 需会话、幂等 | 接收 `quoteId` 和经商品配置验证的动态下单字段，返回本店订单号、待付金额和到期时间。 |
| `POST /orders/:id/payments` | 订单所有者、幂等 | 接收已启用的渠道，返回支付单号和该渠道允许的跳转地址或展示参数。 |
| `GET /orders`、`GET /orders/:id` | 需会话，仅本人订单 | 返回订单列表或详情，包括收款、采购、交付和退款进度。 |
| `GET /orders/:id/delivery` | 订单所有者、已发货 | 返回该单已授权的交付内容，禁止响应缓存。 |
| `POST /webhooks/payments/:provider` | 服务商验签 | 核对收款或退款事件，幂等更新状态，按服务商约定返回应答。 |

## 运营 API

| 方法与路径 | 作用 |
| --- | --- |
| `GET /admin/products`、`PATCH /admin/products/:id` | 查看货源、编辑零售定价和上下架。 |
| `POST /admin/catalog/sync`、`GET /admin/upstream/balance` | 触发目录同步、查看上游余额。 |
| `GET /admin/orders`、`GET /admin/orders/:id` | 按本店、支付、上游编号查找订单，审查状态和事件。 |
| `POST /admin/procurements/:id/reconcile` | 重新发起查单任务，保留原上游请求号。 |
| `POST /admin/orders/:id/refunds`、`GET /admin/refunds/:id` | 审批发起本店退款，查看支付渠道退款状态。 |

后台需要独立角色校验。退款和变更价格等操作要记录操作者、理由、对象和时间。客户接口限定订单归属，公共目录、订单和支付接口均不返回上游成本、余额和签名字段。
