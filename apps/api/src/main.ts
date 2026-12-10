import 'reflect-metadata'
import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    Header,
    Headers,
    HttpCode,
    Module,
    NotFoundException,
    Param,
    Post,
    Query,
    RawBodyRequest,
    Req,
    Res,
    ServiceUnavailableException,
    HttpException,
    UnauthorizedException,
    Logger,
    UnsupportedMediaTypeException
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { OrderStatus, Payment, PaymentProvider, Prisma, User } from '../generated/prisma'
import { createHmac, randomInt, randomUUID } from 'node:crypto'
import type { Request, Response } from 'express'
import { amount, compare, conflict, db, decryptDelivery, derive, digest, effectiveRole, encryptDelivery, input, procurementBudget, requireRole, session, token, unique, verifyPassword } from './store'
import { jsonObject, liveProductDetail, productRaces, requiresUnsupportedOptions, SupplierIpNotAllowed, SupplierProductOffShelf, upstream } from './upstream'
import { Accounts, Finance, rewardTerms } from './settlement'
import { adminAccess, sessionView } from './admin-access'
import { announcementContent } from './announcement-content'
import { SocialAccounts } from './social'
import { runWorker } from './worker'
import { mailConfigured, sendAccountLink } from './account-email'
import { browserTrustAge, consumeEmailCode, emailAuthConfig, protectEmailAuth, sendEmailCode, emailCodesEnabled, verifyHuman } from './email-auth'
import { alipay, alipayCashier, alipayNotification, alipayRefundRequestId, queryAlipay } from './alipay'
import { alipayMerchant, lockPayment, matchesAlipayTrade, reconcileAlipay, recordAlipay, settlePayment } from './payments'

// shortcut: rate counters are per instance, enforce shared limits at ingress before scaling out.
const attempts = new Map<string, { count: number; until: number }>()

function withinRateLimit(key: string, limit: number) {
    const now = Date.now()
    const previous = attempts.get(key)
    const entry = previous && previous.until > now ? previous : { count: 0, until: now + 60_000 }
    attempts.set(key, entry)
    if (entry.count >= limit) return false
    entry.count++
    return true
}

function limitCheckout(operation: string, userId: string, limit: number) {
    if (!withinRateLimit(operation + ':' + userId, limit)) throw new HttpException('Try again later', 429)
}

const baseProductFields = { id: true, categoryId: true, categoryName: true, name: true, cover: true, price: true } as const
const productFields = { ...baseProductFields, upstreamCatalog: true } satisfies Prisma.ProductSelect
const adminProductFields = { ...baseProductFields, upstreamCode: true, upstreamCost: true, racePrices: true, disabledRaces: true, published: true, revision: true } satisfies Prisma.ProductSelect
const adminListFields = { ...adminProductFields, storefrontCost: true, upstreamCatalog: true, upstreamDetail: true } satisfies Prisma.ProductSelect
const announcementFields = { title: true, content: true, contentMarkup: true, enabled: true, version: true } as const
const checkoutProductFields = { id: true, upstreamCode: true, name: true, published: true, price: true, revision: true,
    upstreamDetail: true, upstreamOffShelf: true, racePrices: true, disabledRaces: true } as const
const purchaseAcknowledgement = '我已经查看并且阅读商品详情和注意事项'

function allowsRace(product: Pick<CheckoutProduct, 'upstreamDetail' | 'upstreamOffShelf' | 'disabledRaces'>, race?: string) {
    if (product.upstreamOffShelf || requiresUnsupportedOptions(product.upstreamDetail)) return false
    const races = productRaces(product.upstreamDetail)
    return race === undefined ? races.length === 0 : races.includes(race) && !product.disabledRaces.includes(race)
}

function racePrice(product: { price: Prisma.Decimal; racePrices: Prisma.JsonValue }, race?: string) {
    const prices = jsonObject(product.racePrices)
    return race && prices && Object.hasOwn(prices, race) ? amount(prices[race]) : product.price
}

function adminListProduct({ upstreamCatalog, upstreamDetail, storefrontCost, ...product }: Prisma.ProductGetPayload<{ select: typeof adminListFields }>) {
    const races = productRaces(upstreamDetail)
    let salePauseReason: string | null = null
    if (!product.published) salePauseReason = 'UNPUBLISHED'
    else if (storefrontCost === null) salePauseReason = 'COST_UNVERIFIED'
    else if (storefrontCost.gt(product.price)) salePauseReason = 'BELOW_COST'
    else if (requiresUnsupportedOptions(upstreamDetail)) salePauseReason = 'UNSUPPORTED_OPTIONS'
    else if (races.length && races.every(race => product.disabledRaces.includes(race))) salePauseReason = 'NO_ENABLED_OPTIONS'
    return { ...product, stock: stockCount(jsonObject(upstreamCatalog)?.stock), races,
        cost: storefrontCost ?? product.upstreamCost, sellable: salePauseReason === null, salePauseReason }
}

type CostBasis = { cost: string; race?: string }
type ProductBatchChange = { id: number; name: string; revision: number; published: boolean; price?: string;
    racePrices?: Record<string, string>; costBasis?: CostBasis }

async function rememberProductDetail(product: Pick<CheckoutProduct, 'id' | 'upstreamCode' | 'revision' | 'upstreamDetail'>, detail: Prisma.JsonObject) {
    await db.product.updateMany({
        where: { id: product.id, upstreamCode: product.upstreamCode, revision: product.revision,
            upstreamDetail: { equals: product.upstreamDetail ?? Prisma.DbNull },
            OR: [{ upstreamDetail: { equals: Prisma.DbNull } }, { NOT: { upstreamDetail: { equals: detail } } }] },
        data: { upstreamDetail: detail }
    })
}

function stockCount(value: unknown) {
    const count = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN
    return Number.isSafeInteger(count) && count >= 0 ? count : null
}

function publicProduct({ upstreamCatalog, ...product }: Prisma.ProductGetPayload<{ select: typeof productFields }>, detail?: Prisma.JsonObject | null) {
    const catalog = jsonObject(upstreamCatalog) ?? {}
    const fields = { ...catalog, ...detail }
    const rawTags = detail?.tags_list ?? detail?.tags ?? catalog.tags_list ?? catalog.tags
    const tags = Array.isArray(rawTags) ? rawTags : typeof rawTags === 'string' ? rawTags.split(/[,，;；|]/) : []
    const stock = Number(catalog.inventory_hidden) === 1 || Number(fields.inventory_hidden) === 1 ? null : fields.stock
    const deliveryWay = fields.delivery_way
    return {
        ...product,
        price: product.price.toFixed(2),
        currency: shopCurrency(),
        category_id: product.categoryId,
        tags: [...new Set(tags.flatMap((tag) => (typeof tag === 'string' && tag.trim() ? [tag.trim()] : [])))],
        stock: typeof stock === 'number' || typeof stock === 'string' ? stock : null,
        deliveryWay: deliveryWay === 0 || deliveryWay === '0' ? 0 : deliveryWay === 1 || deliveryWay === '1' ? 1 : null
    }
}

function shopCurrency() {
    const currency = process.env.SHOP_CURRENCY
    if (!currency || !/^[A-Z]{3}$/.test(currency)) throw new ServiceUnavailableException('Currency is not configured')
    return currency
}
const sessionAge = 7 * 86400
const cookieFlags = () => `Path=/; HttpOnly; SameSite=Strict${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
const idempotency = (key?: string) => input(key, 16, 128)
const emailInput = (email: unknown) => {
    const value = input(email, 3, 254).trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new BadRequestException('Invalid email')
    return value
}

async function passwordHash(password: string) {
    const salt = token()
    return salt + ':' + ((await derive(password, salt, 64)) as Buffer).toString('hex')
}

function accountToken(value: unknown) {
    const code = input(value, 64, 64)
    if (!/^[a-f0-9]{64}$/.test(code)) throw new BadRequestException('Invalid link')
    return digest(code)
}

const accountFields = { id: true, email: true, role: true, agentId: true, emailVerifiedAt: true } as const

async function lockUser(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR NO KEY UPDATE`
    return tx.user.findUnique({ where: { id }, select: { ...accountFields, inviteCode: true } })
}

async function lockProduct(tx: Prisma.TransactionClient, id: number) {
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${id} FOR NO KEY UPDATE`
    return tx.product.findUnique({ where: { id }, select: checkoutProductFields })
}

async function customerAgent(cookie?: string, ref?: string) {
    try {
        return (await session(cookie)).user.agentId
    } catch (error) {
        if (error instanceof UnauthorizedException) {
            if (!ref || !/^[a-f0-9]{64}$/.test(ref)) return null
            return (await db.user.findFirst({ where: { inviteCode: ref, role: 'AGENT' }, select: { id: true } }))?.id ?? null
        }
        throw error
    }
}

function effectivePrice(main: Prisma.Decimal, custom?: Prisma.Decimal | null) {
    return custom?.gt(main) ? custom : main
}

type CheckoutProduct = Prisma.ProductGetPayload<{ select: typeof checkoutProductFields }>
type QuoteProof = { id: string; userId: string; productId: number; quantity: number; race?: string; cost: string; version: string; expiresAt: number }

function readQuoteProof(value: string): QuoteProof | null {
    if (/^[a-f0-9-]{36}$/.test(value)) return null
    if (!/^[a-f0-9]{24}:[a-f0-9]{32}:(?:[a-f0-9]{2})+$/.test(value)) conflict()
    try {
        return JSON.parse(decryptDelivery(value, 'quote')) as QuoteProof
    } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error
        return conflict()
    }
}

async function checkoutTerms(
    client: Prisma.TransactionClient, user: User, product: CheckoutProduct,
    agent: Pick<User, 'id' | 'role' | 'inviteCode'> | null, quantity: number, race?: string
) {
    const agentPricing = agent?.role === 'AGENT'
    const custom = agentPricing
        ? await client.agentProductPrice.findUnique({ where: { agentId_productId: { agentId: agent.id, productId: product.id } } })
        : null
    const mainPrice = racePrice(product, race)
    const unitPrice = effectivePrice(mainPrice, custom?.price)
    const currency = shopCurrency()
    const snapshot = {
        userId: user.id, productId: product.id, code: product.upstreamCode, name: product.name, quantity,
        ...(race === undefined ? {} : { race }),
        unitPrice, total: unitPrice.times(quantity), currency, mainPrice, agentId: user.agentId, agentPricing,
        ...rewardTerms(user, agentPricing, unitPrice, mainPrice, quantity, currency)
    }
    const version = digest(JSON.stringify([product.revision, agent?.inviteCode, custom?.revision, snapshot]))
    return { snapshot, version }
}

async function activePrices(agentId: string | null, productIds: number[]) {
    if (!agentId || !productIds.length) return new Map<number, Prisma.Decimal>()
    const rows = await db.agentProductPrice.findMany({
        where: { agentId, agent: { role: 'AGENT' }, productId: { in: productIds } },
        select: { productId: true, price: true }
    })
    return new Map(rows.map(({ productId, price }) => [productId, price]))
}

@Controller('auth')
class Auth {
    @Get('settings')
    settings() {
        return { siteKey: emailCodesEnabled() ? emailAuthConfig().siteKey : null }
    }

    @Post('register/request')
    async requestRegistration(@Body() body: Record<string, unknown>, @Req() req: Request) {
        if (!emailCodesEnabled() || (process.env.SHOP_SANDBOX !== '1' && process.env.SHOP_OPEN_REGISTRATION !== '1')) {
            throw new ServiceUnavailableException('Registration is currently closed')
        }
        const email = emailInput(body?.email)
        await protectEmailAuth('register-send', req.ip, email)
        await verifyHuman(body.captcha, 'register')
        await sendEmailCode(email, 'register')
        return { ok: true }
    }

    /** 在开放注册时创建邮箱账户。配置邮件服务后发送验证链接。 */
    @Post('register')
    async register(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
        if (process.env.SHOP_SANDBOX !== '1' && process.env.SHOP_OPEN_REGISTRATION !== '1')
            throw new ServiceUnavailableException('Registration is currently closed')
        const codeRequired = emailCodesEnabled()
        const verificationRequired = !codeRequired && mailConfigured()
        if (process.env.NODE_ENV === 'production' && !codeRequired && !verificationRequired) throw new ServiceUnavailableException('Account email is unavailable')
        const email = emailInput(body?.email)
        if (codeRequired) await protectEmailAuth('register-confirm', req.ip, email)
        const hash = await passwordHash(input(body?.password, 12, 128))
        const secret = codeRequired ? token() : null
        let user
        try {
            user = await db.$transaction(async (tx) => {
                if (codeRequired && !await consumeEmailCode(tx, email, 'register', body.code)) return null
                let agentId: string | undefined
                let referrerId: string | undefined
                for (const code of [body.ref, body.promo]) {
                    if (code !== undefined && (typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code))) throw new BadRequestException('Invalid invitation')
                }
                if (body.promo !== undefined) {
                    if (body.ref !== undefined) throw new BadRequestException('Invalid invitation')
                    const promoter = await tx.user.findUnique({ where: { promoCode: input(body.promo, 64, 64) }, select: { id: true } })
                    if (!promoter) throw new BadRequestException('Invalid invitation')
                    referrerId = promoter.id
                }
                if (body.ref !== undefined) {
                    const inviteCode = input(body.ref, 64, 64)
                    const candidate = await tx.user.findUnique({ where: { inviteCode }, select: { id: true } })
                    const agent = candidate && (await lockUser(tx, candidate.id))
                    if (agent?.role !== 'AGENT' || agent.inviteCode !== inviteCode) throw new BadRequestException('Invalid invitation')
                    agentId = agent.id
                }
                const user = await tx.user.create({ data: { email, passwordHash: hash, agentId, referrerId,
                    ...(codeRequired && { emailVerifiedAt: new Date() }) } })
                if (secret) await tx.session.create({ data: { tokenHash: digest(secret), userId: user.id, expiresAt: new Date(Date.now() + sessionAge * 1000) } })
                return user
            })
        } catch (error) {
            if (unique(error)) conflict()
            throw error
        }
        if (!user) throw new BadRequestException('Invalid or expired email code')
        if (verificationRequired) await sendAccountLink(email, 'verify')
        if (secret) res.setHeader('Set-Cookie', `dayu_session=${secret}; Max-Age=${sessionAge}; ${cookieFlags()}`)
        return { id: user.id, email: user.email, verificationRequired, ...(secret && sessionView(user, effectiveRole(user))) }
    }

    /** 按邮箱申请重发验证链接，发送受冷却时间限制。 */
    @Post('verify/request')
    async requestVerification(@Body('email') email: unknown) {
        if (emailCodesEnabled()) throw new BadRequestException('Sign in to request an email code')
        await sendAccountLink(emailInput(email), 'verify')
        return { ok: true }
    }

    /** 凭有效的一次性令牌确认邮箱，并清除已使用的令牌。 */
    @Post('verify')
    async verify(@Body('token') code: unknown) {
        const now = new Date()
        const changed = await db.user.updateMany({
            where: { verifyHash: accountToken(code), verifyUntil: { gt: now }, emailVerifiedAt: null },
            data: { emailVerifiedAt: now, verifyHash: null, verifyUntil: null }
        })
        if (!changed.count) throw new BadRequestException('Invalid or expired link')
        return { ok: true }
    }

    /** 按邮箱申请密码重置链接，响应不透露该邮箱是否已注册。 */
    @Post('reset/request')
    async requestReset(@Body() body: Record<string, unknown>, @Req() req: Request) {
        const email = emailInput(body?.email)
        if (emailCodesEnabled()) {
            await protectEmailAuth('reset-send', req.ip, email)
            await verifyHuman(body.captcha, 'reset')
        }
        await sendAccountLink(email, 'reset')
        return { ok: true }
    }

    /** 凭有效的一次性令牌重置密码、确认邮箱归属，并撤销所有旧会话。 */
    @Post('reset')
    async reset(@Body() body: Record<string, unknown>) {
        const resetHash = accountToken(body?.token)
        const hash = await passwordHash(input(body?.password, 12, 128))
        await db.$transaction(async (tx) => {
            const user = await tx.user.findUnique({ where: { resetHash }, select: { id: true, emailVerifiedAt: true } })
            if (!user) throw new BadRequestException('Invalid or expired link')
            const now = new Date()
            const changed = await tx.user.updateMany({
                where: { id: user.id, resetHash, resetUntil: { gt: now } },
                data: {
                    passwordHash: hash,
                    resetHash: null,
                    resetUntil: null,
                    verifyHash: null,
                    verifyUntil: null,
                    emailVerifiedAt: user.emailVerifiedAt ?? now
                }
            })
            if (!changed.count) throw new BadRequestException('Invalid or expired link')
            await tx.session.deleteMany({ where: { userId: user.id } })
            await tx.trustedBrowser.deleteMany({ where: { userId: user.id } })
        })
        return { ok: true }
    }

    /** 校验邮箱和密码，在要求验证时检查邮箱状态，并通过 Cookie 建立会话。 */
    @Post('login')
    @HttpCode(200)
    async login(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
        const email = emailInput(body?.email)
        const codeRequired = emailCodesEnabled()
        if (codeRequired) {
            await protectEmailAuth(body.code === undefined ? 'login-send' : 'login-confirm', req.ip, email)
            if (body.code === undefined) await verifyHuman(body.captcha, 'login')
        }
        const user = await db.user.findUnique({ where: { email } })
        const [salt, expected] = user?.passwordHash.split(':') ?? ['dummy', '']
        const hash = ((await derive(input(body?.password, 1, 128), salt, 64)) as Buffer).toString('hex')
        if (!user || !compare(hash, expected)) throw new UnauthorizedException('Invalid credentials')
        if (!codeRequired && (process.env.NODE_ENV === 'production' || mailConfigured()) && !user.emailVerifiedAt) throw new ForbiddenException('Email verification required')
        const secret = token()
        const role = effectiveRole({ ...user, emailVerifiedAt: user.emailVerifiedAt ?? (codeRequired ? new Date() : null) })
        const trust = codeRequired && body.code !== undefined && body.trust === true && role !== 'SUPER_ADMIN' ? token() : null
        const browser = req.headers.cookie?.split(';').map(part => part.trim()).find(part => /^dayu_browser=[a-f0-9]{64}$/.test(part))?.slice(13)
        const now = new Date()
        const outcome = await db.$transaction(async (tx) => {
            const current = await tx.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash: user.passwordHash } })
            if (!current.count) throw new UnauthorizedException('Invalid credentials')
            if (codeRequired) {
                if (body.code !== undefined) {
                    if (!await consumeEmailCode(tx, email, 'login', body.code, user.passwordHash)) return 'invalid'
                    if (!user.emailVerifiedAt) await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now, verifyHash: null, verifyUntil: null } })
                    if (trust) await tx.trustedBrowser.create({ data: { tokenHash: digest(trust), userId: user.id, expiresAt: new Date(now.getTime() + browserTrustAge * 1000) } })
                } else if (!user.emailVerifiedAt || role === 'SUPER_ADMIN' || !browser || !await tx.trustedBrowser.findFirst({
                    where: { tokenHash: digest(browser), userId: user.id, expiresAt: { gt: now } }
                })) return 'challenge'
            }
            await tx.session.create({ data: { tokenHash: digest(secret), userId: user.id, expiresAt: new Date(now.getTime() + sessionAge * 1000) } })
            return 'session'
        })
        if (outcome === 'invalid') throw new BadRequestException('Invalid or expired email code')
        if (outcome === 'challenge') {
            await sendEmailCode(email, 'login', user.passwordHash)
            return { codeRequired: true, trustAvailable: role !== 'SUPER_ADMIN' }
        }
        const cookies = [`dayu_session=${secret}; Max-Age=${sessionAge}; ${cookieFlags()}`]
        if (trust) cookies.push(`dayu_browser=${trust}; Max-Age=${browserTrustAge}; ${cookieFlags()}`)
        res.setHeader('Set-Cookie', cookies)
        return sessionView(user, role)
    }

    /** 通过会话 Cookie 读取当前登录用户的 ID 和邮箱。 */
    @Get('me')
    async me(@Headers('cookie') cookie?: string) {
        const { user } = await session(cookie)
        return sessionView(user, user.role)
    }

    @Post('password')
    async changePassword(@Headers('cookie') cookie: string, @Body() body: Record<string, unknown>) {
        const { user } = await session(cookie)
        await verifyPassword(user.passwordHash, body.currentPassword)
        const hash = await passwordHash(input(body.password, 12, 128))
        await db.$transaction(async (tx) => {
            const result = await tx.user.updateMany({
                where: { id: user.id, passwordHash: user.passwordHash },
                data: { passwordHash: hash, resetUntil: null, resetHash: null }
            })
            if (!result.count) conflict()
            await tx.session.deleteMany({ where: { userId: user.id } })
            await tx.trustedBrowser.deleteMany({ where: { userId: user.id } })
        })
        return { ok: true }
    }

    /** 撤销当前会话并清除浏览器的登录 Cookie。 */
    @Post('logout')
    async logout(@Headers('cookie') cookie: string, @Res({ passthrough: true }) res: Response) {
        const row = await session(cookie)
        await db.session.deleteMany({ where: { tokenHash: row.tokenHash } })
        res.setHeader('Set-Cookie', `dayu_session=; Max-Age=0; ${cookieFlags()}`)
        return { ok: true }
    }
}

function productId(value: string) {
    const id = Number(value)
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new BadRequestException()
    return id
}

function sandboxPaymentsEnabled() {
    return process.env.SHOP_SANDBOX === '1' && Boolean(process.env.PAYMENT_WEBHOOK_KEY)
}

function checkoutChannel(currency: string, total?: Prisma.Decimal): PaymentProvider | null {
    if (sandboxPaymentsEnabled()) return 'SANDBOX'
    return alipay && currency === 'CNY' && !total?.gt('100000000') ? alipay.provider : null
}

const orderFields = { quote: true, payment: true, refunds: { select: { amount: true, quantity: true } } } as const
type OrderWithPayment = Prisma.OrderGetPayload<{ include: typeof orderFields }>

function orderCheckout(row: OrderWithPayment, payment: Payment | null = row.payment) {
    const channel = checkoutChannel(row.quote.currency, row.quote.total)
    if (!channel || channel !== row.paymentProvider || (payment && payment.provider !== channel)) return null
    if (channel === 'SANDBOX') return 'sandbox'
    if (!alipay || (payment && (payment.merchantAppId !== alipay.merchantAppId || payment.merchantSellerId !== alipay.merchantSellerId))) return null
    return 'alipay'
}

function orderView(row: OrderWithPayment) {
    const paymentProvider = orderCheckout(row)
    return {
        id: row.id,
        status: row.status,
        name: row.quote.name,
        ...(row.quote.race === null ? {} : { race: row.quote.race }),
        quantity: row.quote.quantity,
        total: row.quote.total.toFixed(2),
        refundedAmount: row.refunds.reduce((total, refund) => total.plus(refund.amount), new Prisma.Decimal(0)).toFixed(2),
        refundedQuantity: row.refunds.reduce((total, refund) => total + refund.quantity, 0),
        currency: row.quote.currency,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        paymentId: row.payment?.id,
        paymentProvider,
        paymentClosed: Boolean(row.payment?.closedAt),
        checkoutAvailable: Boolean(paymentProvider && !row.payment?.closedAt)
    }
}

let catalogSync: ReturnType<typeof refreshStorefront> | undefined
const availableUpstream = { upstreamOffShelf: false } as const
const storefrontWhere = { ...availableUpstream, published: true, storefrontCost: { lte: db.product.fields.price } } satisfies Prisma.ProductWhereInput
class CatalogSyncInProgress extends HttpException {
    constructor() { super('Catalog sync already running', 409) }
}

function adminSupplierFailure(error: unknown): never {
    if (error instanceof SupplierIpNotAllowed) {
        throw new ServiceUnavailableException('The API server outbound IP is not on the supplier allowlist')
    }
    throw error
}

function syncCatalog() {
    return (catalogSync ??= runCatalogSync().finally(() => {
        catalogSync = undefined
    }))
}

async function runCatalogSync() {
    const owner = randomUUID()
    const name = 'catalog'
    const now = new Date()
    const lease = () => new Date(Date.now() + 60_000)
    const leaseUntil = lease()
    const acquired = await db.$executeRaw`
        INSERT INTO "BackgroundTask" ("name", "owner", "leaseUntil") VALUES (${name}, ${owner}, ${leaseUntil})
        ON CONFLICT ("name") DO UPDATE SET owner = EXCLUDED.owner, "leaseUntil" = EXCLUDED."leaseUntil"
        WHERE "BackgroundTask"."leaseUntil" IS NULL OR "BackgroundTask"."leaseUntil" <= ${now}
    `
    if (!acquired) throw new CatalogSyncInProgress()
    const where = { name, owner }
    try {
        const result = await refreshStorefront(async () => {
            if (!(await db.backgroundTask.updateMany({ where, data: { leaseUntil: lease() } })).count) conflict()
        })
        await db.backgroundTask.updateMany({ where, data: {
            lastSucceeded: new Date(), failedCount: result.failedIds.length, owner: null, leaseUntil: null
        } })
        return result
    } catch (error) {
        await db.backgroundTask.updateMany({ where, data: { lastFailed: new Date(), owner: null, leaseUntil: null } })
        throw error
    }
}

async function importCatalog() {
    const catalog = await upstream<Prisma.JsonValue>('items')
    if (!Array.isArray(catalog) || !catalog.length) throw new ServiceUnavailableException('Unexpected upstream catalog format')
    const rows: Prisma.ProductCreateManyInput[] = []
    const ids = new Set<number>()
    const codes = new Set<string>()
    for (const entry of catalog) {
        const category = jsonObject(entry)
        if (!category || (category.children != null && !Array.isArray(category.children))) {
            throw new ServiceUnavailableException('Unexpected upstream catalog format')
        }
        const categoryId = Number(category.id)
        if (!Number.isInteger(categoryId) || categoryId < 1 || categoryId > 2147483647 || typeof category.name !== 'string') {
            throw new ServiceUnavailableException('Unexpected upstream catalog format')
        }
        for (const entry of category.children ?? []) {
            const item = jsonObject(entry)
            if (!item) throw new ServiceUnavailableException('Unexpected upstream catalog format')
            const id = Number(item.id)
            if (!Number.isInteger(id) || id < 1 || id > 2147483647 || typeof item.code !== 'string' || !item.code || typeof item.name !== 'string' ||
                ids.has(id) || codes.has(item.code)) throw new ServiceUnavailableException('Unexpected upstream catalog format')
            ids.add(id)
            codes.add(item.code)
            let upstreamCost: Prisma.Decimal | null = null
            try {
                upstreamCost = amount(item.price, 6)
            } catch (error) {
                if (!(error instanceof BadRequestException)) throw error
            }
            rows.push({
                id,
                upstreamCode: item.code,
                name: item.name,
                categoryId,
                categoryName: category.name,
                cover: typeof item.cover === 'string' ? item.cover : null,
                upstreamCost,
                upstreamCatalog: item,
                price: 0
            })
        }
    }
    if (!rows.length) throw new ServiceUnavailableException('Unexpected upstream catalog format')
    await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Product" ORDER BY id FOR NO KEY UPDATE`
        // Omission alone cannot distinguish a removed SKU from an incomplete supplier response.
        for (const row of rows) {
            const changed = await tx.product.updateMany({
                where: { id: row.id, upstreamCode: { not: row.upstreamCode } },
                data: { published: false, upstreamOffShelf: false, upstreamDetail: Prisma.DbNull, racePrices: Prisma.DbNull,
                    disabledRaces: [], storefrontCost: null, revision: { increment: 1 } }
            })
            if (changed.count) await tx.agentProductPrice.deleteMany({ where: { productId: row.id } })
            const { price, ...metadata } = row
            await tx.product.upsert({ where: { id: row.id }, create: { ...metadata, price }, update: metadata })
        }
    })
    return { count: rows.length, codes }
}

async function liveCost(code: string, quantity = 1, race = '', signal?: AbortSignal) {
    const valuation = await upstream<{ price: unknown }>('valuation', { code, num: quantity, card_id: 0, race }, signal)
    return amount(valuation?.price, 6)
}

async function platformCost(product: { upstreamCode: string; price: Prisma.Decimal }, signal?: AbortSignal) {
    const cost = await liveCost(product.upstreamCode, 1, '', signal)
    return product.price.gte(cost) ? cost : null
}

const pendingSupplierQuotes = new Map<string, Promise<Prisma.Decimal | null>>()

function supplierQuoteCost(product: CheckoutProduct, quantity: number, race?: string) {
    const price = racePrice(product, race)
    const key = JSON.stringify([product.upstreamCode, price, quantity, race])
    const pending = pendingSupplierQuotes.get(key)
    if (pending) return pending
    const request = (async () => {
        const singleCost = await liveCost(product.upstreamCode, 1, race)
        if (price.lt(singleCost)) return null
        const [, cost] = await Promise.all([
            upstream('inventoryState', { num: quantity, card_id: 0, shared_code: product.upstreamCode, race: race ?? '' }),
            quantity === 1 ? singleCost : liveCost(product.upstreamCode, quantity, race)
        ])
        return cost
    })().finally(() => pendingSupplierQuotes.delete(key))
    pendingSupplierQuotes.set(key, request)
    return request
}

async function refreshStorefront(renew: () => Promise<void>) {
    const { count, codes } = await importCatalog()
    const products = await db.product.findMany({
        where: { OR: [{ published: true }, { upstreamOffShelf: true }, { upstreamCode: { notIn: [...codes] } }] },
        select: { id: true, upstreamCode: true, revision: true, storefrontCost: true, upstreamOffShelf: true, published: true }
    })
    const failedIds: number[] = []
    const unavailableIds: number[] = []
    for (let offset = 0; offset < products.length; offset += 6) {
        await renew()
        const batch = products.slice(offset, offset + 6)
        await Promise.all(
            batch.map(async product => {
                const { id, upstreamCode, revision, storefrontCost, upstreamOffShelf, published } = product
                let cost: Prisma.Decimal | undefined
                let offShelf = upstreamOffShelf
                try {
                    if (upstreamOffShelf || !codes.has(upstreamCode)) {
                        await checkSupplierDetail(product)
                        offShelf = false
                    }
                    if (published) cost = await liveCost(upstreamCode)
                } catch (error) {
                    if (error instanceof SupplierProductOffShelf) { unavailableIds.push(id); return }
                    if (!(error instanceof HttpException)) throw error
                    failedIds.push(id)
                }
                if (offShelf !== upstreamOffShelf || (cost && !storefrontCost?.eq(cost))) await db.product.updateMany({
                    where: { id, upstreamCode, revision },
                    data: { upstreamOffShelf: offShelf, storefrontCost: cost,
                        revision: offShelf !== upstreamOffShelf ? { increment: 1 } : undefined }
                })
            })
        )
    }
    return { count, failedIds, unavailableIds }
}

async function checkSupplierDetail({ id, upstreamCode, revision }: Pick<CheckoutProduct, 'id' | 'upstreamCode' | 'revision'>, signal?: AbortSignal) {
    try {
        return await liveProductDetail(upstreamCode, signal)
    } catch (error) {
        if (error instanceof SupplierProductOffShelf) await db.product.updateMany({
            where: { id, upstreamCode, revision, ...availableUpstream },
            data: { upstreamOffShelf: true, storefrontCost: null, revision: { increment: 1 } }
        })
        throw error
    }
}

@Controller()
class Shop {
    private readonly logger = new Logger(Shop.name)

    @Get('announcement')
    async announcement() {
        const announcement = await db.siteAnnouncement.findUnique({ where: { id: 1, enabled: true }, select: announcementFields })
        return { announcement }
    }

    /** 按最近一次核实的成本，从本地目录汇总可展示商品数。 */
    @Get('catalog/categories')
    async categories() {
        const rows = await db.product.groupBy({
            by: ['categoryId', 'categoryName'],
            where: storefrontWhere,
            _count: true
        })
        return rows.map((row) => ({ id: row.categoryId, name: row.categoryName, commodity_count: row._count }))
    }

    /** 从本地目录返回可展示商品的实际售价。 */
    @Get('catalog/products')
    async products(
        @Query('categoryId') category?: string,
        @Headers('cookie') cookie?: string,
        @Query('ref') ref?: string,
        @Query('recommended') recommended?: string
    ) {
        const categoryId = category === undefined ? undefined : Number(category)
        if (categoryId !== undefined && (!Number.isInteger(categoryId) || categoryId <= 0 || categoryId > 2147483647)) throw new BadRequestException()
        let ids: number[] | undefined
        if (recommended === '1') {
            const available = await db.product.findMany({ where: { ...storefrontWhere, categoryId }, select: { id: true }, orderBy: { id: 'asc' } })
            ids = available.map(({ id }) => id)
            if (ids.length > 4) {
                const day = Math.floor((Date.now() + 8 * 3_600_000) / 86_400_000)
                const start = (day * 4) % ids.length
                ids = ids.slice(start, start + 4).concat(ids.slice(0, Math.max(0, start + 4 - ids.length)))
            }
        }
        const rows = await db.product.findMany({
            where: { ...storefrontWhere, categoryId, ...(ids ? { id: { in: ids } } : {}) },
            select: productFields,
            orderBy: { id: 'asc' }
        })
        const prices = await activePrices(
            await customerAgent(cookie, ref),
            rows.map((row) => row.id)
        )
        return rows.map((row) => publicProduct({ ...row, price: effectivePrice(row.price, prices.get(row.id)) }))
    }

    /** 单独复核当前商品的上游成本和详情。 */
    @Get('catalog/products/:id')
    async product(@Param('id') value: string, @Headers('cookie') cookie?: string, @Query('ref') ref?: string) {
        const id = productId(value)
        const row = await db.product.findFirst({
            where: { id, published: true, ...availableUpstream },
            select: { ...productFields, upstreamCode: true, upstreamDetail: true, racePrices: true, disabledRaces: true, storefrontCost: true, revision: true }
        })
        if (!row) throw new NotFoundException()
        const { upstreamCode, upstreamDetail, racePrices, disabledRaces, storefrontCost, revision, ...product } = row
        const displayDeadline = AbortSignal.timeout(2500)
        const [detailResult, costResult] = await Promise.allSettled([checkSupplierDetail(row, displayDeadline), platformCost(row, displayDeadline)])
        if (detailResult.status === 'rejected' && detailResult.reason instanceof SupplierProductOffShelf) throw detailResult.reason
        const fresh = detailResult.status === 'fulfilled' ? detailResult.value : null
        const detail = fresh ?? jsonObject(upstreamDetail)
        const races = detail ? productRaces(detail) : []
        if (!races.length && (costResult.status === 'fulfilled' ? !costResult.value : !storefrontCost || storefrontCost.gt(row.price))) {
            throw new NotFoundException()
        }
        const supplierUnavailable = !fresh || costResult.status === 'rejected'
        const unsupported = requiresUnsupportedOptions(detail)
        const checkoutNotice = unsupported ? 'UNSUPPORTED_OPTIONS' : supplierUnavailable ? 'SUPPLIER_UNAVAILABLE'
            : races.length && races.every(race => disabledRaces.includes(race)) ? 'OPTIONS_UNAVAILABLE' : undefined
        const where = { id, upstreamCode, published: true, revision }
        if (!(await db.product.findFirst({ where, select: { id: true } }))) throw new NotFoundException()
        if (fresh) await rememberProductDetail(row, fresh)
        const agentPrice = (await activePrices(await customerAgent(cookie, ref), [id])).get(id)
        const description = detail?.description ?? jsonObject(product.upstreamCatalog)?.description
        return {
            ...publicProduct({ ...product, price: effectivePrice(product.price, agentPrice) }, detail),
            ...(races.length ? { options: races.map(race => ({
                race, price: effectivePrice(racePrice({ price: product.price, racePrices }, race), agentPrice).toFixed(2),
                ...(disabledRaces.includes(race) && { available: false })
            })) } : {}),
            sellerName: process.env.SHOP_SELLER_NAME || null,
            salesTerms: process.env.SHOP_SALES_TERMS || null,
            refundTerms: process.env.SHOP_REFUND_TERMS || null,
            checkoutAvailable: !checkoutNotice && Boolean(checkoutChannel(shopCurrency(), product.price)),
            ...(checkoutNotice && { checkoutNotice }),
            descriptionMarkup: typeof description === 'string' && description.length <= 100_000 ? description : null,
            description:
                typeof description === 'string'
                    ? description
                          .replace(/<br\s*\/?>|<\/p>/gi, '\n')
                          .replace(/<[^>]*>/g, '')
                          .trim()
                    : null
        }
    }

    /** 核对库存和成本后签发五分钟凭证，客户单价变化时更新报价记录。 */
    @Post('quotes')
    async quote(@Headers('cookie') cookie: string, @Body() body: Record<string, unknown>) {
        const { userId, user } = await session(cookie)
        limitCheckout('quote', userId, 60)
        if (!body || Object.keys(body).some((key) => !['productId', 'quantity', 'race'].includes(key))) throw new BadRequestException('Unsupported quote fields')
        const productId = body.productId
        const quantity = body.quantity
        if (
            typeof productId !== 'number' ||
            typeof quantity !== 'number' ||
            !Number.isInteger(productId) ||
            productId < 1 ||
            productId > 2147483647 ||
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            quantity > 99
        )
            throw new BadRequestException()
        const product = await db.product.findFirst({ where: { id: productId, published: true, ...availableUpstream }, select: checkoutProductFields })
        if (!product) throw new NotFoundException()
        const race = body.race === undefined ? undefined : input(body.race, 1, 128)
        const detail = await checkSupplierDetail(product)
        await rememberProductDetail(product, detail)
        if (!allowsRace({ ...product, upstreamDetail: detail }, race)) throw new BadRequestException('Select a valid product option')
        const cost = await supplierQuoteCost(product, quantity, race)
        if (!cost) throw new NotFoundException('Product is unavailable')
        const current = await db.product.findUnique({ where: { id: productId }, select: checkoutProductFields })
        if (!current?.published || current.revision !== product.revision || current.upstreamCode !== product.upstreamCode ||
            !allowsRace(current, race)) conflict()
        const agent = user.agentId
            ? await db.user.findUnique({ where: { id: user.agentId }, select: { id: true, role: true, inviteCode: true } })
            : null
        const { snapshot, version } = await checkoutTerms(db, user, current, agent, quantity, race)
        const { unitPrice, total, currency } = snapshot
        if (procurementBudget(snapshot).lt(cost)) throw new ServiceUnavailableException('Retail price needs review')
        if (alipay && !checkoutChannel(currency, total)) throw new BadRequestException('Amount exceeds the Alipay checkout limit')
        const idempotencyKey = randomUUID()
        const expiresAt = Date.now() + 5 * 60_000
        const proof: QuoteProof = { id: idempotencyKey, userId, productId, quantity, race, cost: cost.toString(), version, expiresAt }
        const quoteId = encryptDelivery(JSON.stringify(proof), 'quote')
        const where = { userId_productId: { userId, productId } }
        const samePrice = (row: { unitPrice: Prisma.Decimal; currency: string } | null) => row?.unitPrice.eq(unitPrice) && row.currency === currency
        if (!samePrice(await db.quote.findUnique({ where }))) {
            await db.$transaction(async (tx) => {
                const lockedAgent = user.agentId ? await lockUser(tx, user.agentId) : null
                const lockedProduct = await lockProduct(tx, productId)
                if (!lockedProduct?.published || !allowsRace(lockedProduct, race) ||
                    (await checkoutTerms(tx, user, lockedProduct, lockedAgent, quantity, race)).version !== version) conflict()
                const stored = await tx.quote.findUnique({ where })
                if (samePrice(stored)) return
                if (stored) await tx.quote.update({ where, data: { unitPrice, currency } })
                else await tx.quote.create({ data: { userId, productId, unitPrice, currency } })
            })
        }
        return { quoteId, idempotencyKey, race, unitPrice: unitPrice.toFixed(2), total: total.toFixed(2), currency, expiresAt: new Date(expiresAt) }
    }

    /** 用当前用户的有效报价创建待付款订单，同一幂等键重试时复用订单。 */
    @Post('orders')
    async order(
        @Headers('cookie') cookie: string,
        @Headers('idempotency-key') header: string,
        @Body('quoteId') value: unknown,
        @Body('acknowledgement') acknowledgement: unknown
    ) {
        const { userId, user } = await session(cookie)
        limitCheckout('order', userId, 30)
        const credential = input(value, 1, 2048)
        const proof = readQuoteProof(credential)
        if (proof && proof.userId !== userId) throw new NotFoundException()
        const quoteId = proof?.id ?? credential
        const key = idempotency(proof && header === credential ? proof.id : header)
        const find = (tx: Prisma.TransactionClient) => tx.order.findUnique({ where: { userId_key: { userId, key } }, include: orderFields })
        let row
        try {
            row = await db.$transaction(async (tx) => {
                const existing = await find(tx)
                if (existing) return existing
                if (!checkoutChannel(shopCurrency())) throw new ServiceUnavailableException('Payment provider is not configured')
                if (acknowledgement !== purchaseAcknowledgement) throw new BadRequestException('Purchase acknowledgement required')
                if (!proof) conflict()
                const agent = user.agentId ? await lockUser(tx, user.agentId) : null
                const product = await lockProduct(tx, proof.productId)
                const retry = await find(tx)
                if (retry) return retry
                if (!product?.published || proof.expiresAt <= Date.now() || !allowsRace(product, proof.race)) conflict()
                const { snapshot, version } = await checkoutTerms(tx, user, product, agent, proof.quantity, proof.race)
                if (version !== proof.version) conflict()
                if (procurementBudget(snapshot).lt(proof.cost)) conflict()
                const paymentProvider = checkoutChannel(snapshot.currency, snapshot.total)
                if (!paymentProvider) throw new BadRequestException('Amount exceeds the Alipay checkout limit')
                await tx.orderSnapshot.create({ data: { ...snapshot, id: quoteId, cost: proof.cost, expiresAt: new Date(proof.expiresAt) } })
                return tx.order.create({
                    data: {
                        userId,
                        key,
                        quoteId,
                        paymentProvider,
                        expiresAt: new Date(Date.now() + 15 * 60_000),
                        requestNo: String(randomInt(100_000_000, 1_000_000_000)) + String(randomInt(0, 1_000_000_000)).padStart(9, '0')
                    },
                    include: orderFields
                })
            })
        } catch (error) {
            if (!unique(error)) throw error
            row = await find(db)
        }
        if (!row || row.quoteId !== quoteId) return conflict()
        return orderView(row)
    }

    /** 为当前用户的订单创建或复用支付单。 */
    @Post('orders/:id/payments')
    async payment(@Headers('cookie') cookie: string, @Headers('idempotency-key') header: string, @Param('id') id: string, @Headers('user-agent') userAgent = '') {
        const key = idempotency(header)
        const row = await this.owned(cookie, id)
        limitCheckout('payment', row.userId, 30)
        const provider = orderCheckout(row)
        if (!provider) throw new ServiceUnavailableException('Payment provider is not configured for this order')
        const existing = row.payment ?? await db.$transaction(async tx => {
            if (provider === 'alipay') await lockUser(tx, row.userId)
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`
            const latest = await tx.order.findUniqueOrThrow({ where: { id }, select: { status: true, expiresAt: true, payment: true } })
            if (latest.payment) return latest.payment
            if (latest.status !== 'AWAITING_PAYMENT' || latest.expiresAt <= new Date()) conflict()
            if (provider === 'alipay' && await tx.payment.count({
                where: { order: { userId: row.userId, status: 'AWAITING_PAYMENT', expiresAt: { gt: new Date() } }, paidAt: null, closedAt: null }
            }) >= 5) throw new HttpException('Too many active payments', 429)
            return tx.payment.create({ data: {
                orderId: id, key,
                ...(provider === 'alipay' && alipay ? { id: randomUUID().replaceAll('-', ''), ...alipayMerchant(alipay), nextCheck: new Date() } : {})
            } })
        })
        if (existing.key !== key) conflict()
        if (provider !== orderCheckout(row, existing)) conflict()
        const total = row.quote.total.toFixed(2)
        let checkoutUrl: string | undefined
        if (provider === 'alipay' && alipay && !existing.paidAt) {
            if (row.status !== 'AWAITING_PAYMENT' || existing.closedAt || row.expiresAt <= new Date()) conflict()
            checkoutUrl = alipayCashier(alipay, existing.id, id, row.quote.name, total, row.expiresAt, userAgent)
        }
        return { id: existing.id, provider, total, currency: row.quote.currency, checkoutUrl }
    }

    /** 按游标分页查询当前用户的订单，每页最多 20 条。 */
    @Get('orders')
    async orders(@Headers('cookie') cookie: string, @Query('cursor') cursor?: string) {
        const { userId } = await session(cookie)
        if (cursor && !(await db.order.findFirst({ where: { id: cursor, userId }, select: { id: true } }))) throw new NotFoundException()
        const rows = await db.order.findMany({
            where: { userId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
            include: orderFields,
            take: 21
        })
        return { items: rows.slice(0, 20).map(orderView), nextCursor: rows.length > 20 ? rows[19].id : null }
    }

    private async owned(cookie: string, id: string) {
        const { userId } = await session(cookie)
        const row = await db.order.findFirst({ where: { id, userId }, include: orderFields })
        if (!row) throw new NotFoundException()
        return row
    }

    /** 查询当前用户指定订单的详情和状态。 */
    @Get('orders/:id')
    async details(@Headers('cookie') cookie: string, @Param('id') id: string) {
        return orderView(await this.owned(cookie, id))
    }

    /** 仅向订单所属用户返回已交付的解密内容，响应禁止缓存。 */
    @Get('orders/:id/delivery')
    @Header('Cache-Control', 'no-store')
    async delivery(@Headers('cookie') cookie: string, @Param('id') id: string) {
        const row = await this.owned(cookie, id)
        if (row.status !== 'DELIVERED' || !row.delivery) throw new NotFoundException()
        return { content: decryptDelivery(row.delivery) }
    }

    /** 验签并核对模拟到账金额和币种，幂等记录到账。有效订单进入待采购状态，过期订单转人工核对。 */
    @Post('webhooks/payments/sandbox')
    @HttpCode(200)
    async webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-payment-signature') signature?: string) {
        const key = process.env.PAYMENT_WEBHOOK_KEY
        if (
            process.env.SHOP_SANDBOX !== '1' ||
            !key ||
            !req.rawBody ||
            !signature ||
            !compare(signature, createHmac('sha256', key).update(req.rawBody).digest('hex'))
        )
            throw new UnauthorizedException()
        const { eventId, paymentId, reference, total, currency } = req.body ?? {}
        const eventKey = input(eventId)
        const hash = digest(req.rawBody)
        try {
            await db.$transaction(async (tx) => {
                await tx.paymentEvent.create({ data: { id: eventKey, digest: hash } })
                const payment = await lockPayment(tx, input(paymentId))
                if (payment.provider !== 'SANDBOX' || payment.order.paymentProvider !== 'SANDBOX') throw new NotFoundException()
                const ref = input(reference)
                const gross = amount(total, 2, 16)
                if (!payment.order.quote.total.eq(gross) || currency !== payment.order.quote.currency) conflict()
                await settlePayment(tx, payment, ref, gross, new Date())
            })
        } catch (error) {
            if (!unique(error)) throw error
            const event = await db.paymentEvent.findUnique({ where: { id: eventKey } })
            if (event?.digest !== hash) conflict()
        }
        return { received: true }
    }

    @Post('webhooks/payments/alipay')
    @HttpCode(200)
    async alipayWebhook(@Req() req: RawBodyRequest<Request>, @Res({ passthrough: true }) response: Response) {
        if (!alipay) throw new NotFoundException()
        if (!req.is('application/x-www-form-urlencoded') || !req.rawBody) throw new UnsupportedMediaTypeException()
        if (req.rawBody.length > 16_384) throw new HttpException('Payment notification is too large', 413)
        const fields = alipayNotification(alipay, req.rawBody)
        if (!fields) throw new UnauthorizedException()
        await recordAlipay(alipay, fields)
        response.type('text/plain')
        return 'success'
    }
}

@Controller('admin')
class Operations {
    @Get('access')
    async access(@Headers('cookie') cookie: string) {
        const { user } = await session(cookie)
        return adminAccess(user.role)
    }

    @Get('dashboard')
    async dashboard(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const currency = shopCurrency()
        const day = 86_400_000
        const offset = 8 * 3_600_000
        const start = new Date(Math.floor((Date.now() + offset) / day) * day - offset)
        const payment: Prisma.PaymentWhereInput = { paidAt: { not: null },
            ...(process.env.NODE_ENV === 'production' && { provider: 'ALIPAY' }) }
        const order: Prisma.OrderWhereInput = { payment, quote: { currency } }
        const [all, today, refunds, procurement, earnings] = await db.$transaction([
            db.orderSnapshot.aggregate({ where: { currency, order: { payment } }, _count: true, _sum: { total: true } }),
            db.orderSnapshot.aggregate({ where: { currency, order: { payment: { ...payment, paidAt: { gte: start } } } }, _count: true, _sum: { total: true } }),
            db.orderRefund.aggregate({ where: { order }, _sum: { amount: true } }),
            db.order.aggregate({ where: { ...order, procurementNeedsReview: false }, _sum: { procurementAmount: true } }),
            db.earning.aggregate({ where: { currency, order }, _sum: { amount: true, reversed: true } })
        ], { isolationLevel: 'RepeatableRead' })
        const zero = new Prisma.Decimal(0)
        const paid = all._sum.total ?? zero
        const refunded = refunds._sum.amount ?? zero
        return {
            currency, paidOrders: all._count, paid: paid.toFixed(2), todayOrders: today._count,
            todayPaid: (today._sum.total ?? zero).toFixed(2), refunded: refunded.toFixed(2), received: paid.minus(refunded).toFixed(2),
            procurement: (procurement._sum.procurementAmount ?? zero).toFixed(2),
            earnings: (earnings._sum.amount ?? zero).minus(earnings._sum.reversed ?? zero).toFixed(2)
        }
    }

    @Get('announcement')
    async announcement(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        return { announcement: await db.siteAnnouncement.findUnique({ where: { id: 1 }, select: announcementFields }) }
    }

    @Post('announcement')
    async saveAnnouncement(@Headers('cookie') cookie: string, @Body() body: Record<string, unknown>) {
        const operator = (await requireRole(cookie, 'SUPER_ADMIN')).id
        if (typeof body?.enabled !== 'boolean') throw new BadRequestException()
        const { enabled } = body
        const title = input(body.title, 0, 100).trim()
        const { content, contentMarkup } = await announcementContent(body.contentMarkup, body.content)
        if (enabled && (!title || !content)) throw new BadRequestException('Title and content are required to publish')
        return db.$transaction(async (tx) => {
            const data = { title, content, contentMarkup, enabled, version: randomUUID() }
            const announcement = await tx.siteAnnouncement.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data, select: announcementFields })
            await tx.operationAudit.create({ data: { operator, action: 'announcement.update', details: { enabled } } })
            return { announcement }
        })
    }

    /** 校验顶级管理员身份后手动同步上游目录，返回导入数量并记录审计。 */
    @Post('catalog/sync')
    async sync(@Headers('cookie') cookie: string, @Res({ passthrough: true }) response: Response) {
        const operator = (await requireRole(cookie, 'SUPER_ADMIN')).id
        const requestedAt = new Date()
        const result = await syncCatalog().catch(error => {
            if (!(error instanceof CatalogSyncInProgress)) adminSupplierFailure(error)
            return null
        })
        if (!result) {
            response.status(202)
            return { status: 'running', requestedAt, count: 0, failedIds: [], unavailableIds: [] }
        }
        await db.operationAudit.create({ data: { operator, action: 'catalog.sync', details: result } })
        return result
    }

    @Get('catalog/sync')
    async catalogSyncStatus(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const row = await db.backgroundTask.findUnique({
            where: { name: 'catalog' }, select: { leaseUntil: true, lastSucceeded: true, lastFailed: true, failedCount: true }
        })
        return {
            running: Boolean(row?.leaseUntil && row.leaseUntil > new Date()),
            lastSucceeded: row?.lastSucceeded ?? null, lastFailed: row?.lastFailed ?? null,
            failedCount: row?.failedCount ?? 0
        }
    }

    /** 校验顶级管理员身份后查询已配置上游账号的店铺信息和余额。 */
    @Get('upstream/balance')
    async balance(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        return upstream('connect').catch(adminSupplierFailure)
    }

    @Get('background')
    async background(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const pending = { status: { in: ['PAID', 'RECONCILING'] as OrderStatus[] } }
        const [tasks, oldest, needsReview] = await Promise.all([
            db.backgroundTask.findMany({ select: { name: true, leaseUntil: true, lastSucceeded: true, lastFailed: true, failedCount: true } }),
            db.order.findFirst({ where: pending, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
            db.order.count({ where: { OR: [{ status: 'REVIEW' }, { procurementNeedsReview: true }] } })
        ])
        return { tasks, oldest: oldest?.createdAt ?? null, needsReview }
    }

    /** 管理目录包含商城未上架商品，并过滤上游确认下架的商品。 */
    @Get('products')
    async products(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const rows = await db.product.findMany({ where: availableUpstream, orderBy: { id: 'asc' }, select: adminListFields })
        return rows.map(adminListProduct)
    }

    @Get('products/page')
    async productPage(@Headers('cookie') cookie: string, @Query() query: Record<string, unknown>) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const search = typeof query.search === 'string' ? input(query.search, 0, 128).trim() : ''
        const page = query.page === undefined ? 1 : productId(input(query.page, 1, 6))
        const categoryId = query.category ? productId(input(query.category, 1, 10)) : undefined
        if (query.state && !['live', 'hidden', 'unpriced'].includes(String(query.state))) throw new BadRequestException()
        const where: Prisma.ProductWhereInput = {
            ...availableUpstream,
            categoryId,
            published: query.state === 'live' ? true : query.state === 'hidden' || query.state === 'unpriced' ? false : undefined,
            ...(query.state === 'unpriced' && { price: { lte: 0 } }),
            ...(query.state === 'hidden' && { price: { gt: 0 } }),
            ...(search && { OR: [{ name: { contains: search, mode: 'insensitive' } }, { upstreamCode: { contains: search, mode: 'insensitive' } }] })
        }
        const [rows, total, categories] = await db.$transaction([
            db.product.findMany({ where, orderBy: { id: 'asc' }, skip: (page - 1) * 20, take: 20, select: adminListFields }),
            db.product.count({ where }),
            db.product.findMany({ where: availableUpstream, distinct: ['categoryId'], orderBy: { categoryId: 'asc' },
                select: { categoryId: true, categoryName: true } })
        ], { isolationLevel: 'RepeatableRead' })
        return { rows: rows.map(adminListProduct), total, categories, currency: shopCurrency() }
    }

    @Post('products/batch/preview')
    async previewProducts(@Headers('cookie') cookie: string, @Body() body: Record<string, unknown>) {
        const { id: operator } = await requireRole(cookie, 'SUPER_ADMIN')
        const { ids, action } = body ?? {}
        if (!Array.isArray(ids) || !ids.length || ids.length > 10 || new Set(ids).size !== ids.length ||
            !ids.every(id => typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647) ||
            (action !== 'publish' && action !== 'unpublish' && action !== 'adjust')) throw new BadRequestException('Invalid batch')
        const race = action === 'adjust' && body.race !== undefined ? input(body.race, 1, 128) : undefined
        const percent = action === 'adjust' ? input(body.percent, 1, 9) : '0'
        if (!/^-?\d{1,4}(\.\d{1,2})?$/.test(percent) || Number(percent) < -99 || Number(percent) > 1000) {
            throw new BadRequestException('Invalid percentage')
        }
        const multiplier = new Prisma.Decimal(percent).div(100).plus(1)
        const products = await db.product.findMany({ where: { id: { in: ids } }, select: checkoutProductFields })
        const changes: ProductBatchChange[] = []
        const rows = await Promise.all(ids.map(async id => {
            const product = products.find(item => item.id === id)
            const base = { id, name: product?.name ?? '#' + id, published: product?.published }
            if (!product) return { ...base, reason: 'MISSING' }
            if (product.upstreamOffShelf && action !== 'unpublish') return { ...base, reason: 'UPSTREAM_OFF_SHELF' }
            if (race && !productRaces(product.upstreamDetail).includes(race)) return { ...base, reason: 'OPTION_UNAVAILABLE' }
            const oldPrice = racePrice(product, race)
            const change: ProductBatchChange = { ...base, revision: product.revision, published: action === 'adjust' ? product.published : action === 'publish' }
            const row = { ...base, oldPrice: oldPrice.toFixed(2) }
            if (action === 'unpublish') {
                if (!product.published) return { ...row, price: row.oldPrice, reason: 'UNCHANGED' }
                changes.push(change)
                return { ...row, price: row.oldPrice }
            }
            if ((race || action === 'publish') && product.price.lte(0)) return { ...row, reason: 'UNPRICED' }
            if (action === 'publish' && product.published) return { ...row, price: row.oldPrice, reason: 'UNCHANGED' }
            const cost = await liveCost(product.upstreamCode, 1, race).catch(() => null)
            if (!cost) return { ...row, reason: 'COST_UNAVAILABLE' }
            const next = action === 'adjust' ? cost.times(multiplier).toDecimalPlaces(2, Prisma.Decimal.ROUND_CEIL) : oldPrice
            const price = next.toFixed(2)
            const calculated = { ...row, price, cost: cost.toString() }
            if (next.lte(0) || next.gte('1000000000000')) return { ...calculated, reason: 'INVALID_PRICE' }
            const disabledOption = race && product.disabledRaces.includes(race)
            if (!disabledOption && next.lt(cost)) return { ...calculated, reason: 'BELOW_COST' }
            if (action === 'adjust' && next.eq(oldPrice)) return { ...calculated, reason: 'UNCHANGED' }
            change.price = race ? product.price.toFixed(2) : price
            if (race) change.racePrices = { ...(jsonObject(product.racePrices) as Record<string, string> | null), [race]: price }
            if (action === 'adjust') change.costBasis = { race, cost: calculated.cost }
            const agentPricesRaised = !race && next.gt(oldPrice)
                ? await db.agentProductPrice.count({ where: { productId: id, price: { lt: next }, agent: { role: 'AGENT' } } }) : 0
            changes.push(change)
            return { ...calculated, agentPricesRaised }
        }))
        const preview = changes.length
            ? encryptDelivery(JSON.stringify({ operator, expiresAt: Date.now() + 5 * 60_000, changes }), 'product-batch') : null
        return { rows, preview }
    }

    @Post('products/batch/apply')
    async applyProducts(@Headers('cookie') cookie: string, @Body('preview') value: unknown) {
        const { id: operator } = await requireRole(cookie, 'SUPER_ADMIN')
        let preview: { operator: string; expiresAt: number; changes: ProductBatchChange[] }
        try {
            preview = JSON.parse(decryptDelivery(input(value, 1, 100_000), 'product-batch'))
        } catch {
            throw new BadRequestException('Batch preview is invalid or expired')
        }
        if (preview.operator !== operator || preview.expiresAt <= Date.now()) throw new BadRequestException('Batch preview is invalid or expired')
        const results = []
        for (let i = 0; i < preview.changes.length; i += 4) {
            results.push(...await Promise.all(preview.changes.slice(i, i + 4).map(async ({ id, name, costBasis, ...change }) => {
                try {
                    await this.updateProduct(cookie, String(id), change, costBasis)
                    return { id, name, ok: true }
                } catch (error) {
                    if (!(error instanceof HttpException)) console.error('Batch product update failed', id)
                    return { id, name, ok: false, reason: error instanceof HttpException ? error.message : 'Product update failed' }
                }
            })))
        }
        return { results }
    }

    /** 校验顶级管理员身份后查询实时单件成本和库存，并返回向上取整到分的最低零售价。 */
    @Get('products/:id/cost')
    async cost(@Headers('cookie') cookie: string, @Param('id') value: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const product = await db.product.findUnique({ where: { id: productId(value) }, select: { id: true, upstreamCode: true, revision: true } })
        if (!product) throw new NotFoundException()
        const [costResult, inventory, detailResult] = await Promise.allSettled([
            liveCost(product.upstreamCode),
            upstream<{ stock: unknown }>('stock', { code: product.upstreamCode }),
            checkSupplierDetail(product)
        ])
        const stock = stockCount(inventory.status === 'fulfilled' ? inventory.value?.stock : undefined)
        const cost = costResult.status === 'fulfilled' ? costResult.value : null
        if (detailResult.status === 'rejected') {
            if (!(detailResult.reason instanceof SupplierProductOffShelf)) adminSupplierFailure(detailResult.reason)
            return { upstreamUnavailable: true, cost: cost?.toString() ?? null,
                minimumPrice: cost?.toDecimalPlaces(2, Prisma.Decimal.ROUND_CEIL).toFixed(2) ?? null, stock }
        }
        if (costResult.status === 'rejected') adminSupplierFailure(costResult.reason)
        const raceCosts = await Promise.all(productRaces(detailResult.value).map(async race => {
            const value = await liveCost(product.upstreamCode, 1, race)
            return { race, cost: value.toString(), minimumPrice: value.toDecimalPlaces(2, Prisma.Decimal.ROUND_CEIL).toFixed(2) }
        })).catch(adminSupplierFailure)
        return {
            ...(raceCosts.length ? { raceCosts } : {}),
            cost: costResult.value.toString(),
            minimumPrice: costResult.value.toDecimalPlaces(2, Prisma.Decimal.ROUND_CEIL).toFixed(2),
            stock
        }
    }

    /** 校验顶级管理员身份后更新零售价和上下架状态。上架时复查实时成本，成功后记录审计。 */
    @Post('products/:id')
    publish(@Headers('cookie') cookie: string, @Param('id') value: string, @Body() body: Record<string, unknown>) {
        return this.updateProduct(cookie, value, body)
    }

    private async updateProduct(cookie: string, value: string, body: Record<string, unknown>, costBasis?: CostBasis) {
        const operator = (await requireRole(cookie, 'SUPER_ADMIN')).id
        const id = productId(value)
        if (typeof body?.published !== 'boolean') throw new BadRequestException()
        const published = body.published
        const submittedPrice = body.price === undefined ? undefined : amount(body.price)
        if (body.revision !== undefined && (typeof body.revision !== 'number' || !Number.isInteger(body.revision) || body.revision < 0)) {
            throw new BadRequestException('Invalid product revision')
        }
        const current = await db.product.findUnique({ where: { id }, select: checkoutProductFields })
        if (!current) throw new NotFoundException()
        const price = submittedPrice ?? (published ? amount(current.price.toFixed(2)) : undefined)
        if (body.revision !== undefined && current.revision !== body.revision) {
            const samePrices = body.racePrices === undefined ||
                (body.racePrices !== null && typeof body.racePrices === 'object' &&
                    Object.keys(body.racePrices).length === Object.keys(jsonObject(current.racePrices) ?? {}).length &&
                    Object.entries(body.racePrices).every(([race, value]) => jsonObject(current.racePrices)?.[race] === value))
            const sameAvailability = body.disabledRaces === undefined ||
                (Array.isArray(body.disabledRaces) && body.disabledRaces.length === current.disabledRaces.length &&
                    new Set(body.disabledRaces).size === current.disabledRaces.length && body.disabledRaces.every(race => current.disabledRaces.includes(race)))
            if (current.published === published && (!price || current.price.eq(price)) && samePrices && sameAvailability) {
                return db.product.findUniqueOrThrow({ where: { id }, select: adminProductFields })
            }
            conflict()
        }
        if (!price && (body.racePrices !== undefined || body.disabledRaces !== undefined)) throw new BadRequestException('Set a product price before updating options')
        let storefrontCost: Prisma.Decimal | undefined
        let detail: Prisma.JsonObject | undefined
        if (price) {
            const [detailResult, costResult] = await Promise.allSettled([checkSupplierDetail(current), liveCost(current.upstreamCode)])
            if (detailResult.status === 'rejected') adminSupplierFailure(detailResult.reason)
            if (costResult.status === 'rejected') adminSupplierFailure(costResult.reason)
            detail = detailResult.value
            storefrontCost = costResult.value
        }
        const races = detail ? productRaces(detail) : []
        if (costBasis && (costBasis.race ? !races.includes(costBasis.race) : !storefrontCost?.eq(costBasis.cost))) {
            throw new HttpException('Upstream base cost changed', 409)
        }
        const disabledRaces = body.disabledRaces
        if (disabledRaces !== undefined && (!Array.isArray(disabledRaces) || new Set(disabledRaces).size !== disabledRaces.length ||
            !disabledRaces.every(race => races.includes(race)))) throw new BadRequestException('Select valid product options')
        if (published && detail && requiresUnsupportedOptions(detail)) throw new BadRequestException('Required product options are unsupported')
        let racePrices: Record<string, string> | undefined
        if (body.racePrices !== undefined) {
            if (typeof body.racePrices !== 'object' || body.racePrices === null || Array.isArray(body.racePrices)) {
                throw new BadRequestException('Invalid product option prices')
            }
            racePrices = Object.fromEntries(Object.entries(body.racePrices).map(([race, value]) => {
                if (!races.includes(race)) throw new BadRequestException('Select a valid product option')
                return [race, amount(value).toFixed(2)]
            }))
        }
        if (price && storefrontCost && price.lt(storefrontCost)) {
            throw new BadRequestException('Retail price is below the current upstream cost')
        }
        if (price && races.length) {
            const pricedProduct = { price, racePrices: racePrices ?? current.racePrices }
            const disabled = disabledRaces ?? current.disabledRaces
            await Promise.all(races.filter(race => race === costBasis?.race || !disabled.includes(race)).map(async race => {
                const cost = await liveCost(current.upstreamCode, 1, race).catch(adminSupplierFailure)
                if (race === costBasis?.race && !cost.eq(costBasis.cost)) {
                    throw new HttpException('Upstream base cost changed', 409)
                }
                if (!disabled.includes(race) && racePrice(pricedProduct, race).lt(cost)) {
                    throw new BadRequestException('Option price is below the current upstream cost')
                }
            }))
        }
        return db.$transaction(async (tx) => {
            const previous = await lockProduct(tx, id)
            if (!previous) throw new NotFoundException()
            const priceChanged = price !== undefined && !price.eq(previous.price)
            const oldRacePrices = jsonObject(previous.racePrices) ?? {}
            const racePricesChanged = racePrices !== undefined && (
                Object.keys(oldRacePrices).length !== Object.keys(racePrices).length ||
                Object.entries(racePrices).some(([race, value]) => oldRacePrices[race] !== value)
            )
            const availabilityChanged = disabledRaces !== undefined && (disabledRaces.length !== previous.disabledRaces.length ||
                disabledRaces.some(race => !previous.disabledRaces.includes(race)))
            const restored = previous.upstreamOffShelf && detail !== undefined
            const changed = priceChanged || racePricesChanged || availabilityChanged || published !== previous.published || restored
            if (previous.upstreamCode !== current.upstreamCode) conflict()
            if (previous.revision !== current.revision || (body.revision !== undefined && previous.revision !== body.revision)) {
                if (changed) conflict()
                return tx.product.findUniqueOrThrow({ where: { id }, select: adminProductFields })
            }
            const product = await tx.product.update({
                where: { id },
                select: adminProductFields,
                data: {
                    published, price, storefrontCost, upstreamDetail: detail,
                    upstreamOffShelf: restored ? false : undefined,
                    racePrices: racePricesChanged ? racePrices : undefined,
                    disabledRaces: availabilityChanged ? disabledRaces : undefined,
                    revision: changed ? { increment: 1 } : undefined
                }
            })
            const audit = await tx.operationAudit.create({
                data: {
                    operator,
                    action: 'product.update',
                    details: {
                        id, published, previousPrice: previous.price.toFixed(2), price: product.price.toFixed(2),
                        ...(racePricesChanged ? { previousRacePrices: oldRacePrices, racePrices } : {}),
                        ...(availabilityChanged ? { previousDisabledRaces: previous.disabledRaces, disabledRaces } : {})
                    }
                }
            })
            if (priceChanged && previous.price.gt(0)) {
                const recipients = await tx.user.findMany({ where: { role: 'AGENT' }, select: { id: true } })
                if (price.gt(previous.price)) {
                    await tx.agentProductPrice.updateMany({
                        where: { productId: id, price: { lt: price }, agent: { role: 'AGENT' } },
                        data: { price, revision: randomUUID() }
                    })
                }
                const currency = shopCurrency()
                const createdAt = new Date()
                await tx.priceChangeNotification.createMany({
                    data: recipients.map((recipient) => ({
                        auditId: audit.id,
                        recipientId: recipient.id,
                        productId: id,
                        productName: product.name,
                        upstreamCode: product.upstreamCode,
                        oldPrice: previous.price,
                        newPrice: price,
                        currency,
                        createdAt
                    }))
                })
            }
            return product
        })
    }

    /** 校验顶级管理员身份后查询最近 100 条运营审计记录。 */
    @Get('audit')
    async audit(@Headers('cookie') cookie: string, @Query('scope') scope?: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        return db.operationAudit.findMany({
            ...(scope === 'products' && { where: { action: { in: ['catalog.sync', 'product.update'] } } }),
            orderBy: { createdAt: 'desc' }, take: 100
        })
    }

    /** 校验顶级管理员身份后按状态或交易编号查询最近 100 笔匹配订单，供运营核对。 */
    @Get('orders')
    async orders(@Headers('cookie') cookie: string, @Query('reference') reference?: string,
        @Query('status') status?: OrderStatus | 'EXCEPTIONS', @Query('page') page?: string,
        @Query('after') after?: string, @Query('from') from?: string, @Query('until') until?: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        if (status && status !== 'EXCEPTIONS' && !Object.values(OrderStatus).includes(status)) throw new BadRequestException('Invalid order status')
        if (reference !== undefined && (typeof reference !== 'string' || reference.length > 128)) throw new BadRequestException('Invalid order reference')
        const cursor = after ? await db.order.findUnique({ where: { id: input(after, 1, 128) }, select: { id: true, createdAt: true } }) : null
        if (after && !cursor) throw new BadRequestException('Invalid order cursor')
        const gte = from ? new Date(input(from, 24, 24)) : undefined
        const lt = until ? new Date(input(until, 24, 24)) : undefined
        if (Number.isNaN(gte?.getTime()) || Number.isNaN(lt?.getTime()) || (gte && lt && !(gte < lt))) throw new BadRequestException('Invalid date range')
        const orders = await db.order.findMany({
            where: {
                createdAt: { gte, lt },
                status: status && status !== 'EXCEPTIONS' ? status : undefined,
                AND: [
                    ...(status === 'EXCEPTIONS' ? [{ OR: [{ status: 'REVIEW' as const }, { procurementNeedsReview: true }] }] : []),
                    ...(reference ? [{ OR: [{ id: reference }, { tradeNo: reference }, { requestNo: reference }, { payment: { reference } }, { payment: { id: reference } }] }] : []),
                    ...(cursor ? [{ OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }] : [])
                ]
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: page === '1' ? 21 : 100,
            omit: { delivery: true, key: true },
            include: {
                payment: { omit: { key: true } },
                quote: { select: { name: true, race: true, quantity: true, unitPrice: true, total: true, cost: true, currency: true, agentId: true, agentPricing: true } },
                refunds: { select: { reference: true, amount: true, quantity: true } }
            }
        })
        const requestIds = new Set((await db.operationAudit.findMany({
            where: { id: { in: orders.map(order => alipayRefundRequestId(order.id)) }, action: 'order.REQUEST_ALIPAY_REFUND' },
            select: { id: true }
        })).map(audit => audit.id))
        const rows = orders.slice(0, page === '1' ? 20 : 100).map(order => {
            const requestId = alipayRefundRequestId(order.id)
            return { ...order, alipayRefundRequestId: requestIds.has(requestId) ? requestId : null }
        })
        return page === '1' ? { rows, next: orders.length > 20 ? rows[19].id : null } : rows
    }

    @Post('orders/:id/payment-query')
    async queryOrderPayment(@Headers('cookie') cookie: string, @Param('id') orderId: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        if (!alipay) throw new ServiceUnavailableException('Alipay is unavailable')
        const payment = await db.payment.findFirst({ where: { orderId, ...alipayMerchant(alipay) }, select: { id: true } })
        if (!payment) throw new NotFoundException()
        const result = await queryAlipay(alipay, payment.id)
            .catch(() => { throw new ServiceUnavailableException('Alipay trade verification is unavailable') })
        if (result.code === '40004' && result.sub_code === 'ACQ.TRADE_NOT_EXIST') return { tradeStatus: 'NOT_FOUND' }
        if (!matchesAlipayTrade(alipay, payment.id, result)) throw new ServiceUnavailableException('Alipay trade verification is unavailable')
        await recordAlipay(alipay, result)
        return { tradeStatus: result.trade_status }
    }

    @Get('agents')
    async agents(@Headers('cookie') cookie: string, @Query('page') value?: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const page = value === undefined ? 1 : productId(input(value, 1, 6))
        const where = { role: 'AGENT' } as const
        const [rows, total] = await db.$transaction([
            db.user.findMany({ where, orderBy: { email: 'asc' }, skip: (page - 1) * 20, take: 20,
                select: { ...accountFields, _count: { select: { customers: true } } } }),
            db.user.count({ where })
        ], { isolationLevel: 'RepeatableRead' })
        return { rows: rows.map(({ _count, ...account }) => ({ ...account, customers: _count.customers })), total }
    }

    @Get('accounts')
    async account(@Headers('cookie') cookie: string, @Query('email') email: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const account = await db.user.findUnique({ where: { email: emailInput(email) }, select: accountFields })
        return { account: account && { ...account, role: effectiveRole(account) } }
    }

    @Post('accounts/:id/agent')
    async changeAgent(@Headers('cookie') cookie: string, @Param('id') id: string, @Body('enabled') enabled: unknown) {
        const operator = (await requireRole(cookie, 'SUPER_ADMIN')).id
        if (typeof enabled !== 'boolean') throw new BadRequestException()
        return db.$transaction(async (tx) => {
            const target = await lockUser(tx, input(id, 1, 64))
            if (!target) throw new NotFoundException()
            if (target.agentId || !target.emailVerifiedAt || effectiveRole(target) === 'SUPER_ADMIN') throw new ForbiddenException('Account is not eligible')
            const role = enabled ? 'AGENT' : 'CUSTOMER'
            if (effectiveRole(target) === role) {
                const account = await tx.user.findUniqueOrThrow({ where: { id }, select: accountFields })
                return { ...account, role }
            }
            if (enabled) {
                await tx.$queryRaw`SELECT p.id FROM "Product" p JOIN "AgentProductPrice" a ON a."productId" = p.id
                    WHERE a."agentId" = ${id} ORDER BY p.id FOR NO KEY UPDATE OF p`
                await tx.$executeRaw`UPDATE "AgentProductPrice" a SET price = p.price, revision = ${randomUUID()}
                    FROM "Product" p WHERE a."agentId" = ${id} AND a."productId" = p.id AND a.price < p.price`
            }
            const account = await tx.user.update({ where: { id }, data: { role, inviteCode: enabled ? token() : null }, select: accountFields })
            await tx.operationAudit.create({ data: { operator, action: enabled ? 'agent.enable' : 'agent.disable', details: { userId: id } } })
            return account
        })
    }
}

const agentProductSelect = { id: true, name: true, price: true, revision: true } as const

function agentProductView(
    product: Prisma.ProductGetPayload<{ select: typeof agentProductSelect }>,
    custom?: { price: Prisma.Decimal; revision: string } | null
) {
    return {
        id: product.id,
        name: product.name,
        currency: shopCurrency(),
        mainPrice: product.price.toFixed(2),
        customPrice: custom?.price.toFixed(2) ?? null,
        price: effectivePrice(product.price, custom?.price).toFixed(2),
        version: digest(`${product.revision}:${custom?.revision ?? ''}`)
    }
}

@Controller('agent')
class Agent {
    @Get('me')
    async me(@Headers('cookie') cookie: string) {
        const user = await requireRole(cookie, 'AGENT')
        return { invitation: '/?ref=' + user.inviteCode }
    }

    @Get('products')
    async products(@Headers('cookie') cookie: string) {
        const user = await requireRole(cookie, 'AGENT')
        const rows = await db.product.findMany({
            where: { published: true, ...availableUpstream },
            orderBy: { id: 'asc' },
            select: { ...agentProductSelect, agentPrices: { where: { agentId: user.id }, select: { price: true, revision: true } } }
        })
        return rows.map(({ agentPrices, ...product }) => agentProductView(product, agentPrices[0]))
    }

    @Post('products/:id/price')
    setPrice(@Headers('cookie') cookie: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        if (!body || Object.keys(body).some((key) => key !== 'price' && key !== 'version')) throw new BadRequestException()
        return this.updatePrice(cookie, productId(id), input(body.version, 64, 64), amount(body.price))
    }

    @Post('products/:id/price/clear')
    clearPrice(@Headers('cookie') cookie: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        if (!body || Object.keys(body).some((key) => key !== 'version')) throw new BadRequestException()
        return this.updatePrice(cookie, productId(id), input(body.version, 64, 64))
    }

    private async updatePrice(cookie: string, productId: number, version: string, price?: Prisma.Decimal) {
        const user = await requireRole(cookie, 'AGENT')
        return db.$transaction(async (tx) => {
            const agent = await lockUser(tx, user.id)
            if (agent?.role !== 'AGENT') throw new ForbiddenException()
            const product = await lockProduct(tx, productId)
            if (!product?.published || product.upstreamOffShelf) throw new NotFoundException()
            const where = { agentId_productId: { agentId: user.id, productId } }
            const old = await tx.agentProductPrice.findUnique({ where })
            const current = agentProductView(product, old)
            if (current.version !== version) conflict()
            if (!old && !price) return current
            if (price?.lt(product.price)) throw new BadRequestException('Price is below the main store price')
            const saved = price
                ? await tx.agentProductPrice.upsert({
                      where,
                      create: { agentId: user.id, productId, price },
                      update: { price, revision: randomUUID() }
                  })
                : null
            if (!saved && old) await tx.agentProductPrice.delete({ where })
            await tx.operationAudit.create({
                data: {
                    operator: user.id,
                    action: 'agent.price',
                    details: { productId, oldPrice: old?.price.toFixed(2) ?? null, price: price?.toFixed(2) ?? null }
                }
            })
            return agentProductView(product, saved)
        })
    }

    @Get('notifications')
    async notifications(@Headers('cookie') cookie: string, @Query('cursor') cursor?: string, @Query('unread') unread?: string) {
        const user = await requireRole(cookie, 'AGENT')
        const after =
            cursor === undefined
                ? null
                : await db.priceChangeNotification.findFirst({
                      where: { id: input(cursor, 1, 64), recipientId: user.id },
                      select: { id: true, createdAt: true }
                  })
        if (cursor !== undefined && !after) throw new NotFoundException()
        const where = {
            recipientId: user.id,
            readAt: unread === '1' ? null : undefined,
            OR: after ? [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] : undefined
        }
        const [rows, unreadCount] = await Promise.all([
            db.priceChangeNotification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21 }),
            db.priceChangeNotification.count({ where: { recipientId: user.id, readAt: null } })
        ])
        const products = await db.product.findMany({
            where: { id: { in: rows.map((row) => row.productId) }, published: true },
            select: { id: true, upstreamCode: true }
        })
        const codes = new Map(products.map((product) => [product.id, product.upstreamCode]))
        const list = rows.slice(0, 20).map(({ id, productId, productName, upstreamCode, oldPrice, newPrice, currency, createdAt, readAt }) => ({
            id,
            productName,
            oldPrice: oldPrice.toFixed(2),
            newPrice: newPrice.toFixed(2),
            currency,
            createdAt,
            readAt,
            productId: codes.get(productId) === upstreamCode ? productId : null
        }))
        return { list, unreadCount, nextCursor: rows.length > 20 ? list[19].id : null }
    }

    @Post('notifications/:id/read')
    async read(@Headers('cookie') cookie: string, @Param('id') id: string) {
        const recipient = await requireRole(cookie, 'AGENT')
        return db.$transaction(async (tx) => {
            if ((await lockUser(tx, recipient.id))?.role !== 'AGENT') throw new ForbiddenException()
            const where = { id: input(id, 1, 64), recipientId: recipient.id }
            await tx.priceChangeNotification.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } })
            const notification = await tx.priceChangeNotification.findFirst({ where, select: { id: true, readAt: true } })
            if (!notification) throw new NotFoundException()
            return notification
        })
    }
}

@Controller('health')
class Health {
    @Get('live')
    liveness() { return { alive: true } }

    /** 公开检查 API 能否访问数据库，供部署探针判断服务是否就绪。 */
    @Get()
    async readiness() {
        try {
            await db.$queryRaw`SELECT p."racePrices", p."disabledRaces", p."upstreamOffShelf", a."contentMarkup", s.race
                FROM "Product" p CROSS JOIN "SiteAnnouncement" a CROSS JOIN "OrderSnapshot" s
                CROSS JOIN "EmailChallenge" CROSS JOIN "AuthRateBucket" CROSS JOIN "TrustedBrowser" CROSS JOIN "BackgroundTask" LIMIT 0`
            return { ready: true }
        } catch {
            throw new ServiceUnavailableException('Database unavailable')
        }
    }
}

@Module({ controllers: [Auth, Shop, Operations, Agent, Accounts, Finance, SocialAccounts, Health] })
class App {}

async function bootstrap() {
    if (process.env.NODE_ENV === 'production' && process.env.SHOP_SANDBOX === '1') throw new Error('Sandbox must run outside production')
    const procurement = process.env.PROCUREMENT_ENABLED === '1'
    const procurementPayments = alipay ? alipayMerchant(alipay) : { provider: 'SANDBOX' as const }
    if (procurement) {
        if (!alipay && !sandboxPaymentsEnabled()) throw new Error('Procurement requires a configured payment provider')
        const upstreamUrl = new URL(process.env.MALL_API_BASE ?? 'https://dayuai.shop')
        if (alipay?.provider === 'ALIPAY') {
            if (upstreamUrl.protocol !== 'https:') throw new Error('Production procurement requires an HTTPS upstream')
        } else if (!['127.0.0.1', 'localhost', '[::1]'].includes(upstreamUrl.hostname)) {
            throw new Error('Sandbox procurement requires a local upstream')
        }
    }
    if (procurement && (!/^[a-f0-9]{64}$/i.test(process.env.DELIVERY_KEY ?? '') || !process.env.MALL_APP_ID || !process.env.MALL_APP_KEY)) {
        throw new Error('Procurement requires upstream credentials and DELIVERY_KEY')
    }
    await db.$connect()
    if (process.argv.includes('--worker')) {
        const disconnect = () => { void db.$disconnect().finally(() => process.exit()) }
        process.once('SIGTERM', disconnect)
        process.once('SIGINT', disconnect)
        startBackgroundTasks(procurement, procurementPayments, true)
        return
    }
    const app = await NestFactory.create(App, { rawBody: true })
    if (process.env.NODE_ENV === 'production' && (process.env.HOST ?? '127.0.0.1') === '127.0.0.1') {
        app.getHttpAdapter().getInstance().set('trust proxy', 'loopback')
    }
    app.setGlobalPrefix('api/v1')
    const cleanup = setInterval(() => {
        for (const [key, entry] of attempts) if (entry.until <= Date.now()) attempts.delete(key)
    }, 60_000)
    cleanup.unref()
    app.use((req: Request, res: Response, next: () => void) => {
        res.setHeader('Cache-Control', 'no-store')
        if (req.method === 'POST' && req.headers.cookie?.includes('dayu_session=') && !/^\/api\/v1\/webhooks\//i.test(req.path)) {
            const configured = process.env.SHOP_PUBLIC_URL
            const expected = configured && URL.canParse(configured) ? new URL(configured).origin : null
            const origin = req.headers.origin
            const localOrigin =
                process.env.NODE_ENV !== 'production' &&
                origin &&
                /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) &&
                new URL(origin).host === req.headers.host
            if (!origin || (origin !== expected && !localOrigin)) return res.status(403).json({ message: 'Invalid request origin' })
        }
        if (req.method === 'POST' && /^\/api\/v1\/auth\/(login|register|verify|reset|password)(\/request)?\/?$/i.test(req.path)) {
            if (!req.is('application/json')) return res.status(415).json({ message: 'JSON required' })
            const shared = emailCodesEnabled() && /^\/api\/v1\/auth\/(login|register(?:\/request)?|reset\/request)\/?$/i.test(req.path)
            if (!shared && !withinRateLimit('auth-ip:' + req.ip, 10)) return res.status(429).json({ message: 'Try again later' })
        }
        if (req.method === 'POST' && /^\/api\/v1\/(quotes|orders(?:\/[^/]+\/payments)?)\/?$/i.test(req.path)) {
            if (!withinRateLimit('checkout-ip:' + req.ip, 180)) return res.status(429).json({ message: 'Try again later' })
        }
        if (req.method === 'POST' && /^\/api\/v1\/webhooks\/payments\/alipay\/?$/i.test(req.path)) {
            if (Number(req.headers['content-length']) > 16_384) return res.status(413).json({ message: 'Payment notification is too large' })
            if (!withinRateLimit('alipay-webhook-ip:' + req.ip, 600)) return res.status(429).json({ message: 'Try again later' })
        }
        next()
    })
    await app.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1')
    if (process.env.SHOP_BACKGROUND_WORKER !== 'external') startBackgroundTasks(procurement, procurementPayments, false)
}

function startBackgroundTasks(procurement: boolean, procurementPayments: NonNullable<Parameters<typeof runWorker>[0]>, persistent: boolean) {
    function poll(name: string, run: () => Promise<unknown>, interval: number, immediate: boolean) {
        async function tick() {
            try {
                await run()
                if (name !== 'catalog') await record({ lastSucceeded: new Date() })
            } catch (error) {
                if (!(error instanceof CatalogSyncInProgress)) console.error(name + ' polling failed')
                if (name !== 'catalog') await record({ lastFailed: new Date() }).catch(() => {})

            } finally {
                schedule()
            }
        }
        function record(data: { lastSucceeded?: Date; lastFailed?: Date }) {
            return db.backgroundTask.upsert({ where: { name }, create: { name, ...data }, update: data })
        }
        function schedule() {
            const timer = setTimeout(() => void tick(), interval)
            if (!persistent) timer.unref()
        }
        if (immediate) void tick()
        else schedule()
    }
    if (process.env.MALL_APP_ID && process.env.MALL_APP_KEY) poll('catalog', syncCatalog, 60_000, false)
    if (procurement) poll('procurement', () => runWorker(procurementPayments), 5_000, true)
    if (alipay) {
        const config = alipay
        poll('alipay', () => reconcileAlipay(config), 10_000, true)
    }

}

void bootstrap()
