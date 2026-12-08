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
| `GET /catalog/categories`、`GET /catalog/products` | 公开 | 读取本地已发布且按最近成本可售的目录。商品接口支持分类和今日推荐。配置上游后每轮刷新完成后间隔 60 秒再刷新，管理员也可手动同步。 |
| `GET /catalog/products/:id` | 公开 | 仅复核所请求商品的实时成本并获取上游详情，再返回实际售价。 |
| `GET /catalog/products/:id/draft-cards` | 需会话 | 按允许的规格分页查询预选卡描述和加价。仅启用预选商品时开放。 |
| `POST /quotes` | 需会话 | 接收本站商品 ID 和数量，核对实时库存与成本。返回五分钟有效的加密凭证 `quoteId`、`idempotencyKey`、单价、总额、币种和 `expiresAt`。客户和商品首次核价、实际单价或币种变化时保存报价记录。 |
| `POST /orders` | 需会话、幂等 | 首次建单提交 `quoteId` 和 `acknowledgement`，将报价响应中的 `idempotencyKey` 放在 `Idempotency-Key` 请求头。确认语须完整匹配「我已经查看并且阅读商品详情和注意事项」。建单时复核商品和价格版本，并独立保存成交快照。已成功建单的请求可用原凭证和幂等键重试。 |
| `POST /orders/:id/payments` | 订单所有者、幂等 | 接收已启用的渠道，返回支付单号和该渠道允许的跳转地址或展示参数。 |
| `GET /orders`、`GET /orders/:id` | 需会话，仅本人订单 | 返回订单列表或详情，包括收款、采购、交付和退款进度。 |
| `GET /orders/:id/delivery` | 订单所有者、已发货 | 返回该单已授权的交付内容，禁止响应缓存。 |
| `POST /webhooks/payments/:provider` | 服务商验签 | 核对收款或退款事件，幂等更新状态，按服务商约定返回应答。 |

支付宝电脑网站支付通过 `POST /orders/:id/payments` 返回同一笔支付单的 `checkoutUrl`。只有已验签的 `POST /webhooks/payments/alipay` 表单或已验签的服务端查单结果能记账。付款金额取订单快照，对账使用支付宝交易总额 `total_amount`。支付宝返回页只读取本店订单状态。过期未付的支付宝支付单由后台查询并关闭。

设置 `ALIPAY_WAP_ENABLED=1` 后，同一接口按浏览器 User-Agent 为移动端生成手机收银台地址。支付单号、金额、付款期限及通知地址与电脑收银台一致。

已验签但缺少有效付款时间的成功交易保留实付金额和交易号，进入 `PAYMENT_TIME_UNKNOWN` 待核对。后续取得可靠时间且退款未开始时，可再次判断是否满足履约条件。采购派发前重新验签查单。

管理员可通过 `POST /admin/orders/:id/payment-query` 立即向支付宝查单，按验签后的交易状态补记到账、关单或退款提示。带有累计退款金额的渠道通知会把退款差额未登记完的订单留在待核对状态。

支付宝订单可通过 `POST /admin/settlements/orders/:id/review` 的 `HOLD_REFUND` 动作暂停履约。完成渠道退款后，在退款登记接口将支付宝退款请求号作为 `reference`，系统验签核对交易号、退款请求号、退款状态和金额。退款取消或失败时，管理员核对渠道后提交 `RESUME_AFTER_REFUND`、`refundChecked: true` 和核对依据 `note`，服务端检查渠道状态及已知退款差额后恢复暂停前的订单状态。

## 运营 API

| 方法与路径 | 作用 |
| --- | --- |
| `GET /admin/products`、`POST /admin/products/:id` | 查看货源、编辑零售定价和上下架。 |
| `POST /admin/catalog/sync`、`GET /admin/upstream/balance` | 触发目录同步、查看上游余额。 |
| `GET /admin/orders`、`GET /admin/orders/:id` | 按本店、支付、上游编号查找订单，审查状态和事件。 |
| `POST /admin/procurements/:id/reconcile` | 重新发起查单任务，保留原上游请求号。 |
| `POST /admin/orders/:id/refunds`、`GET /admin/refunds/:id` | 审批发起本店退款，查看支付渠道退款状态。 |

当前运营后台通过 `GET /admin/orders?status=EXCEPTIONS` 查看订单和采购金额异常。处理接口为 `POST /admin/settlements/orders/:id/review`，操作包含核对采购成本、恢复原请求号查单、重新核价采购、记录剩余交付和退款结案。人工退款通过 `POST /admin/settlements/refunds` 登记，提交原单 ID、退款回执、件数和实际退款金额。提现在 `POST /admin/settlements/withdrawals/:id` 进入处理中时绑定经办人，随后核对渠道回执与实付金额。

后台需要独立角色校验。退款和变更价格等操作要记录操作者、理由、对象和时间。客户接口限定订单归属，公共目录、订单和支付接口均不返回上游成本、余额和签名字段。
