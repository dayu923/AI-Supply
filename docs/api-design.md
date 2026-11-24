# API 设计

服务基址：站内同域 `https://dayuai.shop`；第三方 IP 查询 `https://ip.api.xqd.cn`。具体字段见根目录 `接口文档.md`。客户端实现位于 `apps/web/src/api.ts` 和 `apps/web/src/catalog.ts`；契约测试逐项核对 26 个路径、方法和主要参数。

## 已接入的 25 个站内 API

| 页面 / 用途 | 接口 |
| --- | --- |
| 首页目录 | `GET /user/api/index/data`、`GET /user/api/index/commodity?categoryId=…` |
| 商品信息 | `POST /user/api/index/stock`、`POST /user/api/index/valuation`、`POST /user/api/index/pay?itemId=…` |
| 滑块、登录与注册 | `GET /user/captcha/slider`、`POST /user/captcha/verify`、`POST /user/api/authentication/emailRegisterCaptcha`、`POST /user/api/authentication/register`、`POST /user/api/authentication/login` |
| 订单与售后 | `POST /user/api/index/query`、`POST /user/api/purchaseRecord/data`、`POST /user/api/afterSale/context`、`POST /user/api/bill/data`、`POST /user/api/reservation/data`、`GET /user/api/groupBuy/mine`、`POST /user/api/recharge/pay` |
| 消息 | `GET /user/api/publicMessage/popup`、`POST /user/api/message/data`、`POST /user/api/message/recent`、`POST /user/api/message/popup`、`POST /user/api/message/forced` |
| 账户与设置 | `POST /user/api/accountSecurity/devices`、`POST /user/api/operationLog/data`、`GET /user/api/translation/settings` |

## 第三方 API

`GET https://ip.api.xqd.cn/api/public/ip-query?ip=…` 在账户页由用户主动提交查询。HAR 中该服务响应包含 `Access-Control-Allow-Origin: *`；若服务端 CORS 策略变化，浏览器端查询会失败。页面明确告知输入的 IP 地址会发送给该服务。

## 请求与会话规则

- 站内成功业务码为 `200`，第三方 IP 服务为 `0`。HTTP 200 包裹的业务错误仍进入错误态；关键返回字段有运行时校验。
- 带请求体的 POST 使用 `application/x-www-form-urlencoded`。`categoryId` 和 `itemId` 保留文档所示 Query 参数位置；分页字段保留 `offset`、`limit`、`page`。
- 登录与注册由用户完成滑块验证；页面不保存密码。会话 Cookie 交给现有站点和浏览器管理，登录成功后清除旧查询缓存。
- 抓包中受保护请求带 `X-CSRF-Token`。客户端从现有 `/user/dashboard/index` 页面 `<meta name="csrf-token">` 取得当前会话令牌；取得失败时显示登录或请求错误。该 HTML 页面是抓包观察到的令牌来源，不是新增 API。登录成功后预取令牌，后续请求带上已有令牌；访客查询在无令牌时仍可按抓包发送。
- 订单、购买记录、售后和操作日志只保留页面需要的安全字段。账单、预约、拼团和消息的抓包列表为空、条目结构未知，因此页面只显示数量，不解读未知条目。
- 当前没有可靠的“当前用户”与登出 API；页面不假定已登录。商品分类和名称保持服务端原文，现有契约没有英文内容字段。

## 文档未提供的契约

商品详情与 SKU 可选值、订单创建与状态变更、支付提交和回调、充值单创建、钱包流水、会员权益、推广结算、卡密兑换、帮助内容、公告已读，以及后台管理接口均没有可执行的完整契约。当前商品页仅查询报价、库存和可用方式，不发起交易；后台仍是框架。后续补接口时再确认正式路径、字段、鉴权和失败恢复规则。
