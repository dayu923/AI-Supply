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
    Patch,
    Post,
    Query,
    RawBodyRequest,
    Req,
    Res,
    ServiceUnavailableException,
    UnauthorizedException,
    Logger
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { OrderStatus, Prisma } from '../generated/prisma'
import { createHmac, randomInt } from 'node:crypto'
import type { Request, Response } from 'express'
import { admin, amount, compare, conflict, db, decryptDelivery, derive, digest, input, operators, session, token, unique } from './store'
import { upstream } from './upstream'
import { runWorker } from './worker'
import { mailConfigured, sendAccountLink } from './account-email'

const baseProductFields = { id: true, categoryId: true, categoryName: true, name: true, cover: true, price: true } as const
const productFields = { ...baseProductFields, upstreamCatalog: true } satisfies Prisma.ProductSelect
const adminProductFields = { ...baseProductFields, upstreamCode: true, upstreamCost: true, published: true } satisfies Prisma.ProductSelect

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
            user = await db.user.create({ data: { email, passwordHash: hash }, select: { id: true, email: true } })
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
        return { id: user.id, email: user.email }
    }

    /** 通过会话 Cookie 读取当前登录用户的 ID 和邮箱。 */
    @Get('me')
    async me(@Headers('cookie') cookie?: string) {
        const { user } = await session(cookie)
        return { id: user.id, email: user.email }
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

function orderView(row: Prisma.OrderGetPayload<{ include: { quote: true; payment: true } }>) {
    return {
        id: row.id,
        status: row.status,
        name: row.quote.name,
        quantity: row.quote.quantity,
        total: row.quote.total.toFixed(2),
        currency: row.quote.currency,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        paymentId: row.payment?.id,
        checkoutAvailable: sandboxPaymentsEnabled()
    }
}

let catalogSync: Promise<number> | undefined
let storefrontRefresh: Promise<number[]> | undefined

function syncCatalog() {
    return (catalogSync ??= importCatalog().finally(() => {
        catalogSync = undefined
    }))
}

async function importCatalog() {
    const catalog = await upstream<Prisma.JsonValue>('items')
    if (!Array.isArray(catalog)) throw new ServiceUnavailableException('Unexpected upstream catalog format')
    const rows: Prisma.ProductCreateManyInput[] = []
    for (const entry of catalog) {
        const category = jsonObject(entry)
        if (!category || (category.children != null && !Array.isArray(category.children))) {
            throw new ServiceUnavailableException('Unexpected upstream catalog format')
        }
        const categoryId = Number(category.id)
        if (!Number.isInteger(categoryId) || categoryId < 1 || categoryId > 2147483647 || typeof category.name !== 'string') continue
        for (const entry of category.children ?? []) {
            const item = jsonObject(entry)
            if (!item) throw new ServiceUnavailableException('Unexpected upstream catalog format')
            const id = Number(item.id)
            if (!Number.isInteger(id) || id < 1 || id > 2147483647 || typeof item.code !== 'string' || !item.code || typeof item.name !== 'string') continue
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
    if (catalog.length && !rows.length) throw new ServiceUnavailableException('Unexpected upstream catalog format')
    await db.$transaction(async (tx) => {
        await tx.product.updateMany({ where: { id: { notIn: rows.map((row) => row.id) } }, data: { published: false } })
        for (const row of rows) {
            await tx.product.updateMany({
                where: { id: row.id, upstreamCode: { not: row.upstreamCode } },
                data: { published: false, upstreamDetail: Prisma.DbNull }
            })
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

function availableProducts() {
    return (storefrontRefresh ??= refreshAvailability().finally(() => {
        storefrontRefresh = undefined
    }))
}

async function refreshAvailability() {
    await syncCatalog()
    const products = await db.product.findMany({ where: { published: true }, select: { id: true, upstreamCode: true, price: true } })
    const ids: number[] = []
    for (let offset = 0; offset < products.length; offset += 6) {
        const batch = products.slice(offset, offset + 6)
        await Promise.all(
            batch.map(async (product) => {
                try {
                    if (product.price.gte(await liveCost(product.upstreamCode))) ids.push(product.id)
                } catch {
                    // Keep an unverified price out of the storefront without changing its publication state.
                }
            })
        )
    }
    return ids
}

@Controller()
class Shop {
    private readonly logger = new Logger(Shop.name)
    /** 公开返回前台分类及各分类的可展示商品数。先同步上游目录并核对成本，再按分类汇总本地商品。 */
    @Get('catalog/categories')
    async categories() {
        const rows = await db.product.groupBy({
            by: ['categoryId', 'categoryName'],
            where: { id: { in: await availableProducts() }, published: true },
            _count: true
        })
        this.logger.log('Catalog categories:', rows)
        return rows.map((row) => ({ id: row.categoryId, name: row.categoryName, commodity_count: row._count }))
    }

    /** 公开返回可展示商品的本地零售价和币种，可按 categoryId 筛选。查询前同步目录并核对上游成本。 */
    @Get('catalog/products')
    async products(@Query('categoryId') category?: string) {
        const categoryId = category === undefined ? undefined : Number(category)
        if (categoryId !== undefined && (!Number.isInteger(categoryId) || categoryId <= 0 || categoryId > 2147483647)) throw new BadRequestException()
        return db.product
            .findMany({ where: { id: { in: await availableProducts() }, categoryId, published: true }, select: productFields, orderBy: { id: 'asc' } })
            .then((rows) => rows.map((row) => publicProduct(row)))
    }

    /** 读取可展示商品的上游详情并保存完整快照，返回前台展示所需字段。 */
    @Get('catalog/products/:id')
    async product(@Param('id') value: string) {
        const id = productId(value)
        if (!(await availableProducts()).includes(id)) throw new NotFoundException()
        const row = await db.product.findFirst({
            where: { id, published: true },
            select: { ...productFields, upstreamCode: true, upstreamDetail: true }
        })
        if (!row) throw new NotFoundException()
        const { upstreamCode, upstreamDetail, ...product } = row
        const fresh = jsonObject(await upstream<Prisma.JsonValue>('item', { code: upstreamCode }).catch(() => null))
        if (fresh) {
            const saved = await db.product.updateMany({ where: { id, upstreamCode, published: true }, data: { upstreamDetail: fresh } })
            if (!saved.count) throw new NotFoundException()
        }
        const detail = fresh ?? jsonObject(upstreamDetail)
        const description = detail?.description ?? jsonObject(product.upstreamCatalog)?.description
        return {
            ...publicProduct(product, detail),
            description:
                typeof description === 'string'
                    ? description
                          .replace(/<br\s*\/?>|<\/p>/gi, '\n')
                          .replace(/<[^>]*>/g, '')
                          .trim()
                    : null
        }
    }

    /** 为已登录用户核对指定商品及数量的上游库存和成本，生成五分钟内可用于下单的零售报价。 */
    @Post('quotes')
    async quote(@Headers('cookie') cookie: string, @Body() body: Record<string, unknown>) {
        const { userId } = await session(cookie)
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
        const product = await db.product.findFirst({ where: { id: productId, published: true } })
        if (!product) throw new NotFoundException()
        const fields = { num: quantity, card_id: 0 }
        await upstream('inventoryState', { ...fields, shared_code: product.upstreamCode })
        const cost = await liveCost(product.upstreamCode, quantity)
        const total = product.price.times(quantity)
        if (total.lt(cost)) throw new ServiceUnavailableException('Retail price needs review')
        const currency = shopCurrency()
        const quote = await db.quote.create({
            data: {
                userId,
                productId,
                code: product.upstreamCode,
                name: product.name,
                quantity,
                cost,
                total,
                currency,
                expiresAt: new Date(Date.now() + 5 * 60_000)
            }
        })
        return { quoteId: quote.id, total: total.toFixed(2), currency, expiresAt: quote.expiresAt }
    }

    /** 用当前用户的有效报价创建待付款订单，同一幂等键重试时复用订单。 */
    @Post('orders')
    async order(@Headers('cookie') cookie: string, @Headers('idempotency-key') header: string, @Body('quoteId') value: unknown) {
        const { userId } = await session(cookie)
        const key = idempotency(header)
        const quoteId = input(value)
        const find = () => db.order.findUnique({ where: { userId_key: { userId, key } }, include: { quote: true, payment: true } })
        let row = await find()
        if (!row) {
            const quote = await db.quote.findFirst({ where: { id: quoteId, userId, product: { published: true } } })
            if (!quote) throw new NotFoundException()
            if (quote.expiresAt <= new Date()) conflict()
            try {
                row = await db.order.create({
                    data: {
                        userId,
                        key,
                        quoteId,
                        expiresAt: new Date(Date.now() + 15 * 60_000),
                        requestNo: String(randomInt(100_000_000, 1_000_000_000)) + String(randomInt(0, 1_000_000_000)).padStart(9, '0')
                    },
                    include: { quote: true, payment: true }
                })
            } catch (error) {
                if (!unique(error)) throw error
                row = await find()
            }
        }
        if (!row || row.quoteId !== quoteId) return conflict()
        return orderView(row)
    }

    /** 为当前用户尚未过期的待付款订单创建或复用沙箱支付单。 */
    @Post('orders/:id/payments')
    async payment(@Headers('cookie') cookie: string, @Headers('idempotency-key') header: string, @Param('id') id: string) {
        if (!sandboxPaymentsEnabled()) throw new ServiceUnavailableException('Payment provider is not configured')
        const key = idempotency(header)
        const row = await this.owned(cookie, id)
        const existing =
            row.payment ??
            (await (async () => {
                if (row.status !== 'AWAITING_PAYMENT' || row.expiresAt <= new Date()) conflict()
                return db.payment.upsert({ where: { orderId: id }, create: { orderId: id, key }, update: {} })
            })())
        if (existing.key !== key) conflict()
        return { id: existing.id, provider: 'sandbox', total: row.quote.total.toFixed(2), currency: row.quote.currency }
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
            include: { quote: true, payment: true },
            take: 21
        })
        return { items: rows.slice(0, 20).map(orderView), nextCursor: rows.length > 20 ? rows[19].id : null }
    }

    private async owned(cookie: string, id: string) {
        const { userId } = await session(cookie)
        const row = await db.order.findFirst({ where: { id, userId }, include: { quote: true, payment: true } })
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
                const payment = await tx.payment.findUnique({ where: { id: input(paymentId) }, include: { order: { include: { quote: true } } } })
                if (!payment) throw new NotFoundException()
                const { order } = payment
                const ref = input(reference)
                if (!order.quote.total.eq(amount(total)) || currency !== order.quote.currency) conflict()
                if (payment.paidAt) {
                    if (payment.reference !== ref) conflict()
                    return
                }
                const now = new Date()
                const changed = await tx.order.updateMany({
                    where: { id: order.id, status: 'AWAITING_PAYMENT' },
                    data: { status: order.expiresAt > now ? 'PAID' : 'REVIEW', nextCheck: now }
                })
                if (!changed.count) conflict()
                await tx.payment.update({ where: { id: payment.id }, data: { paidAt: now, reference: ref } })
            })
        } catch (error) {
            if (!unique(error)) throw error
            const event = await db.paymentEvent.findUnique({ where: { id: eventKey } })
            if (event?.digest !== hash) conflict()
        }
        return { received: true }
    }
}

@Controller('admin')
class Operations {
    /** 校验运营密钥后手动同步上游目录，返回导入数量并记录审计。 */
    @Post('catalog/sync')
    async sync(@Headers('x-admin-key') key: string) {
        const operator = admin(key)
        const count = await syncCatalog()
        await db.operationAudit.create({ data: { operator, action: 'catalog.sync', details: { count } } })
        return { count }
    }

    /** 校验运营密钥后查询已配置上游账号的店铺信息和余额。 */
    @Get('upstream/balance')
    balance(@Headers('x-admin-key') key: string) {
        admin(key)
        return upstream('connect')
    }

    /** 校验运营密钥后读取本地商品目录，包含未上架商品。 */
    @Get('products')
    async products(@Headers('x-admin-key') key: string) {
        admin(key)
        const rows = await db.product.findMany({ orderBy: { id: 'asc' }, select: { ...adminProductFields, upstreamCatalog: true } })
        return rows.map(({ upstreamCatalog, ...product }) => ({ ...product, stock: stockCount(jsonObject(upstreamCatalog)?.stock) }))
    }

    /** 校验运营密钥后查询实时单件成本和库存，并返回向上取整到分的最低零售价。 */
    @Get('products/:id/cost')
    async cost(@Headers('x-admin-key') key: string, @Param('id') value: string) {
        admin(key)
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

    /** 校验运营密钥后更新零售价和上下架状态。上架时复查实时成本，成功后记录审计。 */
    @Patch('products/:id')
    async publish(@Headers('x-admin-key') key: string, @Param('id') value: string, @Body() body: Record<string, unknown>) {
        const operator = admin(key)
        const id = productId(value)
        if (typeof body?.published !== 'boolean') throw new BadRequestException()
        const published = body.published
        const price = !published && body.price === undefined ? undefined : amount(body.price)
        const current = await db.product.findUnique({ where: { id }, select: { upstreamCode: true } })
        if (!current) throw new NotFoundException()
        if (price && price.lt(await liveCost(current.upstreamCode))) {
            throw new BadRequestException('Retail price is below the current upstream cost')
        }
        return db.$transaction(async (tx) => {
            const changed = await tx.product.updateMany({ where: { id, upstreamCode: current.upstreamCode }, data: { published, price } })
            if (!changed.count) throw new NotFoundException()
            const product = await tx.product.findUniqueOrThrow({ where: { id }, select: adminProductFields })
            await tx.operationAudit.create({ data: { operator, action: 'product.update', details: { id, published, price: product.price.toFixed(2) } } })
            return product
        })
    }

    /** 校验运营密钥后查询最近 100 条运营审计记录。 */
    @Get('audit')
    audit(@Headers('x-admin-key') key: string) {
        admin(key)
        return db.operationAudit.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
    }

    /** 校验运营密钥后按状态或交易编号查询最近 100 笔匹配订单，供运营核对。 */
    @Get('orders')
    orders(@Headers('x-admin-key') key: string, @Query('reference') reference?: string, @Query('status') status?: OrderStatus) {
        admin(key)
        if (status && !Object.values(OrderStatus).includes(status)) throw new BadRequestException('Invalid order status')
        if (reference !== undefined && (typeof reference !== 'string' || reference.length > 128)) throw new BadRequestException('Invalid order reference')
        return db.order.findMany({
            where: {
                status: status || undefined,
                OR: reference
                    ? [{ id: reference }, { tradeNo: reference }, { requestNo: reference }, { payment: { reference } }, { payment: { id: reference } }]
                    : undefined
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
            omit: { delivery: true, key: true },
            include: { payment: { omit: { key: true } }, quote: { select: { name: true, total: true, cost: true, currency: true } } }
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

@Module({ controllers: [Auth, Shop, Operations, Health] })
class App {}

async function bootstrap() {
    operators()
    if (process.env.NODE_ENV === 'production' && process.env.SHOP_SANDBOX === '1') throw new Error('Sandbox must run outside production')
    const procurement = process.env.PROCUREMENT_ENABLED === '1'
    if (procurement) {
        if (process.env.SHOP_SANDBOX !== '1') throw new Error('Procurement outside sandbox requires a production payment adapter')
        const upstreamHost = new URL(process.env.MALL_API_BASE ?? 'https://dayuai.shop').hostname
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(upstreamHost)) throw new Error('Sandbox procurement requires a local upstream')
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
    const authAttempts = new Map<string, { count: number; until: number }>()
    const cleanup = setInterval(() => {
        for (const [ip, entry] of authAttempts) if (entry.until <= Date.now()) authAttempts.delete(ip)
    }, 60_000)
    cleanup.unref()
    app.use((req: Request, res: Response, next: () => void) => {
        res.setHeader('Cache-Control', 'no-store')
        if (req.method === 'POST' && /^\/api\/v1\/auth\/(login|register|verify|reset)(\/request)?\/?$/i.test(req.path)) {
            if (!req.is('application/json')) return res.status(415).json({ message: 'JSON required' })
            const ip = req.ip ?? 'unknown'
            const now = Date.now()
            const previous = authAttempts.get(ip)
            const entry = previous && previous.until > now ? previous : { count: 0, until: now + 60_000 }
            if (++entry.count > 10) return res.status(429).json({ message: 'Try again later' })
            authAttempts.set(ip, entry)
        }
        next()
    })
    await app.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1')
    if (procurement) {
        const tick = async () => {
            try {
                await runWorker()
            } catch {
                console.error('Procurement polling failed')
            }
            setTimeout(() => void tick(), 5000).unref()
        }
        void tick()
    }
}

void bootstrap()
