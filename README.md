# DAYU.AI 前端

pnpm Monorepo，包含前台、管理后台前端框架，以及两端共用的品牌和卡片组件。前台对接 `接口文档.md` 中的 25 个站内 API 和 1 个第三方 IP 查询 API，提供商品、登录注册、订单、消息和账户页面。接口文档没有订单创建、支付提交或后台管理接口，这些操作仍未开放。

前台和后台右上角可切换中文 / English，选择保存在浏览器本地，并在两端共用。现有接口只返回原始分类名和商品名，目录内容按服务端原文显示。

界面使用统一的蓝灰色系，首页以分类、当前分类搜索和商品列表为主。商品卡片与详情页显示现有接口的真实封面和价格；现有文档未提供下单与支付提交接口，因此页面只展示库存、报价和可用支付方式，不呈现无法完成的付款操作。前台用 Framer Motion 处理路由、导航、按钮与购买说明弹窗的过渡；系统设置“减少动态效果”时会降低动画。动画库及其运行依赖位于 `packages/framer-motion`、`packages/motion-*` 和 `packages/tslib`，作为本地 workspace 依赖随项目安装。

## 本地运行

需要 Node.js 22 与 pnpm 11。

```bash
pnpm install
pnpm dev
pnpm dev:admin
```

前台开发地址：`http://127.0.0.1:5173/`；后台开发地址：`http://127.0.0.1:5174/admin/`。前台开发服务器将 `/user/api/*`、`/user/captcha/*` 和 `/user/dashboard/index` 代理至 `https://dayuai.shop`，并为本地域名改写 Cookie 域。IP 查询直接访问文档中的 `ip.api.xqd.cn`。

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

部署时将 `apps/web/dist` 放在 `dayuai.shop/`，`apps/admin/dist` 放在 `dayuai.shop/admin/`，并为两个 SPA 配置各自的回退路由。`/user/api/*`、`/user/captcha/*`、`/user/dashboard/index` 必须优先由现有服务处理，不能被静态站点回退规则覆盖。前台的 `/auth`、`/orders`、`/messages`、`/account` 和 `/product/*` 需要回退到前台 `index.html`。后台目前没有管理接口，不应作为可用管理系统开放。

设计与接口约束见 [docs](docs/architecture.md)。原始 `download`、`download2` HAR 含会话和账户信息，已加入 `.gitignore`；公开契约以脱敏的 `接口文档.md` 为准。
