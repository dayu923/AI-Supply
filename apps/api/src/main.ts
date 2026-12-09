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
import { upstream } from './upstream'
import { Accounts, Finance, rewardTerms } from './settlement'
import { SocialAccounts } from './social'
import { runWorker } from './worker'
import { mailConfigured, sendAccountLink } from './account-email'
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
const adminProductFields = { ...baseProductFields, upstreamCode: true, upstreamCost: true, published: true, revision: true } satisfies Prisma.ProductSelect
const announcementFields = { title: true, content: true, enabled: true, version: true } as const
const checkoutProductFields = { id: true, upstreamCode: true, name: true, published: true, price: true, revision: true } as const
const purchaseAcknowledgement = '我已经查看并且阅读商品详情和注意事项'

function jsonObject(value: Prisma.JsonValue | undefined): Prisma.JsonObject | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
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
type QuoteProof = { id: string; userId: string; productId: number; quantity: number; cost: string; version: string; expiresAt: number }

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
    agent: Pick<User, 'id' | 'role' | 'inviteCode'> | null, quantity: number
) {
    const agentPricing = agent?.role === 'AGENT'
    const custom = agentPricing
        ? await client.agentProductPrice.findUnique({ where: { agentId_productId: { agentId: agent.id, productId: product.id } } })
        : null
    const unitPrice = effectivePrice(product.price, custom?.price)
    const currency = shopCurrency()
    const snapshot = {
        userId: user.id, productId: product.id, code: product.upstreamCode, name: product.name, quantity,
        unitPrice, total: unitPrice.times(quantity), currency, mainPrice: product.price, agentId: user.agentId, agentPricing,
        ...rewardTerms(user, agentPricing, unitPrice, product.price, quantity, currency)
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
    /** 在开放注册时创建邮箱账户。配置邮件服务后发送验证链接。 */
    @Post('register')
    async register(@Body() body: Record<string, unknown>) {
        if (process.env.SHOP_SANDBOX !== '1' && process.env.SHOP_OPEN_REGISTRATION !== '1')
            throw new ServiceUnavailableException('Registration is currently closed')
        const verificationRequired = mailConfigured()
        if (process.env.NODE_ENV === 'production' && !verificationRequired) throw new ServiceUnavailableException('Account email is unavailable')
        const email = emailInput(body?.email)
        const hash = await passwordHash(input(body?.password, 12, 128))
        let user
        try {
            user = await db.$transaction(async (tx) => {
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
                return tx.user.create({ data: { email, passwordHash: hash, agentId, referrerId }, select: { id: true, email: true } })
            })
        } catch (error) {
            if (unique(error)) conflict()
            throw error
        }
        if (verificationRequired) await sendAccountLink(email, 'verify')
        return { ...user, verificationRequired }
    }

    /** 按邮箱申请重发验证链接，发送受冷却时间限制。 */
    @Post('verify/request')
    async requestVerification(@Body('email') email: unknown) {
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
    async requestReset(@Body('email') email: unknown) {
        await sendAccountLink(emailInput(email), 'reset')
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
        })
        return { ok: true }
    }

    /** 校验邮箱和密码，在要求验证时检查邮箱状态，并通过 Cookie 建立会话。 */
    @Post('login')
    @HttpCode(200)
    async login(@Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
        const user = await db.user.findUnique({ where: { email: emailInput(body?.email) } })
        const [salt, expected] = user?.passwordHash.split(':') ?? ['dummy', '']
        const hash = ((await derive(input(body?.password, 1, 128), salt, 64)) as Buffer).toString('hex')
        if (!user || !compare(hash, expected)) throw new UnauthorizedException('Invalid credentials')
        if ((process.env.NODE_ENV === 'production' || mailConfigured()) && !user.emailVerifiedAt) throw new ForbiddenException('Email verification required')
        const secret = token()
        await db.$transaction(async (tx) => {
            const current = await tx.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash: user.passwordHash } })
            if (!current.count) throw new UnauthorizedException('Invalid credentials')
            await tx.session.create({ data: { tokenHash: digest(secret), userId: user.id, expiresAt: new Date(Date.now() + sessionAge * 1000) } })
        })
        res.setHeader('Set-Cookie', `dayu_session=${secret}; Max-Age=${sessionAge}; ${cookieFlags()}`)
        return { id: user.id, email: user.email, role: effectiveRole(user) }
    }

    /** 通过会话 Cookie 读取当前登录用户的 ID 和邮箱。 */
    @Get('me')
    async me(@Headers('cookie') cookie?: string) {
        const { user } = await session(cookie)
        return { id: user.id, email: user.email, role: user.role }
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

let catalogSync: Promise<number> | undefined
const storefrontWhere = { published: true, storefrontCost: { lte: db.product.fields.price } } satisfies Prisma.ProductWhereInput

function syncCatalog() {
    return (catalogSync ??= refreshStorefront().finally(() => {
        catalogSync = undefined
    }))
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
                data: { published: false, upstreamDetail: Prisma.DbNull, storefrontCost: null, revision: { increment: 1 } }
            })
            if (changed.count) await tx.agentProductPrice.deleteMany({ where: { productId: row.id } })
            const { price, ...metadata } = row
            await tx.product.upsert({ where: { id: row.id }, create: { ...metadata, price }, update: metadata })
        }
    })
    return rows.length
}

async function liveCost(code: string, quantity = 1) {
    const valuation = await upstream<{ price: unknown }>('valuation', { code, num: quantity, card_id: 0 })
    return amount(valuation?.price, 6)
}

async function platformCost(product: { upstreamCode: string; price: Prisma.Decimal }) {
    const cost = await liveCost(product.upstreamCode)
    return product.price.gte(cost) ? cost : null
}

const pendingSupplierQuotes = new Map<string, Promise<Prisma.Decimal | null>>()

function supplierQuoteCost(product: CheckoutProduct, quantity: number) {
    const key = JSON.stringify([product.upstreamCode, product.price, quantity])
    const pending = pendingSupplierQuotes.get(key)
    if (pending) return pending
    const request = (async () => {
        const singleCost = await platformCost(product)
        if (!singleCost) return null
        const [, cost] = await Promise.all([
            upstream('inventoryState', { num: quantity, card_id: 0, shared_code: product.upstreamCode }),
            quantity === 1 ? singleCost : liveCost(product.upstreamCode, quantity)
        ])
        return cost
    })().finally(() => pendingSupplierQuotes.delete(key))
    pendingSupplierQuotes.set(key, request)
    return request
}

async function refreshStorefront() {
    const count = await importCatalog()
    const products = await db.product.findMany({
        where: { published: true }, select: { id: true, upstreamCode: true, revision: true, storefrontCost: true }
    })
    for (let offset = 0; offset < products.length; offset += 6) {
        const batch = products.slice(offset, offset + 6)
        await Promise.all(
            batch.map(async ({ id, upstreamCode, revision, storefrontCost }) => {
                let cost: Prisma.Decimal
                try {
                    cost = await liveCost(upstreamCode)
                } catch {
                    return
                }
                if (!storefrontCost?.eq(cost)) await db.product.updateMany({
                    where: { id, upstreamCode, revision, published: true }, data: { storefrontCost: cost }
                })
            })
        )
    }
    return count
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
            where: { id, published: true },
            select: { ...productFields, upstreamCode: true, upstreamDetail: true, revision: true }
        })
        if (!row) throw new NotFoundException()
        const { upstreamCode, upstreamDetail, revision, ...product } = row
        const [cost, detailResponse] = await Promise.all([
            platformCost(row), upstream<Prisma.JsonValue>('item', { code: upstreamCode }).catch(() => null)
        ])
        if (!cost) throw new NotFoundException()
        const where = { id, upstreamCode, published: true, revision }
        if (!(await db.product.findFirst({ where, select: { id: true } }))) throw new NotFoundException()
        const fresh = jsonObject(detailResponse)
        if (fresh) {
            await db.product.updateMany({
                where: { ...where, OR: [{ upstreamDetail: { equals: Prisma.DbNull } }, { NOT: { upstreamDetail: { equals: fresh } } }] },
                data: { upstreamDetail: fresh }
            })
        }
        const detail = fresh ?? jsonObject(upstreamDetail)
        const description = detail?.description ?? jsonObject(product.upstreamCatalog)?.description
        return {
            ...publicProduct(
                { ...product, price: effectivePrice(product.price, (await activePrices(await customerAgent(cookie, ref), [id])).get(id)) },
                detail
            ),
            sellerName: process.env.SHOP_SELLER_NAME || null,
            salesTerms: process.env.SHOP_SALES_TERMS || null,
            refundTerms: process.env.SHOP_REFUND_TERMS || null,
            checkoutAvailable: Boolean(checkoutChannel(shopCurrency(), product.price)),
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
        if (!body || Object.keys(body).some((key) => !['productId', 'quantity'].includes(key))) throw new BadRequestException('Unsupported quote fields')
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
        const product = await db.product.findFirst({ where: { id: productId, published: true }, select: checkoutProductFields })
        if (!product) throw new NotFoundException()
        const cost = await supplierQuoteCost(product, quantity)
        if (!cost) throw new NotFoundException('Product is unavailable')
        const current = await db.product.findUnique({ where: { id: productId }, select: checkoutProductFields })
        if (!current?.published || current.revision !== product.revision || current.upstreamCode !== product.upstreamCode) conflict()
        const agent = user.agentId
            ? await db.user.findUnique({ where: { id: user.agentId }, select: { id: true, role: true, inviteCode: true } })
            : null
        const { snapshot, version } = await checkoutTerms(db, user, current, agent, quantity)
        const { unitPrice, total, currency } = snapshot
        if (procurementBudget(snapshot).lt(cost)) throw new ServiceUnavailableException('Retail price needs review')
        if (alipay && !checkoutChannel(currency, total)) throw new BadRequestException('Amount exceeds the Alipay checkout limit')
        const idempotencyKey = randomUUID()
        const expiresAt = Date.now() + 5 * 60_000
        const proof: QuoteProof = { id: idempotencyKey, userId, productId, quantity, cost: cost.toString(), version, expiresAt }
        const quoteId = encryptDelivery(JSON.stringify(proof), 'quote')
        const where = { userId_productId: { userId, productId } }
        const samePrice = (row: { unitPrice: Prisma.Decimal; currency: string } | null) => row?.unitPrice.eq(unitPrice) && row.currency === currency
        if (!samePrice(await db.quote.findUnique({ where }))) {
            await db.$transaction(async (tx) => {
                const lockedAgent = user.agentId ? await lockUser(tx, user.agentId) : null
                const lockedProduct = await lockProduct(tx, productId)
                if (!lockedProduct?.published || (await checkoutTerms(tx, user, lockedProduct, lockedAgent, quantity)).version !== version) conflict()
                const stored = await tx.quote.findUnique({ where })
                if (samePrice(stored)) return
                if (stored) await tx.quote.update({ where, data: { unitPrice, currency } })
                else await tx.quote.create({ data: { userId, productId, unitPrice, currency } })
            })
        }
        return { quoteId, idempotencyKey, unitPrice: unitPrice.toFixed(2), total: total.toFixed(2), currency, expiresAt: new Date(expiresAt) }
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
                if (!product?.published || proof.expiresAt <= Date.now()) conflict()
                const { snapshot, version } = await checkoutTerms(tx, user, product, agent, proof.quantity)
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
        const content = input(body.content, 0, 6000).trim()
        if (enabled && (!title || !content)) throw new BadRequestException('Title and content are required to publish')
        return db.$transaction(async (tx) => {
            const data = { title, content, enabled, version: randomUUID() }
            const announcement = await tx.siteAnnouncement.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data, select: announcementFields })
            await tx.operationAudit.create({ data: { operator, action: 'announcement.update', details: { enabled } } })
            return { announcement }
        })
    }

    /** 校验顶级管理员身份后手动同步上游目录，返回导入数量并记录审计。 */
    @Post('catalog/sync')
    async sync(@Headers('cookie') cookie: string) {
        const operator = (await requireRole(cookie, 'SUPER_ADMIN')).id
        const count = await syncCatalog()
        await db.operationAudit.create({ data: { operator, action: 'catalog.sync', details: { count } } })
        return { count }
    }

    /** 校验顶级管理员身份后查询已配置上游账号的店铺信息和余额。 */
    @Get('upstream/balance')
    async balance(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        return upstream('connect')
    }

    /** 校验顶级管理员身份后读取本地商品目录，包含未上架商品。 */
    @Get('products')
    async products(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const rows = await db.product.findMany({ orderBy: { id: 'asc' }, select: { ...adminProductFields, upstreamCatalog: true } })
        return rows.map(({ upstreamCatalog, ...product }) => ({ ...product, stock: stockCount(jsonObject(upstreamCatalog)?.stock) }))
    }

    /** 校验顶级管理员身份后查询实时单件成本和库存，并返回向上取整到分的最低零售价。 */
    @Get('products/:id/cost')
    async cost(@Headers('cookie') cookie: string, @Param('id') value: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const product = await db.product.findUnique({ where: { id: productId(value) }, select: { upstreamCode: true } })
        if (!product) throw new NotFoundException()
        const [cost, inventory] = await Promise.all([
            liveCost(product.upstreamCode),
            upstream<{ stock: unknown }>('stock', { code: product.upstreamCode }).catch(() => null)
        ])
        return {
            cost: cost.toString(),
            minimumPrice: cost.toDecimalPlaces(2, Prisma.Decimal.ROUND_CEIL).toFixed(2),
            stock: stockCount(inventory?.stock)
        }
    }

    /** 校验顶级管理员身份后更新零售价和上下架状态。上架时复查实时成本，成功后记录审计。 */
    @Post('products/:id')
    async publish(@Headers('cookie') cookie: string, @Param('id') value: string, @Body() body: Record<string, unknown>) {
        const operator = (await requireRole(cookie, 'SUPER_ADMIN')).id
        const id = productId(value)
        if (typeof body?.published !== 'boolean') throw new BadRequestException()
        const published = body.published
        const price = !published && body.price === undefined ? undefined : amount(body.price)
        if (body.revision !== undefined && (typeof body.revision !== 'number' || !Number.isInteger(body.revision) || body.revision < 0)) {
            throw new BadRequestException('Invalid product revision')
        }
        const current = await db.product.findUnique({ where: { id }, select: { upstreamCode: true, revision: true } })
        if (!current) throw new NotFoundException()
        const storefrontCost = price ? await liveCost(current.upstreamCode) : undefined
        if (price && storefrontCost && price.lt(storefrontCost)) {
            throw new BadRequestException('Retail price is below the current upstream cost')
        }
        return db.$transaction(async (tx) => {
            const previous = await lockProduct(tx, id)
            if (!previous) throw new NotFoundException()
            const priceChanged = price !== undefined && !price.eq(previous.price)
            if (previous.upstreamCode !== current.upstreamCode) conflict()
            if (previous.revision !== current.revision || (body.revision !== undefined && previous.revision !== body.revision)) {
                if (priceChanged || published !== previous.published) conflict()
                return tx.product.findUniqueOrThrow({ where: { id }, select: adminProductFields })
            }
            const product = await tx.product.update({
                where: { id },
                select: adminProductFields,
                data: { published, price, storefrontCost, revision: priceChanged || published !== previous.published ? { increment: 1 } : undefined }
            })
            const audit = await tx.operationAudit.create({
                data: {
                    operator,
                    action: 'product.update',
                    details: { id, published, previousPrice: previous.price.toFixed(2), price: product.price.toFixed(2) }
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
    async audit(@Headers('cookie') cookie: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        return db.operationAudit.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
    }

    /** 校验顶级管理员身份后按状态或交易编号查询最近 100 笔匹配订单，供运营核对。 */
    @Get('orders')
    async orders(@Headers('cookie') cookie: string, @Query('reference') reference?: string, @Query('status') status?: OrderStatus | 'EXCEPTIONS') {
        await requireRole(cookie, 'SUPER_ADMIN')
        if (status && status !== 'EXCEPTIONS' && !Object.values(OrderStatus).includes(status)) throw new BadRequestException('Invalid order status')
        if (reference !== undefined && (typeof reference !== 'string' || reference.length > 128)) throw new BadRequestException('Invalid order reference')
        const orders = await db.order.findMany({
            where: {
                status: status && status !== 'EXCEPTIONS' ? status : undefined,
                AND: [
                    ...(status === 'EXCEPTIONS' ? [{ OR: [{ status: 'REVIEW' as const }, { procurementNeedsReview: true }] }] : []),
                    ...(reference ? [{ OR: [{ id: reference }, { tradeNo: reference }, { requestNo: reference }, { payment: { reference } }, { payment: { id: reference } }] }] : [])
                ]
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
            omit: { delivery: true, key: true },
            include: {
                payment: { omit: { key: true } },
                quote: { select: { name: true, quantity: true, unitPrice: true, total: true, cost: true, currency: true, agentId: true, agentPricing: true } },
                refunds: { select: { reference: true, amount: true, quantity: true } }
            }
        })
        const requestIds = new Set((await db.operationAudit.findMany({
            where: { id: { in: orders.map(order => alipayRefundRequestId(order.id)) }, action: 'order.REQUEST_ALIPAY_REFUND' },
            select: { id: true }
        })).map(audit => audit.id))
        return orders.map(order => {
            const requestId = alipayRefundRequestId(order.id)
            return { ...order, alipayRefundRequestId: requestIds.has(requestId) ? requestId : null }
        })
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
            where: { published: true },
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
            if (!product?.published) throw new NotFoundException()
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
    /** 公开检查 API 能否访问数据库，供部署探针判断服务是否就绪。 */
    @Get()
    async readiness() {
        try {
            await db.$queryRaw`SELECT 1`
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
            if (!withinRateLimit('auth-ip:' + req.ip, 10)) return res.status(429).json({ message: 'Try again later' })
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
    if (process.env.MALL_APP_ID && process.env.MALL_APP_KEY) {
        const refresh = async () => {
            try {
                await syncCatalog()
            } catch {
                console.error('Storefront refresh failed')
            } finally {
                setTimeout(() => void refresh(), 60_000).unref()
            }
        }
        setTimeout(() => void refresh(), 60_000).unref()
    }
    if (procurement) {
        const tick = async () => {
            try {
                await runWorker(procurementPayments)
            } catch {
                console.error('Procurement polling failed')
            }
            setTimeout(() => void tick(), 5000).unref()
        }
        void tick()
    }
    if (alipay) {
        const config = alipay
        const tick = async () => {
            try {
                await reconcileAlipay(config)
            } catch {
                console.error('Alipay polling failed')
            } finally {
                setTimeout(() => void tick(), 10_000).unref()
            }
        }
        void tick()
    }
}

void bootstrap()
