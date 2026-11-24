# 架构设计

## 范围

```text
dayuai.shop/
├─ /                 apps/web：目录首页与服务页面
├─ /auth、/orders、/messages、/account、/product/*
├─ /admin/           apps/admin：管理前端框架
├─ /user/api/*       现有 dayuai.shop 服务
├─ /user/captcha/*   现有验证码服务
└─ /user/dashboard/index 现有会员页面，提供 CSRF meta 令牌
```

- `apps/web`：React、Vite、React Router、TanStack Query、Axios、Zustand。统一客户端覆盖文档中的 25 个站内 API；第三方 IP 查询按文档访问 `ip.api.xqd.cn`。Zustand 仅保存当前分类选择，TanStack Query 管理查询状态。
- `apps/admin`：独立 React 构建，提供导航、页面占位和接入状态，不读取或修改管理数据。
- `packages/ui`：两端实际复用的品牌标识、卡片组件与新视觉设计变量。`packages/framer-motion`、`packages/motion-*` 和 `packages/tslib` 是本地安装的动画库运行包。
- 无自建后端、数据库、迁移、支付模拟或假登录。登录与注册只调用现有服务。

## 数据流

首页通过同源目录接口获取分类与商品。商品页按文档查询库存、报价和可用支付方式，但不发起下单。登录注册页通过滑块挑战、校验凭证和现有身份接口完成请求；受保护页面通过现有会员页面的 `csrf-token` meta 值调用账户、消息与记录接口。客户端校验业务码和使用到的字段；未知结构的列表只显示数量。订单交付密钥、联系信息、操作 IP 等未展示字段在进入页面状态前被丢弃。

本地 Vite 代理将站内 API、验证码和会员页面转发至现有服务，并改写 Cookie 域；线上同域部署保留原路径。现有接口未定义“当前用户”或登出 API，页面不伪造登录状态。登录后 Cookie 和 CSRF 的实际联调仍需在可访问服务的环境确认。后台接入前还必须确认管理员身份、权限和接口范围。

## 部署边界

同域部署应优先匹配 `/user/api/*`、`/user/captcha/*` 和 `/user/dashboard/index`，其次 `/admin/*`，最后前台资源与 SPA 回退。后台构建的 Vite `base` 为 `/admin/`。部署时应先补齐后台鉴权与管理接口，再允许管理操作对外使用。前台商品页明确标出无法下单的边界。
