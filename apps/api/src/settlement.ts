import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, NotFoundException, Param, Post, Query, ServiceUnavailableException, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { Prisma, User, WithdrawalStatus } from '../generated/prisma'
import { amount, conflict, db, decryptDelivery, encryptDelivery, input, requireRole, session, token, unique } from './store'
import { alipay, alipayPaidStatuses, alipayRefundRequestId, alipayRefundTotal, alipayTime, queryAlipay } from './alipay'
import { matchesAlipayTrade, recordAlipay } from './payments'

type Tx = Prisma.TransactionClient
const zero = new Prisma.Decimal(0)

function latestRefundHold(client: Pick<Tx, 'operationAudit'>, orderId: string) {
    return client.operationAudit.findFirst({
        where: { action: 'order.HOLD_REFUND', details: { path: ['orderId'], equals: orderId } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, details: true }
    })
}
const day = 86_400_000
const currency = 'CNY'
const withdrawalFields = { id: true, amount: true, currency: true, status: true, note: true, receipt: true, channel: true, createdAt: true } as const

export function rewardTerms(user: User, agentPricing: boolean, unit: Prisma.Decimal, main: Prisma.Decimal, quantity: number, code: string) {
    const holdDays = Number(process.env.SETTLEMENT_HOLD_DAYS || 7)
    if (!Number.isInteger(holdDays) || holdDays < 0 || holdDays > 365) throw new Error('Invalid SETTLEMENT_HOLD_DAYS')
    if (code !== currency) return {}
    const ruleVersion = 'direct-v1'
    if (agentPricing) return { holdDays, ruleVersion, beneficiaryId: user.agentId, rewardKind: 'AGENT', rewardAmount: unit.minus(main).times(quantity) }
    const bonus = process.env.PROMOTION_FIRST_ORDER_CNY
    if (!user.agentId && user.referrerId && bonus && Number(bonus) > 0 && unit.times(quantity).gte(amount(bonus))) {
        return { holdDays, ruleVersion, beneficiaryId: user.referrerId, rewardKind: 'PROMO', rewardAmount: amount(bonus) }
    }
    return {}
}

async function lockOwner(tx: Tx, userId: string) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`
}

async function balance(tx: Tx, beneficiaryId: string, now: Date, frozenStatuses: WithdrawalStatus[] = ['REQUESTED', 'PROCESSING']) {
    const where = { beneficiaryId, currency }
    const [total, settled, paid, frozen] = await Promise.all([
        tx.earning.aggregate({ where, _sum: { amount: true, reversed: true } }),
        tx.earning.aggregate({ where: { ...where, order: { settlesAt: { lte: now }, status: 'DELIVERED' } }, _sum: { amount: true, reversed: true } }),
        tx.withdrawal.aggregate({ where: { userId: beneficiaryId, currency, status: 'PAID' }, _sum: { amount: true } }),
        tx.withdrawal.aggregate({ where: { userId: beneficiaryId, currency, status: { in: frozenStatuses } }, _sum: { amount: true } })
    ])
    const net = (row: typeof total) => (row._sum.amount ?? zero).minus(row._sum.reversed ?? zero)
    const available = net(settled).minus(paid._sum.amount ?? zero).minus(frozen._sum.amount ?? zero)
    return { pending: net(total).minus(net(settled)).toFixed(2), available: Prisma.Decimal.max(0, available).toFixed(2),
        debt: Prisma.Decimal.max(0, available.negated()).toFixed(2), frozen: (frozen._sum.amount ?? zero).toFixed(2), paid: (paid._sum.amount ?? zero).toFixed(2) }
}

@Controller('account')
export class Accounts {
    @Get('overview')
    async overview(@Headers('cookie') cookie: string) {
        const { user } = await session(cookie)
        const now = new Date()
        const start = new Date(Math.floor((now.getTime() + day / 3) / day) * day - day / 3)
        return db.$transaction(async tx => {
            const today = { beneficiaryId: user.id, kind: 'AGENT', currency, order: { payment: { paidAt: { gte: start } } } }
            const [wallet, earnings, withdrawals, payout, notices, orders, waiting, delivering, daily, sales, referred, firstOrders, agentCustomers] = await Promise.all([
                balance(tx, user.id, now),
                tx.earning.findMany({ where: { beneficiaryId: user.id }, orderBy: { createdAt: 'desc' }, take: 50,
                    include: { order: { select: { settlesAt: true, quote: { select: { name: true, quantity: true, mainPrice: true, unitPrice: true } } } } } }),
                tx.withdrawal.findMany({ where: { userId: user.id }, select: withdrawalFields, orderBy: { createdAt: 'desc' }, take: 50 }),
                tx.payoutAccount.findFirst({ where: { userId: user.id, channel: { not: null } }, select: { channel: true, verified: true } }),
                user.role === 'AGENT' ? tx.priceChangeNotification.count({ where: { recipientId: user.id, readAt: null } }) : 0,
                tx.order.findMany({ where: { userId: user.id }, select: { id: true, status: true, quote: { select: { name: true, total: true, currency: true } } }, orderBy: { createdAt: 'desc' }, take: 5 }),
                tx.order.count({ where: { userId: user.id, status: 'AWAITING_PAYMENT', expiresAt: { gt: now } } }),
                tx.order.count({ where: { userId: user.id, status: { in: ['PAID', 'RECONCILING', 'REVIEW'] }, payment: { paidAt: { not: null } } } }),
                tx.earning.aggregate({ where: today, _count: true, _sum: { amount: true } }),
                tx.orderSnapshot.aggregate({ where: { agentId: user.id, agentPricing: true, currency, order: { payment: { paidAt: { gte: start } } } }, _count: true, _sum: { total: true } }),
                tx.user.count({ where: { referrerId: user.id } }),
                tx.earning.count({ where: { beneficiaryId: user.id, kind: 'PROMO' } }),
                tx.user.count({ where: { agentId: user.id } })
            ])
            const turnover = sales._sum.total ?? zero
            return { wallet, payout, withdrawals, orders, waiting, delivering, notices, referred, firstOrders, agentCustomers, verified: Boolean(user.emailVerifiedAt),
                promo: user.promoCode, ref: user.role === 'AGENT' ? user.inviteCode : null, currency,
                bonus: process.env.PROMOTION_FIRST_ORDER_CNY || '0',
                today: { count: sales._count, turnover: turnover.toFixed(2), average: sales._count ? turnover.div(sales._count).toFixed(2) : null, commission: (daily._sum.amount ?? zero).toFixed(2) },
                earnings: earnings.map(e => ({ order: e.orderId.slice(-8), name: e.order.quote.name, quantity: e.order.quote.quantity, kind: e.kind,
                    mainPrice: e.kind === 'AGENT' ? e.order.quote.mainPrice?.toFixed(2) : undefined, unitPrice: e.order.quote.unitPrice.toFixed(2),
                    amount: e.amount.toFixed(2), reversed: e.reversed.toFixed(2), settlesAt: e.order.settlesAt, createdAt: e.createdAt })) }
        }, { isolationLevel: 'RepeatableRead' })
    }

    @Post('promotion')
    async promotion(@Headers('cookie') cookie: string) {
        const { user } = await session(cookie)
        if (!user.emailVerifiedAt) throw new ForbiddenException('Verify your email first')
        await db.user.updateMany({ where: { id: user.id, promoCode: null }, data: { promoCode: token() } })
        return { ok: true }
    }

    @Post('payout-account')
    @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 1, fieldSize: 16 } }))
    async account(@Headers('cookie') cookie: string, @Body('channel') channel: unknown, @UploadedFile() file?: { buffer: Buffer }) {
        const { userId } = await session(cookie)
        if (channel !== 'ALIPAY' && channel !== 'WECHAT') throw new BadRequestException('Invalid payout channel')
        const bytes = file?.buffer
        const signature = bytes?.subarray(0, 8).toString('hex')
        const mime = signature === '89504e470d0a1a0a' ? 'image/png' : signature?.startsWith('ffd8ff') ? 'image/jpeg' : null
        if (!bytes || bytes.length < 24 || !mime) throw new BadRequestException('Use a PNG or JPEG payout code')
        const image = `data:${mime};base64,${bytes.toString('base64')}`
        const data = { channel, suffix: null, encrypted: encryptDelivery(JSON.stringify({ image }), 'payout'), verified: false, revision: token() } satisfies Prisma.PayoutAccountUpdateInput
        await db.$transaction(async tx => {
            await lockOwner(tx, userId)
            await tx.payoutAccount.upsert({ where: { userId }, create: { ...data, userId }, update: data })
        })
        return { ok: true }
    }

    @Post('withdrawals')
    async withdraw(@Headers('cookie') cookie: string, @Headers('idempotency-key') header: string, @Body('amount') value: unknown) {
        const { userId } = await session(cookie)
        const key = input(header, 16, 128)
        const sum = amount(value)
        return db.$transaction(async tx => {
            await lockOwner(tx, userId)
            const existing = await tx.withdrawal.findUnique({ where: { userId_key: { userId, key } }, select: withdrawalFields })
            if (existing) return existing.amount.eq(sum) ? existing : conflict()
            const account = await tx.payoutAccount.findUnique({ where: { userId } })
            if (!account?.channel || !account.verified) throw new BadRequestException('Verified payout code required')
            if (sum.gt((await balance(tx, userId, new Date())).available)) conflict()
            return tx.withdrawal.create({ data: { key, userId, currency, amount: sum, destination: account.encrypted, channel: account.channel }, select: withdrawalFields })
        })
    }
}

@Controller('admin/settlements')
export class Finance {
    @Get('accounts')
    async accounts(@Headers('cookie') cookie: string, @Query('cursor') cursor?: string) {
        await requireRole(cookie, 'SUPER_ADMIN')
        const rows = await db.payoutAccount.findMany({
            where: { verified: false, channel: { not: null }, ...(cursor && { userId: { gt: input(cursor) } }) },
            orderBy: { userId: 'asc' }, take: 21,
            select: { userId: true, channel: true, revision: true, user: { select: { email: true } } }
        })
        return { rows: rows.slice(0, 20), next: rows.length > 20 ? rows[19].userId : null }
    }

    @Get()
    async list(@Headers('cookie') cookie: string, @Query('status') status = 'REQUESTED', @Query('cursor') cursor?: string,
        @Query('withdrawalsOnly') withdrawalsOnly?: string) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        if (status !== 'REQUESTED' && status !== 'PROCESSING') throw new BadRequestException('Invalid payout status')
        const after = cursor === undefined ? undefined : { id: input(cursor) }
        const [accounts, withdrawals, claimed] = await Promise.all([
            !after && withdrawalsOnly !== '1' ? db.payoutAccount.findMany({ where: { verified: false, channel: { not: null } }, take: 100,
                select: { userId: true, channel: true, revision: true, user: { select: { email: true } } } }) : [],
            db.withdrawal.findMany({ where: { status }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 101, cursor: after, skip: after ? 1 : undefined,
                select: { ...withdrawalFields, handlerId: true, suffix: true, user: { select: { email: true } } } }),
            db.withdrawal.count({ where: { status: 'PROCESSING', handlerId: { not: null } } })
        ])
        return { accounts, claimed, withdrawals: withdrawals.slice(0, 100).map(({ handlerId, ...row }) => ({
            ...row, handling: handlerId === admin.id ? 'MINE' : handlerId ? 'OTHER' : 'UNASSIGNED',
            ...(handlerId && handlerId !== admin.id && { previousHandler: handlerId })
        })), nextCursor: withdrawals.length > 100 ? withdrawals[99].id : null }
    }

    @Post('withdrawals/:id/handoff')
    async handoff(@Headers('cookie') cookie: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        const previousHandler = input(body?.previousHandler)
        const note = input(body?.note, 1, 200).trim()
        if (body.confirmed !== true || !note || previousHandler === admin.id) throw new BadRequestException('Transfer reconciliation is required')
        return db.$transaction(async tx => {
            const target = await tx.withdrawal.findUnique({ where: { id }, select: { userId: true } })
            if (!target) throw new NotFoundException()
            await lockOwner(tx, target.userId)
            const changed = await tx.withdrawal.updateMany({
                where: { id, status: 'PROCESSING', handlerId: previousHandler },
                data: { handlerId: admin.id }
            })
            if (!changed.count) conflict()
            await tx.operationAudit.create({ data: { operator: admin.id, action: 'payout.handoff', details: { id, previousHandler, note } } })
            return { ok: true }
        })
    }

    @Post(':kind/:id/details')
    async details(@Headers('cookie') cookie: string, @Param('kind') kind: string, @Param('id') id: string) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        const account = kind === 'accounts' ? await db.payoutAccount.findUnique({ where: { userId: id } }) : null
        const payout = kind === 'withdrawals' ? await db.withdrawal.findUnique({ where: { id } }) : null
        if (account && !account.channel) throw new NotFoundException()
        if (payout && (payout.status !== 'PROCESSING' || payout.handlerId !== admin.id)) throw new ForbiddenException()
        const data = account?.encrypted ?? payout?.destination
        if (!data) throw new NotFoundException()
        await db.operationAudit.create({ data: { operator: admin.id, action: 'payout.view', details: { kind, id } } })
        return { ...JSON.parse(decryptDelivery(data, 'payout')), revision: account?.revision }
    }

    @Post('accounts/:id/verify')
    async verify(@Headers('cookie') cookie: string, @Param('id') userId: string, @Body('revision') revision: string) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        return db.$transaction(async tx => {
            await lockOwner(tx, userId)
            const changed = await tx.payoutAccount.updateMany({ where: { userId, revision: input(revision), channel: { not: null } }, data: { verified: true } })
            if (!changed.count) conflict()
            await tx.operationAudit.create({ data: { operator: admin.id, action: 'payout.verify', details: { userId, revision } } })
            return { ok: true }
        })
    }

    @Post('withdrawals/:id')
    async process(@Headers('cookie') cookie: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        const status = body.status
        if (status !== 'PROCESSING' && status !== 'PAID' && status !== 'RETURNED') throw new BadRequestException()
        const expectedStatus = body.expectedStatus
        if (status === 'RETURNED' && expectedStatus !== 'REQUESTED' && expectedStatus !== 'PROCESSING') throw new BadRequestException('Current payout status is required')
        const receipt = status === 'PAID' ? input(body.receipt).trim() : null
        const paidAmount = status === 'PAID' ? amount(body.amount) : null
        const note = status === 'RETURNED' ? input(body.note, 1, 200).trim() : null
        const claimNote = status === 'PROCESSING' && body.note !== undefined ? input(body.note, 1, 200).trim() : null
        if (receipt === '' || note === '' || claimNote === '') throw new BadRequestException('A receipt or reason is required')
        try {
            return await db.$transaction(async tx => {
                const target = await tx.withdrawal.findUnique({ where: { id }, select: { userId: true } })
                if (!target) throw new NotFoundException()
                await lockOwner(tx, target.userId)
                const row = await tx.withdrawal.findUniqueOrThrow({ where: { id } })
                if (row.handlerId && row.handlerId !== admin.id) throw new ForbiddenException('Withdrawal belongs to another handler')
                if ((status === 'PAID' || expectedStatus === 'PROCESSING') && row.handlerId !== admin.id) {
                    throw new ForbiddenException('Claim this withdrawal first')
                }
                if (paidAmount && !row.amount.eq(paidAmount)) throw new BadRequestException('Transfer amount does not match withdrawal')
                if (status === 'PROCESSING' && row.status === 'PROCESSING' && !row.handlerId) {
                    if (!claimNote) throw new BadRequestException('Reconcile the existing transfer before claiming')
                    await tx.withdrawal.update({ where: { id }, data: { handlerId: admin.id } })
                    await tx.operationAudit.create({ data: { operator: admin.id, action: 'payout.claimExisting', details: { id, note: claimNote } } })
                    return { ok: true }
                }
                if (row.status === status && row.receipt === receipt && row.note === note) return { ok: true }
                const from = status === 'PROCESSING' ? 'REQUESTED' : status === 'PAID' ? 'PROCESSING' : expectedStatus
                if (row.status !== from) conflict()
                if (status === 'PROCESSING' && row.amount.gt((await balance(tx, row.userId, new Date(), ['PROCESSING'])).available)) {
                    throw new ConflictException('Insufficient settled payout balance')
                }
                await tx.withdrawal.update({ where: { id }, data: { status, receipt, note, handlerId: status === 'PROCESSING' ? admin.id : undefined } })
                await tx.operationAudit.create({ data: { operator: admin.id, action: 'payout.' + status, details: {
                    id, receipt, note, amount: row.amount.toFixed(2), currency: row.currency
                } } })
                return { ok: true }
            })
        } catch (error) {
            if (unique(error)) conflict()
            throw error
        }
    }

    @Post('orders/:id/alipay-refund')
    async initiateAlipayRefund(@Headers('cookie') cookie: string, @Param('id') orderId: string, @Body() body: Record<string, unknown>) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        const note = input(body?.note, 1, 256).trim()
        if (!note || body.confirmed !== true) throw new BadRequestException('Refund confirmation and reason are required')
        if (!alipay) throw new ServiceUnavailableException('Alipay is unavailable')
        const config = alipay
        const requestId = alipayRefundRequestId(orderId)
        const refund = await db.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`
            const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true, refunds: { select: { reference: true } } } })
            const payment = order?.payment
            if (!order || !payment || !payment.reference || !payment.reportedAmount || payment.provider !== config.provider ||
                payment.merchantAppId !== config.merchantAppId || payment.merchantSellerId !== config.merchantSellerId) {
                throw new BadRequestException('A confirmed Alipay payment is required')
            }
            const intent = await tx.operationAudit.findUnique({ where: { id: requestId } })
            if (order.status !== 'REVIEW' || order.reviewReason !== 'REFUND_PENDING' || payment.closedAt ||
                payment.reportedRefundAmount?.gt(0) || order.refunds.length) {
                throw new ConflictException('Pause fulfillment before requesting a full Alipay refund')
            }
            const refundAmount = payment.reportedAmount.toFixed(2)
            const attemptedAt = Date.now()
            if (intent) {
                const details = intent.details as Prisma.JsonObject
                if (typeof details.attemptedAt === 'number' && attemptedAt - details.attemptedAt < 3000) {
                    throw new ConflictException('Wait before retrying this Alipay refund')
                }
                await tx.operationAudit.update({ where: { id: requestId }, data: { details: { ...details, attemptedAt } } })
            } else {
                await tx.operationAudit.create({ data: { id: requestId, operator: admin.id, action: 'order.REQUEST_ALIPAY_REFUND',
                    details: { orderId, paymentId: payment.id, refundAmount, note, attemptedAt } } })
            }
            return { paymentId: payment.id, tradeNo: payment.reference, refundAmount }
        })
        const result = await config.sdk.exec('alipay.trade.refund', {
            timestamp: alipayTime(new Date()), bizContent: {
                out_trade_no: refund.paymentId, out_request_no: requestId, refund_amount: refund.refundAmount
            }
        }, { validateSign: true }).catch(() => { throw new ServiceUnavailableException('Alipay refund request result is unknown') })
        if (result.code !== '10000') throw new ConflictException('Alipay has not accepted this refund request')
        if (result.out_trade_no !== refund.paymentId || result.trade_no !== refund.tradeNo ||
            (result.fund_change === 'Y' && !amount(result.refund_fee, 2, 16).eq(refund.refundAmount))) {
            throw new ServiceUnavailableException('Alipay refund response does not match this payment')
        }
        return { requestId, amount: refund.refundAmount }
    }

    @Post('refunds')
    async refund(@Headers('cookie') cookie: string, @Body() body: Record<string, unknown>) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        const orderId = input(body.orderId)
        const reference = input(body.reference).trim()
        const quantity = body.quantity
        if (!reference || typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) throw new BadRequestException()
        const confirmedAmount = amount(body.amount, 2, 16)
        const prior = await db.orderRefund.findUnique({ where: { reference } })
        if (prior) return prior.orderId === orderId && prior.quantity === quantity && prior.amount.eq(confirmedAmount) ? { ok: true } : conflict()
        const payment = await db.payment.findUnique({ where: { orderId } })
        if (payment && payment.provider !== 'SANDBOX') {
            if (!alipay || payment.provider !== alipay.provider || payment.merchantAppId !== alipay.merchantAppId ||
                payment.merchantSellerId !== alipay.merchantSellerId || !payment.reference || !payment.reportedAmount) conflict()
            const result = await alipay.sdk.exec('alipay.trade.fastpay.refund.query', {
                timestamp: alipayTime(new Date()), bizContent: { out_trade_no: payment.id, out_request_no: reference }
            }, { validateSign: true }).catch(() => { throw new ServiceUnavailableException('Alipay refund verification is unavailable') })
            if (result.code !== '10000' || result.refund_status !== 'REFUND_SUCCESS') {
                throw new ConflictException('Alipay has not confirmed this refund request')
            }
            if (result.trade_no !== payment.reference || result.out_trade_no !== payment.id || result.out_request_no !== reference) {
                throw new ConflictException('Alipay refund does not match this payment')
            }
            if (!amount(result.refund_amount, 2, 16).eq(confirmedAmount)) {
                throw new ConflictException('Alipay refund amount does not match the entered amount')
            }
        }
        return db.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`
            const order = await tx.order.findUnique({ where: { id: orderId }, include: { earning: true, quote: true, payment: true } })
            if (!order?.payment || (!order.payment.paidAt && !order.payment.reportedAmount)) throw new BadRequestException('A paid order is required')
            if (order.payment.provider !== 'SANDBOX' && (order.payment.id !== payment?.id || order.payment.reference !== payment.reference)) conflict()
            const old = await tx.orderRefund.findUnique({ where: { reference } })
            if (old) return old.orderId === orderId && old.quantity === quantity && old.amount.eq(confirmedAmount) ? { ok: true } : conflict()
            const returned = await tx.orderRefund.aggregate({ where: { orderId }, _sum: { quantity: true, amount: true } })
            const count = quantity + (returned._sum.quantity ?? 0)
            if (count > order.quote.quantity) conflict()
            const full = count === order.quote.quantity
            const received = order.payment.reportedAmount ?? order.quote.total
            if (!received.eq(order.quote.total) && !full) throw new BadRequestException('An amount mismatch requires a full refund')
            const cumulativeAmount = received.times(count).div(order.quote.quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
            const newRefundAmount = (returned._sum.amount ?? zero).plus(confirmedAmount)
            if (!cumulativeAmount.eq(newRefundAmount)) {
                throw new BadRequestException('Refund amount does not match the order')
            }
            const earning = order.earning
            const reversed = earning ? earning.amount.times(count).div(order.quote.quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : zero
            const reversal = reversed.minus(earning?.reversed ?? zero)
            const saved = await tx.orderRefund.createMany({ skipDuplicates: true, data: [{ orderId, reference, quantity, amount: confirmedAmount, reversal, operator: admin.id }] })
            if (!saved.count) conflict()
            const dispatchUncertain = order.procurementDispatchedAt || order.tradeNo || order.status === 'RECONCILING' ||
                order.reviewReason === 'LEGACY_REVIEW' || order.reviewReason === 'PARTIAL_REFUND_AFTER_DISPATCH' || order.reviewReason === 'REFUND_AFTER_DISPATCH'
            if (full && (order.delivery || !dispatchUncertain)) {
                await tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED', reviewReason: null } })
            } else if (order.status === 'PAID' || order.status === 'RECONCILING' || order.status === 'REVIEW') {
                const channelRefund = order.payment.closedAt || order.payment.reportedRefundAmount?.gt(newRefundAmount)
                await tx.order.update({ where: { id: orderId }, data: {
                    status: 'REVIEW', reviewReason: full ? 'REFUND_AFTER_DISPATCH' : channelRefund ? 'CHANNEL_REFUND'
                        : dispatchUncertain ? 'PARTIAL_REFUND_AFTER_DISPATCH' : 'PARTIAL_REFUND'
                } })
            }
            if (earning) {
                await lockOwner(tx, earning.beneficiaryId)
                await tx.earning.update({ where: { orderId }, data: { reversed } })
            }
            return { ok: true }
        })
    }

    @Post('orders/:id/review')
    async review(@Headers('cookie') cookie: string, @Param('id') orderId: string, @Body() body: Record<string, unknown>) {
        const admin = await requireRole(cookie, 'SUPER_ADMIN')
        const action = body.action
        const note = input(body.note, 1, 500).trim()
        if (!note) throw new BadRequestException('A reconciliation note is required')
        const refundHold = action === 'RESUME_AFTER_REFUND' ? await latestRefundHold(db, orderId) : null
        if (action === 'RESUME_AFTER_REFUND') {
            if (body.refundChecked !== true || !refundHold || !alipay) conflict()
            const order = await db.order.findUnique({ where: { id: orderId }, include: { payment: true } })
            const payment = order?.payment
            if (order?.reviewReason !== 'REFUND_PENDING' || !payment?.reference || !payment.reportedAmount || payment.closedAt ||
                payment.provider !== alipay.provider || payment.merchantAppId !== alipay.merchantAppId ||
                payment.merchantSellerId !== alipay.merchantSellerId) conflict()
            const result = await queryAlipay(alipay, payment.id)
                .catch(() => { throw new ServiceUnavailableException('Alipay trade verification is unavailable') })
            if (!matchesAlipayTrade(alipay, payment.id, result) || result.trade_no !== payment.reference) conflict()
            if (result.trade_status === 'TRADE_CLOSED' || alipayRefundTotal(result.refund_fee)) await recordAlipay(alipay, result)
            if (!alipayPaidStatuses.has(String(result.trade_status)) || !amount(result.total_amount, 2, 16).eq(payment.reportedAmount)) conflict()
        }
        return db.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`
            const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true, quote: true } })
            if (!order?.payment || (!order.payment.paidAt && !order.payment.reportedAmount)) throw new NotFoundException()
            const now = new Date()
            let data: Prisma.OrderUpdateInput
            if (action === 'HOLD_REFUND') {
                if (order.payment.provider === 'SANDBOX' || !['PAID', 'RECONCILING', 'REVIEW', 'DELIVERED'].includes(order.status) ||
                    ['REFUND_PENDING', 'CHANNEL_REFUND'].includes(order.reviewReason ?? '')) conflict()
                data = { status: 'REVIEW', reviewReason: 'REFUND_PENDING' }
            } else if (action === 'CONFIRM_COST') {
                if (!order.procurementNeedsReview || !['REVIEW', 'DELIVERED', 'REFUNDED'].includes(order.status)) conflict()
                const actual = amount(body.amount, 6)
                if (order.procurementAmount && !order.procurementAmount.eq(actual)) {
                    throw new BadRequestException('Confirmed cost differs from the recorded debit')
                }
                data = { procurementAmount: actual, procurementNeedsReview: false }
            } else {
                if (order.status !== 'REVIEW') conflict()
                const { _sum } = await tx.orderRefund.aggregate({ where: { orderId }, _sum: { quantity: true, amount: true } })
                const refunded = _sum.quantity ?? 0
                if (action === 'RESUME_AFTER_REFUND') {
                    if (await tx.operationAudit.findUnique({ where: { id: alipayRefundRequestId(orderId) }, select: { id: true } })) {
                        throw new ConflictException('An Alipay refund request exists for this order')
                    }
                    const currentHold = await latestRefundHold(tx, orderId)
                    if (order.reviewReason !== 'REFUND_PENDING' || order.payment.closedAt || !refundHold || currentHold?.id !== refundHold.id ||
                        order.payment.reportedRefundAmount?.gt(_sum.amount ?? zero)) conflict()
                    const details = refundHold.details as { previousStatus?: unknown; previousReason?: unknown }
                    const { previousStatus, previousReason } = details
                    if (previousStatus !== 'REVIEW' && previousStatus !== 'PAID' && previousStatus !== 'RECONCILING' && previousStatus !== 'DELIVERED') conflict()
                    if (previousStatus !== 'REVIEW' && !order.payment.paidAt) conflict()
                    data = { status: previousStatus, reviewReason: typeof previousReason === 'string' ? previousReason : null, nextCheck: now }
                } else if (action === 'CLOSE_REFUNDED') {
                    if (refunded !== order.quote.quantity || !_sum.amount?.eq(order.payment.reportedAmount ?? order.quote.total)) conflict()
                    data = { status: 'REFUNDED', reviewReason: null }
                } else if (action === 'RETRY') {
                    if (refunded || order.procurementDispatchedAt || order.tradeNo || !['PRODUCT_CHANGED', 'COST_LIMIT'].includes(order.reviewReason ?? '')) conflict()
                    data = { status: 'PAID', nextCheck: now, reviewReason: null }
                } else if (action === 'RECONCILE') {
                    if (order.payment.closedAt || ['REFUND_PENDING', 'CHANNEL_REFUND'].includes(order.reviewReason ?? '')) conflict()
                    if (refunded || (!order.procurementDispatchedAt && order.reviewReason !== 'LEGACY_REVIEW')) conflict()
                    data = { status: 'RECONCILING', nextCheck: now, reviewReason: null, procurementDispatchedAt: order.procurementDispatchedAt ?? now }
                } else if (action === 'CONFIRM_DELIVERY') {
                    if (!order.payment.paidAt || order.payment.closedAt || ['REFUND_PENDING', 'CHANNEL_REFUND'].includes(order.reviewReason ?? '')) conflict()
                    if (refunded >= order.quote.quantity) conflict()
                    if (body.quantity !== order.quote.quantity - refunded) conflict()
                    const content = input(body.delivery, 1, 10_000).trim()
                    if (!content) throw new BadRequestException('Delivery content is required')
                    data = { status: 'DELIVERED', delivery: encryptDelivery(content), reviewReason: null, procurementNeedsReview: order.procurementNeedsReview || !order.procurementAmount,
                        settlesAt: new Date(now.getTime() + order.quote.holdDays * day) }
                } else {
                    throw new BadRequestException('Invalid review action')
                }
            }
            await tx.order.update({ where: { id: orderId }, data })
            await tx.operationAudit.create({ data: { operator: admin.id, action: 'order.' + action, details: {
                orderId, note, previousStatus: order.status, previousReason: order.reviewReason, quotedCost: order.quote.cost.toString(),
                deliveredQuantity: action === 'CONFIRM_DELIVERY' ? Number(body.quantity) : null,
                procurementAmount: (data.procurementAmount ?? order.procurementAmount)?.toString() ?? null
            } } })
            return { ok: true }
        })
    }
}
