# API 邮件和顶级管理员配置

在 API 所在环境填写 `apps/api/.env`。如果部署平台统一管理环境变量，就在后端服务的环境变量设置中填写。变量名可以对照 [`.env.example`](../apps/api/.env.example)。

## 从 Resend 获取发件配置

1. 在 Resend 的 **Domains** 中添加你能管理 DNS 的域名或子域名，例如 `mail.example.com`。到域名的 DNS 管理面板添加 Resend 显示的记录，回到 Resend 验证，等状态变成 **Verified**。然后选用该域名下的发件地址，例如 `no-reply@mail.example.com`，填入 `SHOP_EMAIL_FROM`。 [Resend 域名管理](https://resend.com/domains) · [域名验证文档](https://resend.com/docs/dashboard/domains/introduction)
2. 在同一个 Resend 账号的 **API Keys** 中选择 **Create API Key**，权限选 **Sending access**，域名选上一步验证的发件域名。将生成的 `re_...` 密钥复制到 `RESEND_API_KEY`。真实密钥只存放在后端环境变量或本地 `.env` 中。 [Resend API Keys](https://resend.com/api-keys) · [API Key 权限说明](https://resend.com/changelog/new-api-key-permissions)

## 填入环境变量

下面使用占位值。把示例域名、密钥和管理员邮箱替换成对应的实际值。

```dotenv
SHOP_PUBLIC_URL=https://shop.example.com
SHOP_EMAIL_FROM=no-reply@mail.example.com
RESEND_API_KEY=re_replace_me
SUPER_ADMIN_EMAIL=admin@example.com
```

| 变量 | 应填的值 |
| --- | --- |
| `SHOP_PUBLIC_URL` | 浏览器能访问的商城 HTTPS 地址。API 用它生成邮件里的验证和重置链接。 |
| `SHOP_EMAIL_FROM` | Verified 发件域名下的地址。比如域名验证的是 `mail.example.com`，发件地址用 `no-reply@mail.example.com`。 |
| `RESEND_API_KEY` | Resend 创建的发信密钥。 |
| `SUPER_ADMIN_EMAIL` | 顶级管理员账号的登录邮箱，也是验证邮件的收件地址。账号须已验证邮箱、未归属代理且自身不是代理。 |

## 配置完成后验证

1. 保存环境变量并重启 API。已有登录会话可以在账号页点击「发送验证邮件」。如果登录页提示邮箱尚未验证，点击「重新发送验证邮件」。
2. 打开邮件中的验证链接，在页面上完成验证。链接有效期为 30 分钟。
3. 登录或刷新商城，确认账号菜单显示「后台管理」。

如果页面提示已请求邮件，但邮箱里没收到，查看 Resend 的邮件记录和 API 日志。重点核对发件域名是否已验证、密钥是否允许该域名发信，以及 API 重启后是否加载了新配置。

## Web 的 API 域名

在 Vercel 的 **Web 项目**添加 `API_ORIGIN`，例如 `https://ai-supply-api.vercel.app`。只填协议和域名，必要时带端口。配置读取后会为 `/api/v1` 添加同域转发，路径由 Web 自动补上。保存后重新部署 Web。后端的 `SHOP_PUBLIC_URL` 仍填写 Web 地址。

本地开发默认转发到 `http://127.0.0.1:3000`。需要换地址时，将 [Web 环境变量示例](../apps/web/.env.example) 复制为 `apps/web/.env.local`，修改 `API_ORIGIN` 后重启 Vite。

## 启用邮箱验证码和人机认证

在 Cloudflare Turnstile 创建小组件，授权实际商城网页的主机名。使用 Vercel 测试版时授权 Web 项目的地址，如 `ai-supply-web.vercel.app`。`SHOP_PUBLIC_URL` 应使用同一个地址。发信继续使用 Resend 验证过的发件域名。 [Turnstile 服务端验证](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

```dotenv
SHOP_EMAIL_OTP=1
SHOP_OPEN_REGISTRATION=1
SHOP_EMAIL_OTP_KEY=<独立的 64 位十六进制值>
TURNSTILE_SITE_KEY=<Turnstile Site Key>
TURNSTILE_SECRET_KEY=<Turnstile Secret Key>
```

用 `openssl rand -hex 32` 生成一次 `SHOP_EMAIL_OTP_KEY`，保存在 API 环境变量。多实例使用同一个值。Web 从 API 读取公开的 Site Key。先运行数据库迁移，再部署或重启 API，最后发布 Web。需要仅为已有用户启用验证码登录时，将 `SHOP_OPEN_REGISTRATION` 设为 `0`。`SHOP_EMAIL_OTP=0` 保留原来的邮箱验证方式，便于尚未配齐凭据的环境继续使用。

新注册用户填写邮箱验证码后即可进入商城。已有用户在需要验证的浏览器上输入密码后收码。勾选信任后，同一浏览器在 72 小时内可凭密码再次登录。超时、清除浏览器 Cookie 或修改密码后，下一次登录重新收码。顶级管理员始终需要邮箱验证码。注册、登录和重置邮件请求在人机校验通过后继续，已发出的验证链接和密码重置链接按原有效期处理。

## 独立采购与对账进程

运行数据库迁移并构建 API 后，在具有固定公网出站 IP 的常驻服务上运行 `pnpm --filter @dayu/api start:worker`。常驻服务使用同一套数据库、上游和支付环境变量。确认任务已运行后，在 Web API 的环境变量中设置 `SHOP_BACKGROUND_WORKER=external`。将常驻服务的公网出站 IP 填入上游白名单。

在后台「上游余额」检查目录同步、采购履约和支付宝对账的最近成功时间、失败记录以及待核对订单。发布时检查 `/api/v1/health` 对业务表的就绪状态。`/api/v1/health/live` 用于检查 HTTP 服务能否响应。
