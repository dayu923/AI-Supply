# 技术设计

## 代码与界面

- 项目继续使用 pnpm Monorepo 和 TypeScript 严格模式。前台和管理端独立构建，前台路由保持商品、身份、订单和帮助中心的入口。
- Web 启动入口是 `apps/web/src/main.tsx`，路由集中在 `app/router.tsx`。页面在 `pages/`，商城布局在 `layouts/`，后台在 `admin/`。
- 公共组件在 `components/`，请求和业务辅助函数在 `lib/`，语言和词库在 `i18n/`，全局样式在 `styles/`。页面专用样式与页面放在一起。
- React Router 管理页面路由，TanStack Query 管理 API 查询和失效，Zustand 保存 UI 选择。商品列表和路由等待使用骨架屏。帮助中心读取 `apps/web/src/content/helpCenter.json`。
- Tailwind CSS 4 和 `packages/ui` 提供主题与复用组件。前台使用 Framer Motion 并尊重系统的减少动态效果设置。界面入口支持中文和英文，上游原始商品规格和值按原文显示。
- NestJS 在 HTTP 边界校验请求与响应。用 DTO 和 `ValidationPipe` 校验前端入参，用独立验证器校验上游响应。Prisma Decimal 用于业务计算，数据库使用 UTC，API 序列化金额和编号为字符串。

## 前端迁移

| 页面 | 迁移目标 |
| --- | --- |
| 首页、商品详情 | 改用本店目录和报价 API，显示本店的价格、上架状态和购买选项。 |
| 登录与账户 | 改用本店注册、验证、登录、退出和会话；随身份变化清理私有查询缓存。 |
| 下单、支付和订单 | 新增本店确认下单与支付入口，订单页显示付款、采购和发货进度，登录后查看自己的交付。 |
| 消息、充值、预约、拼团和其他旧服务 | 逐页确认是否保留。新店上线时隐藏尚无本店接口的入口。 |
| 管理后台 | 从现有页面框架接入本店管理员 API。 |

旧浏览器客户端及测试在迁移之前继续用于维护现有代码。上线时按页面确认请求已切换到本店 `/api/v1`，再移除对应的旧调用和 Vite 代理。后端详细方案、API、数据模型见 [后端方案](backend-plan.md)、[接口设计](api-design.md) 和 [数据库设计](database-design.md)。
