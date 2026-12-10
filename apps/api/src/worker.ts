import { Logger } from '@nestjs/common'
import type { PaymentProvider, Prisma } from '../generated/prisma'
import { amount, db, encryptDelivery, procurementBudget } from './store'
import { liveProductDetail, productRaces, upstream } from './upstream'
import { alipay, alipayPaidStatuses, alipayRefundTotal, queryAlipay } from './alipay'
import { matchesAlipayTrade, recordAlipay } from './payments'

const logger = new Logger('Procurement')

export async function runWorker(payment: { provider: PaymentProvider; merchantAppId?: string; merchantSellerId?: string } = { provider: 'SANDBOX' }) {
    const now = new Date()
    const orders = await db.order.findMany({
        where: { status: { in: ['PAID', 'RECONCILING'] }, nextCheck: { lte: now }, paymentProvider: payment.provider, payment: { ...payment, paidAt: { not: null } } },
        orderBy: { nextCheck: 'asc' },
        take: 10,
        include: { quote: { include: { product: true } }, payment: true }
    })
    for (const order of orders) {
        const nextCheck = new Date(Date.now() + 120_000)
        const claimed = await db.order.updateMany({ where: { id: order.id, status: order.status, nextCheck: order.nextCheck }, data: { nextCheck } })
        if (!claimed.count) continue
        const claim = { id: order.id, status: order.status, nextCheck }
        const where = { id: order.id, status: 'RECONCILING' as const, nextCheck }

        let tradeNo = order.tradeNo
        let procurementAmount = order.procurementAmount ?? null
        const budget = procurementBudget(order.quote)
        try {
            if (order.status === 'PAID') {
                const { quote } = order
                if (!quote.product.published || quote.product.upstreamCode !== quote.code) {
                    await db.order.updateMany({ where: claim, data: { status: 'REVIEW', reviewReason: 'PRODUCT_CHANGED' } })
                    continue
                }
                const fields = { num: quote.quantity, card_id: 0, race: quote.race ?? '' }
                let increased: boolean
                try {
                    if (quote.race && !productRaces(await liveProductDetail(quote.code)).includes(quote.race)) {
                        await db.order.updateMany({ where: claim, data: { status: 'REVIEW', reviewReason: 'PRODUCT_CHANGED' } })
                        continue
                    }
                    const valuation = await upstream<{ price: unknown }>('valuation', { ...fields, code: quote.code })
                    const cost = amount(valuation?.price, 6)
                    increased = cost.gt(quote.cost) || cost.gt(budget)
                } catch {
                    // No trade request was sent. A later worker can retry the price check.
                    continue
                }
                if (increased) {
                    await db.order.updateMany({ where: claim, data: { status: 'REVIEW', reviewReason: 'COST_LIMIT' } })
                    continue
                }
                if (payment.provider !== 'SANDBOX') {
                    if (!alipay || !order.payment) continue
                    const result = await queryAlipay(alipay, order.payment.id)
                    if (!matchesAlipayTrade(alipay, order.payment.id, result) || result.trade_no !== order.payment.reference) continue
                    if (result.trade_status === 'TRADE_CLOSED' || alipayRefundTotal(result.refund_fee)) {
                        await recordAlipay(alipay, result)
                        continue
                    }
                    if (!alipayPaidStatuses.has(String(result.trade_status)) ||
                        !amount(result.total_amount, 2, 16).eq(quote.total)) continue
                }
                // Persist the dispatch boundary before making a call that may debit the account.
                const dispatch = await db.order.updateMany({
                    where: { ...claim, quote: { product: { published: true, upstreamCode: quote.code } } },
                    data: { status: 'RECONCILING', procurementDispatchedAt: new Date() }
                })
                if (!dispatch.count) continue
                const result = await upstream<{ tradeNo?: unknown; amount?: unknown }>('trade', {
                    ...fields,
                    shared_code: quote.code,
                    device: 0,
                    request_no: order.requestNo
                })
                if (typeof result?.tradeNo === 'string' && result.tradeNo) {
                    tradeNo = result.tradeNo
                    try {
                        procurementAmount = amount(result.amount, 6)
                    } catch {
                        /* The trade number remains usable for reconciliation. */
                    }
                    const procurementNeedsReview = procurementAmount === null || procurementAmount.gt(quote.cost) || procurementAmount.gt(budget)
                    const recorded = await db.order.updateMany({
                        where: { ...where, status: { in: ['RECONCILING', 'REVIEW'] } },
                        data: { tradeNo, procurementAmount, procurementNeedsReview }
                    })
                    if (recorded.count && procurementNeedsReview) logger.warn(`Order ${order.id} requires procurement cost reconciliation`)
                }
            }

            const result = await upstream<{ found?: unknown; status?: unknown; delivery_status?: unknown; trade_no?: unknown; secret?: unknown }>(
                'queryByRequest',
                { request_no: order.requestNo }
            )
            if (!result || ![true, 1, '1'].some((value) => value === result.found) || typeof result.trade_no !== 'string' || !result.trade_no) continue
            if (tradeNo && tradeNo !== result.trade_no) {
                await db.order.updateMany({ where, data: { status: 'REVIEW', reviewReason: 'TRADE_MISMATCH' } })
                continue
            }
            const data: Prisma.OrderUpdateManyMutationInput = { tradeNo: result.trade_no }
            if ([2, 3, 4].includes(Number(result.status)) || Number(result.delivery_status) === 4) {
                data.status = 'REVIEW'
                data.reviewReason = 'UPSTREAM_REFUND'
            }
            if (Number(result.status) === 1 && Number(result.delivery_status) === 1 && typeof result.secret === 'string' && result.secret.trim()) {
                data.status = 'DELIVERED'
                data.delivery = encryptDelivery(result.secret)
                data.settlesAt = new Date(Date.now() + (order.quote.holdDays ?? 7) * 86_400_000)
                data.procurementNeedsReview = procurementAmount === null || procurementAmount.gt(order.quote.cost) || procurementAmount.gt(budget)
            }
            const updated = await db.order.updateMany({ where, data })
            if (updated.count && procurementAmount === null && data.procurementNeedsReview) logger.warn(`Order ${order.id} has delivery but no confirmed procurement amount`)
        } catch {
            // Retry lookup only. A process crash or network error can leave a real purchase behind.
        }
    }
}
