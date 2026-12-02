import { amount, db, encryptDelivery } from './store'
import { upstream } from './upstream'

export async function runWorker() {
    const now = new Date()
    const orders = await db.order.findMany({
        where: { status: { in: ['PAID', 'RECONCILING'] }, nextCheck: { lte: now } },
        orderBy: { nextCheck: 'asc' },
        take: 10,
        include: { quote: { include: { product: true } } }
    })
    for (const order of orders) {
        const nextCheck = new Date(Date.now() + 120_000)
        const claimed = await db.order.updateMany({ where: { id: order.id, status: order.status, nextCheck: order.nextCheck }, data: { nextCheck } })
        if (!claimed.count) continue
        const claim = { id: order.id, status: order.status, nextCheck }
        const where = { id: order.id, status: 'RECONCILING' as const, nextCheck }

        let tradeNo = order.tradeNo
        try {
            if (order.status === 'PAID') {
                const { quote } = order
                if (!quote.product.published || quote.product.upstreamCode !== quote.code) {
                    await db.order.updateMany({ where: claim, data: { status: 'REVIEW' } })
                    continue
                }
                const fields = { num: quote.quantity, card_id: 0 }
                let increased: boolean
                try {
                    const valuation = await upstream<{ price: unknown }>('valuation', { ...fields, code: quote.code })
                    increased = amount(valuation?.price, 6).gt(quote.cost)
                } catch {
                    // No trade request was sent. A later worker can retry the price check.
                    continue
                }
                if (increased) {
                    await db.order.updateMany({ where: claim, data: { status: 'REVIEW' } })
                    continue
                }
                // Persist the dispatch boundary before making a call that may debit the account.
                const dispatch = await db.order.updateMany({ where: claim, data: { status: 'RECONCILING' } })
                if (!dispatch.count) continue
                const result = await upstream<{ tradeNo?: unknown; amount?: unknown }>('trade', {
                    ...fields,
                    shared_code: quote.code,
                    device: 0,
                    request_no: order.requestNo
                })
                if (typeof result?.tradeNo === 'string' && result.tradeNo) {
                    tradeNo = result.tradeNo
                    let procurementAmount
                    try {
                        procurementAmount = amount(result.amount, 6)
                    } catch {
                        /* The trade number remains usable for reconciliation. */
                    }
                    await db.order.updateMany({ where, data: { tradeNo, procurementAmount } })
                }
            }

            const result = await upstream<{ found?: unknown; status?: unknown; delivery_status?: unknown; trade_no?: unknown; secret?: unknown }>(
                'queryByRequest',
                { request_no: order.requestNo }
            )
            if (!result || ![true, 1, '1'].some((value) => value === result.found) || typeof result.trade_no !== 'string' || !result.trade_no) continue
            if (tradeNo && tradeNo !== result.trade_no) {
                await db.order.updateMany({ where, data: { status: 'REVIEW' } })
                continue
            }
            const data: { tradeNo: string; status?: 'DELIVERED' | 'REVIEW'; delivery?: string } = { tradeNo: result.trade_no }
            if ([2, 3, 4].includes(Number(result.status)) || Number(result.delivery_status) === 4) data.status = 'REVIEW'
            if (Number(result.status) === 1 && Number(result.delivery_status) === 1 && typeof result.secret === 'string' && result.secret.trim()) {
                data.status = 'DELIVERED'
                data.delivery = encryptDelivery(result.secret)
            }
            await db.order.updateMany({ where, data })
        } catch {
            // Retry lookup only. A process crash or network error can leave a real purchase behind.
        }
    }
}
