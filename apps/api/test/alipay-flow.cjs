const assert = require('node:assert/strict')
const { createHash, randomUUID, sign, verify } = require('node:crypto')
const { renameSync, writeFileSync } = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const { PrismaClient } = require('../generated/prisma')
const { alipayPaidAt, alipayTime } = require('../dist/alipay')

async function main() {
    assert.equal(process.env.NODE_ENV, 'test')
    assert.equal(process.env.ALIPAY_ENV, 'sandbox')
    assert.equal(process.env.SHOP_SANDBOX, '0')
    const base = 'http://127.0.0.1:' + process.env.PORT
    const db = new PrismaClient()
    async function api(path, cookie, body, extra = {}, expected = body === undefined ? 200 : 201) {
        const response = await fetch(base + '/api/v1/' + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body)
        })
        const json = await response.json()
        assert.equal(response.status, expected, path + ' ' + JSON.stringify(json))
        return json
    }
    async function user(role, options = {}) {
        const secret = randomUUID().replaceAll('-', '').repeat(2)
        const row = await db.user.create({ data: {
            email: randomUUID() + '@example.test', passwordHash: 'fixture', role, emailVerifiedAt: new Date(), ...options,
            sessions: { create: { tokenHash: createHash('sha256').update(secret).digest('hex'), expiresAt: new Date(Date.now() + 600_000) } }
        } })
        return { id: row.id, cookie: 'dayu_session=' + secret }
    }
    const notify = async (payment, patch = {}, { tamper = false, duplicate = false, expected = 200 } = {}) => {
        const fields = {
            app_id: process.env.ALIPAY_APP_ID, seller_id: process.env.ALIPAY_SELLER_ID, out_trade_no: payment.id,
            total_amount: '4.00', trade_no: 'TRADE' + payment.id, trade_status: 'TRADE_SUCCESS',
            subject: '含空格 + 百分号 % 测试单', gmt_payment: alipayTime(new Date()), ...patch
        }
        const source = Object.keys(fields).sort().map(key => key + '=' + fields[key]).join('&')
        const signature = sign('RSA-SHA256', Buffer.from(source), process.env.ALIPAY_FIXTURE_GATEWAY_PRIVATE_KEY).toString('base64')
        const body = new URLSearchParams({ ...fields, sign_type: 'RSA2', sign: signature })
        if (tamper) body.set('total_amount', '0.01')
        if (duplicate) body.append('trade_status', 'TRADE_SUCCESS')
        const response = await fetch(base + '/api/v1/webhooks/payments/alipay', { method: 'POST', body })
        const reply = await response.text()
        assert.equal(response.status, expected, reply)
        if (expected === 200) {
            assert.match(response.headers.get('content-type'), /^text\/plain/)
            assert.equal(reply, 'success')
        }
    }
    try {
        const admin = await user('SUPER_ADMIN')
        const agent = await user('AGENT', { inviteCode: randomUUID().replaceAll('-', '').repeat(2) })
        const buyer = await user('CUSTOMER', { agentId: agent.id })
        await api('admin/catalog/sync', admin.cookie, {})
        const product = (await api('admin/products', admin.cookie))[0]
        await api('admin/products/' + product.id, admin.cookie, { price: '3.10', published: true })
        const row = (await api('agent/products', agent.cookie))[0]
        await api('agent/products/' + product.id + '/price', agent.cookie, { price: '4.00', version: row.version })
        assert.equal((await api('catalog/products/' + product.id, buyer.cookie)).checkoutAvailable, true)

        async function createOrder(customer = buyer) {
            const quote = await api('quotes', customer.cookie, { productId: product.id, quantity: 1 })
            return api('orders', customer.cookie, {
                quoteId: quote.quoteId, acknowledgement: '我已经查看并且阅读商品详情和注意事项'
            }, { 'Idempotency-Key': quote.idempotencyKey })
        }
        async function start() {
            const order = await createOrder()
            const path = 'orders/' + order.id + '/payments'
            const headers = { 'Idempotency-Key': order.id }
            const [payment, repeat] = await Promise.all([api(path, buyer.cookie, {}, headers), api(path, buyer.cookie, {}, headers)])
            assert.equal(payment.id, repeat.id)
            assert.equal(payment.provider, 'alipay')
            assert.equal(order.paymentProvider, 'alipay')
            const url = new URL(payment.checkoutUrl)
            const { sign: signature, ...fields } = Object.fromEntries(url.searchParams)
            assert.equal(url.origin, 'https://openapi-sandbox.dl.alipaydev.com')
            assert.equal(fields.method, 'alipay.trade.page.pay')
            assert.equal(fields.notify_url, 'https://shop.example.test/api/v1/webhooks/payments/alipay')
            assert.equal(fields.return_url, 'https://shop.example.test/orders/' + order.id)
            assert.ok(Math.abs(Date.now() - alipayPaidAt(fields.timestamp).getTime()) < 10_000)
            const source = Object.keys(fields).sort().map(key => key + '=' + fields[key]).join('&')
            assert.ok(verify('RSA-SHA256', Buffer.from(source), process.env.ALIPAY_FIXTURE_MERCHANT_PUBLIC_KEY, Buffer.from(signature, 'base64')))
            const { out_trade_no, total_amount, time_expire } = JSON.parse(fields.biz_content)
            assert.equal(out_trade_no, payment.id)
            assert.equal(total_amount, '4.00')
            assert.equal(time_expire, alipayTime(new Date(order.expiresAt)))
            return { order, payment }
        }

        const first = await start()
        const mobile = await api('orders/' + first.order.id + '/payments', buyer.cookie, {}, {
            'Idempotency-Key': first.order.id, 'User-Agent': 'Mozilla/5.0 (iPhone) Mobile'
        })
        assert.equal(mobile.id, first.payment.id)
        const { sign: mobileSignature, ...mobileFields } = Object.fromEntries(new URL(mobile.checkoutUrl).searchParams)
        assert.equal(mobileFields.method, 'alipay.trade.wap.pay')
        const mobileSource = Object.keys(mobileFields).sort().map(key => key + '=' + mobileFields[key]).join('&')
        assert.ok(verify('RSA-SHA256', Buffer.from(mobileSource), process.env.ALIPAY_FIXTURE_MERCHANT_PUBLIC_KEY, Buffer.from(mobileSignature, 'base64')))
        const mobileBiz = JSON.parse(mobileFields.biz_content)
        assert.equal(mobileBiz.product_code, 'QUICK_WAP_WAY')
        assert.equal(mobileBiz.quit_url, 'https://shop.example.test/orders/' + first.order.id)
        assert.equal(mobileBiz.out_trade_no, first.payment.id)
        assert.equal(mobileBiz.total_amount, '4.00')
        assert.equal(mobileBiz.time_expire, alipayTime(new Date(first.order.expiresAt)))
        await api('orders/' + first.order.id + '/payments', admin.cookie, {}, { 'Idempotency-Key': first.order.id }, 404)
        await notify(first.payment, {}, { tamper: true, expected: 401 })
        await notify(first.payment, {}, { duplicate: true, expected: 401 })
        await notify(first.payment, { seller_id: '2088000000000003' }, { expected: 401 })
        await notify(first.payment, { app_id: '2021000000000003' }, { expected: 401 })
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: first.order.id } })).status, 'AWAITING_PAYMENT')
        await Promise.all([notify(first.payment), notify(first.payment, { trade_status: 'TRADE_FINISHED' })])
        const captured = await db.order.findUniqueOrThrow({ where: { id: first.order.id }, include: { earning: true, payment: true } })
        assert.ok(['PAID', 'RECONCILING', 'DELIVERED'].includes(captured.status))
        assert.equal(captured.earning.amount.toFixed(2), '0.90')
        assert.equal(captured.payment.reportedAmount.toFixed(2), '4.00')
        assert.equal(captured.payment.provider, 'ALIPAY_SANDBOX')
        await notify(first.payment, { trade_no: 'WRONG_REFERENCE' }, { expected: 409 })

        const mismatch = await start()
        await notify(mismatch.payment, { trade_no: captured.payment.reference }, { expected: 409 })
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: mismatch.order.id } })).status, 'AWAITING_PAYMENT')
        await notify(mismatch.payment, { total_amount: '3.99' })
        await notify(mismatch.payment, { total_amount: '3.99' })
        const exceptions = await api('admin/orders?status=EXCEPTIONS&reference=' + mismatch.order.id, admin.cookie)
        assert.equal(exceptions[0].reviewReason, 'PAYMENT_AMOUNT_MISMATCH')
        assert.equal(exceptions[0].payment.reportedAmount, '3.99')
        assert.equal(exceptions[0].payment.paidAt, null)
        assert.equal(await db.earning.count({ where: { orderId: mismatch.order.id } }), 0)

        const late = await start()
        await db.order.update({ where: { id: late.order.id }, data: { expiresAt: new Date(Date.now() - 2000) } })
        await notify(late.payment)
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: late.order.id } })).reviewReason, 'LATE_PAYMENT')
        assert.equal(await db.earning.count({ where: { orderId: late.order.id } }), 0)

        const delayed = await start()
        const paidBeforeDeadline = new Date(Date.now() - 60_000)
        await db.order.update({ where: { id: delayed.order.id }, data: {
            createdAt: new Date(Date.now() - 120_000), expiresAt: new Date(Date.now() - 30_000)
        } })
        await notify(delayed.payment, { gmt_payment: alipayTime(paidBeforeDeadline) })
        assert.ok(['PAID', 'RECONCILING', 'DELIVERED'].includes((await db.order.findUniqueOrThrow({ where: { id: delayed.order.id } })).status))

        const legacy = await createOrder()
        await db.order.update({ where: { id: legacy.id }, data: { paymentProvider: 'SANDBOX' } })
        await api('orders/' + legacy.id + '/payments', buyer.cookie, {}, { 'Idempotency-Key': legacy.id }, 503)
        await db.order.update({ where: { id: legacy.id }, data: {
            status: 'PAID', payment: { create: { key: legacy.id, paidAt: new Date() } }
        } })

        const queried = await start()
        const closed = await start()
        const badQuery = await start()
        await db.order.update({ where: { id: closed.order.id }, data: { expiresAt: new Date(Date.now() - 2000) } })
        const paid = { trade_status: 'TRADE_SUCCESS', total_amount: '4.00', send_pay_date: alipayTime(new Date()) }
        const fixturePath = process.env.ALIPAY_FIXTURE_RESPONSES
        const refundRequest = randomUUID()
        writeFileSync(fixturePath + '.new', JSON.stringify({
            [mismatch.payment.id]: { refunds: { [refundRequest]: { trade_no: 'TRADE' + mismatch.payment.id, refund_amount: '3.99' } } },
            [queried.payment.id]: { ...paid, trade_no: 'QUERY' + queried.payment.id },
            [closed.payment.id]: { trade_status: 'WAIT_BUYER_PAY', total_amount: '4.00' },
            [badQuery.payment.id]: { ...paid, trade_no: 'BAD' + badQuery.payment.id, corrupt: true }
        }))
        renameSync(fixturePath + '.new', fixturePath)
        const refund = { orderId: mismatch.order.id, reference: refundRequest, quantity: 1, amount: '3.99' }
        await api('admin/settlements/refunds', admin.cookie, { ...refund, reference: randomUUID() }, {}, 409)
        await api('admin/settlements/refunds', admin.cookie, { ...refund, amount: '4.00' }, {}, 409)
        await api('admin/settlements/refunds', admin.cookie, refund)
        await api('admin/settlements/refunds', admin.cookie, refund)
        assert.equal((await api('orders/' + mismatch.order.id, buyer.cookie)).status, 'REFUNDED')
        const ids = [queried.payment.id, closed.payment.id, badQuery.payment.id]
        await db.payment.updateMany({ where: { id: { in: ids } }, data: { nextCheck: new Date(0) } })
        let results
        for (let i = 0; i < 36; i++) {
            results = await db.payment.findMany({ where: { id: { in: ids } } })
            if (results.find(entry => entry.id === queried.payment.id).paidAt && results.find(entry => entry.id === closed.payment.id).closedAt &&
                results.find(entry => entry.id === badQuery.payment.id).nextCheck.getTime() > 0) break
            await delay(500)
        }
        assert.ok(results.find(entry => entry.id === queried.payment.id).paidAt)
        assert.ok(results.find(entry => entry.id === closed.payment.id).closedAt)
        assert.equal(results.find(entry => entry.id === badQuery.payment.id).paidAt, null)
        assert.equal((await api('orders/' + closed.order.id, buyer.cookie)).checkoutAvailable, false)
        await notify(queried.payment, { trade_no: 'QUERY' + queried.payment.id })
        assert.equal(await db.earning.count({ where: { beneficiaryId: agent.id } }), 3)
        for (let i = 0; i < 36 && (await db.order.findUniqueOrThrow({ where: { id: queried.order.id } })).status !== 'DELIVERED'; i++) await delay(500)
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: queried.order.id } })).status, 'DELIVERED')
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: legacy.id } })).status, 'PAID')
        await api('admin/settlements/orders/' + queried.order.id + '/review', admin.cookie, { action: 'HOLD_REFUND', note: 'Prepare refund' })
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: queried.order.id } })).reviewReason, 'REFUND_PENDING')
        await notify(queried.payment, { trade_no: 'QUERY' + queried.payment.id, trade_status: 'TRADE_CLOSED' })
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: queried.order.id } })).reviewReason, 'CHANNEL_REFUND')
        await notify(queried.payment, { trade_no: 'QUERY' + queried.payment.id })
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: queried.order.id } })).status, 'REVIEW')

        const unknown = await start()
        await notify(unknown.payment, { gmt_payment: '' })
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: unknown.order.id } })).reviewReason, 'PAYMENT_TIME_UNKNOWN')
        assert.equal(await db.earning.count({ where: { orderId: unknown.order.id } }), 0)
        await notify(unknown.payment)
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: unknown.order.id } })).status, 'PAID')

        const limited = await user('CUSTOMER')
        const orders = []
        for (let i = 0; i < 6; i++) orders.push(await createOrder(limited))
        const responses = await Promise.all(orders.map(order => fetch(base + '/api/v1/orders/' + order.id + '/payments', {
            method: 'POST', headers: { Origin: base, Cookie: limited.cookie, 'Content-Type': 'application/json', 'Idempotency-Key': order.id }, body: '{}'
        })))
        assert.deepEqual(responses.map(response => response.status).sort(), [201, 201, 201, 201, 201, 429])
        console.log('Alipay flow passed: signed checkout, callback validation, refund verification and holds, payment time, concurrent checkout limit, signed query, and procurement isolation.')
    } finally {
        await db.$disconnect()
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
