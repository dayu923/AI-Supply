import { Logger, NotFoundException } from '@nestjs/common'
import { Prisma } from '../generated/prisma'
import { type Alipay, alipayPaidAt, alipayTime, queryAlipay } from './alipay'
import { captureEarning } from './settlement'
import { amount, conflict, db, input, unique } from './store'

const logger = new Logger('Alipay')
const paidStatuses = new Set(['TRADE_SUCCESS', 'TRADE_FINISHED'])
const paymentOrder = { order: { include: { quote: true } } } as const
type PaidOrder = Prisma.PaymentGetPayload<{ include: typeof paymentOrder }>

export function alipayMerchant(config: Alipay) {
    return { provider: config.provider, merchantAppId: config.merchantAppId, merchantSellerId: config.merchantSellerId } as const
}

export async function lockPayment(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${id} FOR UPDATE`
    const payment = await tx.payment.findUnique({ where: { id }, include: paymentOrder })
    if (!payment) throw new NotFoundException()
    return payment
}

export async function settlePayment(tx: Prisma.TransactionClient, payment: PaidOrder, reference: string, total: Prisma.Decimal, paidAt: Date | null) {
    if (payment.paidAt) {
        if (payment.reference !== reference || (payment.reportedAmount && !payment.reportedAmount.eq(total))) conflict()
        return
    }
    const { order } = payment
    const onTime = paidAt && !payment.closedAt && paidAt < order.expiresAt && paidAt.getTime() >= Math.floor(order.createdAt.getTime() / 1000) * 1000
    const now = new Date()
    const changed = await tx.order.updateMany({
        where: { id: order.id, OR: [{ status: 'AWAITING_PAYMENT' }, { status: 'REVIEW', reviewReason: 'PAYMENT_TIME_UNKNOWN' }] },
        data: onTime ? { status: 'PAID', nextCheck: now, reviewReason: null }
            : { status: 'REVIEW', reviewReason: paidAt ? 'LATE_PAYMENT' : 'PAYMENT_TIME_UNKNOWN' }
    })
    if (!changed.count) conflict()
    await tx.payment.update({ where: { id: payment.id }, data: { paidAt, reference, reportedAmount: total, nextCheck: paidAt || payment.closedAt ? null : new Date(now.getTime() + 120_000) } })
    if (onTime) await captureEarning(tx, order)
}

export async function recordAlipay(config: Alipay, fields: Record<string, unknown>) {
    const id = input(fields.out_trade_no, 32, 32)
    const status = fields.trade_status
    if (!/^[a-f0-9]{32}$/.test(id) || typeof status !== 'string') conflict()
    await db.$transaction(async tx => {
        const payment = await lockPayment(tx, id)
        if (payment.provider !== config.provider || payment.order.paymentProvider !== config.provider || payment.merchantAppId !== config.merchantAppId ||
            payment.merchantSellerId !== config.merchantSellerId || payment.order.quote.currency !== 'CNY') conflict()
        if (!paidStatuses.has(status)) {
            if (status !== 'WAIT_BUYER_PAY' && status !== 'TRADE_CLOSED') conflict()
            if (status === 'TRADE_CLOSED') {
                if (payment.reportedAmount) {
                    if (fields.trade_no !== payment.reference) conflict()
                    await tx.order.updateMany({
                        where: { id: payment.orderId, status: { in: ['PAID', 'RECONCILING', 'DELIVERED', 'REVIEW'] } },
                        data: { status: 'REVIEW', reviewReason: 'CHANNEL_REFUND' }
                    })
                }
                await tx.payment.update({ where: { id }, data: { closedAt: payment.closedAt ?? new Date(), nextCheck: null } })
            }
            return
        }
        const total = amount(fields.total_amount, 2, 16)
        const reference = input(fields.trade_no, 1, 128)
        if (payment.reportedAmount && (payment.reference !== reference || !payment.reportedAmount.eq(total))) conflict()
        if (!payment.order.quote.total.eq(total)) {
            if (payment.reference === reference && !payment.paidAt && payment.reportedAmount?.eq(total)) return
            const changed = await tx.order.updateMany({
                where: { id: payment.orderId, status: 'AWAITING_PAYMENT' },
                data: { status: 'REVIEW', reviewReason: 'PAYMENT_AMOUNT_MISMATCH' }
            })
            if (!changed.count) conflict()
            await tx.payment.update({ where: { id }, data: { reference, reportedAmount: total, nextCheck: null } })
            logger.warn(`Alipay amount mismatch for payment ${id}`)
            return
        }
        if (payment.order.reviewReason === 'CHANNEL_REFUND' || payment.order.reviewReason === 'REFUND_PENDING' || payment.order.status === 'REFUNDED') return
        const paidAt = alipayPaidAt(fields.gmt_payment ?? fields.send_pay_date)
        await settlePayment(tx, payment, reference, total, paidAt)
    }).catch(error => {
        if (unique(error)) conflict()
        throw error
    })
}

export async function reconcileAlipay(config: Alipay) {
    const now = new Date()
    const due = { ...alipayMerchant(config), paidAt: null, nextCheck: { lte: now } }
    const payments = await db.payment.findMany({
        where: due, orderBy: { nextCheck: 'asc' }, take: 10,
        select: { id: true, order: { select: { expiresAt: true } } }
    })
    await Promise.all(payments.map(async ({ id, order }) => {
        const expired = order.expiresAt <= now
        const nextCheck = new Date(now.getTime() + (expired ? 120_000 : 30_000))
        const claimed = await db.payment.updateMany({ where: { id, ...due }, data: { nextCheck } })
        if (!claimed.count) return
        try {
            const params = { timestamp: alipayTime(now), bizContent: { out_trade_no: id } }
            const result = await queryAlipay(config, id)
            let closed = result.code === '40004' && result.sub_code === 'ACQ.TRADE_NOT_EXIST' && now.getTime() >= order.expiresAt.getTime() + 120_000
            if (result.code === '10000') {
                if (result.out_trade_no !== id || (result.seller_id && result.seller_id !== config.merchantSellerId)) conflict()
                if (result.trade_status === 'WAIT_BUYER_PAY' && expired) {
                    const reply = await config.sdk.exec('alipay.trade.close', params, { validateSign: true })
                    closed = reply.code === '10000' && reply.out_trade_no === id
                } else {
                    await recordAlipay(config, result)
                }
            } else if (!closed && !(result.code === '40004' && result.sub_code === 'ACQ.TRADE_NOT_EXIST')) {
                logger.warn(`Alipay query returned an unexpected result for payment ${id}`)
            }
            if (closed) await db.payment.updateMany({ where: { id, paidAt: null, reportedAmount: null, nextCheck }, data: { closedAt: now, nextCheck: null } })
        } catch {
            logger.warn(`Alipay reconciliation failed for payment ${id}`)
        }
    }))
}
