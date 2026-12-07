const assert = require('node:assert/strict')
const { createHmac, randomUUID } = require('node:crypto')
const { existsSync, readFileSync, writeFileSync, unlinkSync } = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const { PrismaClient } = require('../generated/prisma')
const { decryptDelivery, encryptDelivery } = require('../dist/store')
const orderBody = quote => ({ quoteId: quote.quoteId, acknowledgement: '我已经查看并且阅读商品详情和注意事项' })

async function main() {
    const { SHOP_SANDBOX, PAYMENT_WEBHOOK_KEY, MALL_API_BASE, PORT = 3000 } = process.env
    assert.equal(SHOP_SANDBOX, '1')
    assert.match(new URL(MALL_API_BASE).hostname, /^(localhost|127\.0\.0\.1|\[::1\])$/)
    assert.ok(PAYMENT_WEBHOOK_KEY)
    const base = 'http://127.0.0.1:' + Number(PORT) + '/api/v1/'
    const db = new PrismaClient()

    async function request(path, { method = 'GET', body, headers, status } = {}) {
        const response = await fetch(base + path, {
            method,
            headers: { Origin: new URL(base).origin, ...(body && { 'Content-Type': 'application/json' }), ...headers },
            body: typeof body === 'string' ? body : body && JSON.stringify(body),
            signal: AbortSignal.timeout(10_000)
        })
        if (status) assert.equal(response.status, status, path + ' ' + await response.clone().text())
        else assert.ok(response.ok, path + ': HTTP ' + response.status + ' ' + await response.clone().text())
        return { data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
    }

    const post = (path, body, headers, status) => request(path, { method: 'POST', body, headers, status })
    assert.equal((await request('health')).data.ready, true)
    await request('admin/products', { status: 401 })
    await request('admin/announcement', { status: 401 })
    const admin = await login({ admin: true })
    const draft = { title: 'Store notice', content: 'First line\nSecond line', enabled: false }
    await post('admin/announcement', draft, admin)
    assert.equal((await request('announcement')).data.announcement, null)
    assert.equal((await request('admin/announcement', { headers: admin })).data.announcement.content, draft.content)
    await request('admin/announcement', { method: 'POST', headers: admin, body: { ...draft, enabled: true, title: '' }, status: 400 })
    const live = (await post('admin/announcement', { ...draft, enabled: true }, admin)).data.announcement
    assert.deepEqual((await request('announcement')).data.announcement, live)
    const replaced = (await post('admin/announcement', { ...draft, enabled: true, title: 'New notice' }, admin)).data.announcement
    assert.notEqual(replaced.version, live.version)
    await post('admin/announcement', draft, admin)
    assert.equal((await request('announcement')).data.announcement, null)
    await request('admin/products', { headers: { 'X-Admin-Key': 'old-key' }, status: 401 })
    await post('admin/catalog/sync', {}, admin)
    const { data: products } = await request('admin/products', { headers: admin })
    const fixture = products.find((product) => product.upstreamCode === 'FIXTURE')
    assert.ok(fixture)
    assert.equal(fixture.upstreamCost, '2.125')
    assert.equal(fixture.stock, 99)
    assert.equal(Object.hasOwn(fixture, 'upstreamCatalog'), false)
    await request('catalog/products/' + fixture.id, { status: 404 })
    assert.deepEqual((await request('catalog/products?recommended=1')).data, [])
    await request('admin/products/' + fixture.id + '/cost', { status: 401 })
    assert.deepEqual((await request('admin/products/' + fixture.id + '/cost', { headers: admin })).data, { cost: '2', minimumPrice: '2.00', stock: 99 })
    await request('admin/products/' + fixture.id, { method: 'POST', headers: admin, body: { published: true, price: '1.99' }, status: 400 })
    await request('admin/products/' + fixture.id, { method: 'POST', headers: admin, body: { published: false, price: '1.99' }, status: 400 })
    await request('admin/products/' + fixture.id, { method: 'POST', headers: admin, body: { published: true, price: '3.00' } })
    try {
        await db.product.update({ where: { id: fixture.id }, data: { price: '1.99', upstreamCost: null, name: 'Stale catalog name' } })
        assert.ok(!(await request('catalog/products')).data.some((product) => product.id === fixture.id))
        const { name, published, price, upstreamCost } = await db.product.findUniqueOrThrow({ where: { id: fixture.id } })
        assert.equal(name, 'Stale catalog name')
        assert.equal(published, true)
        assert.equal(price.toString(), '1.99')
        assert.equal(upstreamCost, null)
    } finally {
        await post('admin/catalog/sync', {}, admin)
        await db.$disconnect()
    }
    await request('admin/products/' + fixture.id, { method: 'POST', headers: admin, body: { published: true, price: '3.00' } })
    assert.ok((await request('catalog/categories')).data.some((category) => category.id === fixture.categoryId))
    assert.equal((await request('catalog/products?recommended=1')).data[0].price, '3.00')
    if (process.env.SANDBOX_UPSTREAM_FIXTURE) {
        try {
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ emptyCatalog: true }))
            await post('admin/catalog/sync', {}, admin, 503)
            assert.ok((await request('catalog/products')).data.some(product => product.id === fixture.id))
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ valuationUnavailable: true }))
            await post('admin/products/' + fixture.id, { published: false }, admin)
            assert.ok(!(await request('catalog/products')).data.some(product => product.id === fixture.id))
            unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/products/' + fixture.id, { published: true, price: '3.00' }, admin)
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ valuationPrice: 4 }))
            assert.ok((await request('catalog/products')).data.some(product => product.id === fixture.id))
            await request('catalog/products/' + fixture.id, { status: 404 })
            await post('admin/catalog/sync', {}, admin)
            assert.ok(!(await request('catalog/products')).data.some(product => product.id === fixture.id))
        } finally {
            if (existsSync(process.env.SANDBOX_UPSTREAM_FIXTURE)) unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/catalog/sync', {}, admin)
        }
        const extraProducts = Array.from({ length: 5 }, (_, i) => ({ id: fixture.id + i + 1, code: 'EXTRA-' + i, name: 'Extra product ' + i, price: '2.00' }))
        try {
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ extraProducts }))
            await post('admin/catalog/sync', {}, admin)
            for (const { id } of extraProducts.slice(0, 4)) await post('admin/products/' + id, { published: true, price: '3.00' }, admin)
            const { data: featured } = await request('catalog/products?recommended=1')
            assert.equal(new Set(featured.map(product => product.id)).size, 4)
            assert.ok(featured.every(product => product.id !== extraProducts[4].id))
            assert.deepEqual((await request('catalog/products?recommended=1')).data, featured)
            assert.equal((await request('catalog/products?categoryId=' + fixture.categoryId)).data.length, 5)
        } finally {
            unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/catalog/sync', {}, admin)
            const remaining = (await request('catalog/products?categoryId=' + fixture.categoryId)).data
            assert.equal(remaining.length, 5)
            for (const { id } of extraProducts.slice(0, 4)) await post('admin/products/' + id, { published: false }, admin)
        }
    }
    assert.ok(
        (await request('catalog/products?categoryId=' + fixture.categoryId)).data.some(
            (product) => product.id === fixture.id && product.price === '3.00' && product.tags.includes('Digital') && !Object.hasOwn(product, 'upstreamCatalog')
        )
    )
    const { data: details } = await request('catalog/products/' + fixture.id)
    assert.equal(details.description, 'Sandbox description')
    assert.equal(details.descriptionMarkup, '<p>Sandbox description</p>')
    assert.deepEqual(details.tags, ['Digital', 'Instant'])
    assert.equal(details.stock, '99')
    assert.equal(details.deliveryWay, 0)
    for (const field of ['upstreamCatalog', 'upstreamDetail', 'upstreamCode', 'upstreamCost', 'config', 'widget']) {
        assert.equal(Object.hasOwn(details, field), false)
    }
    await db.$connect()
    try {
        const saved = await db.product.findUniqueOrThrow({ where: { id: fixture.id } })
        assert.equal(saved.upstreamCatalog.tags, 'Digital,Instant')
        assert.deepEqual(saved.upstreamDetail.config, { internal: true })
        assert.deepEqual(saved.upstreamDetail.widget, [{ name: 'internal-field' }])
    } finally {
        await db.$disconnect()
    }
    const { data: audit } = await request('admin/audit', { headers: admin })
    assert.ok(audit.some((entry) => entry.action === 'product.update' && entry.operator && entry.details.id === fixture.id && entry.details.price === '3.00'))

    async function login(options = {}) {
        const credentials = { email: randomUUID() + '@example.test', password: randomUUID() }
        const { data: { id, verificationRequired } } = await post('auth/register', { ...credentials, ...(options.ref ? { ref: options.ref } : {}) })
        if (options.admin || options.verified) {
            await db.user.update({ where: { id }, data: { emailVerifiedAt: new Date(), ...(options.admin ? { role: 'SUPER_ADMIN' } : {}) } })
        }
        if (verificationRequired && !options.admin && !options.verified) {
            const outbox = process.env.SANDBOX_MAIL_OUTBOX
            assert.ok(outbox, 'Use a local mail outbox fixture for this test')
            const tokenFromOutbox = (purpose) => {
                const emails = readFileSync(outbox, 'utf8')
                    .trim()
                    .split('\n')
                    .map((line) => JSON.parse(line))
                const message = emails.findLast((mail) => mail.to.includes(credentials.email) && mail.text.includes('#' + purpose + '='))
                assert.ok(message)
                return new URLSearchParams(new URL(message.text.split('\n')[1]).hash.slice(1)).get(purpose)
            }
            await request('auth/login', { method: 'POST', body: credentials, status: 403 })
            const verification = { token: tokenFromOutbox('verify') }
            await post('auth/verify', verification)
            await request('auth/verify', { method: 'POST', body: verification, status: 400 })
            const oldSession = (await post('auth/login', credentials)).cookie
            await post('auth/reset/request', { email: credentials.email })
            const reset = { token: tokenFromOutbox('reset'), password: randomUUID() }
            await post('auth/reset', reset)
            await request('auth/reset', { method: 'POST', body: reset, status: 400 })
            await request('auth/me', { headers: { Cookie: oldSession }, status: 401 })
            await request('auth/login', { method: 'POST', body: credentials, status: 401 })
            credentials.password = reset.password
        }
        const { cookie } = await post('auth/login', credentials)
        assert.ok(cookie)
        return { Cookie: cookie }
    }

    if (process.env.SANDBOX_MAIL_OUTBOX) await delay(60_500)
    const customer = await login()
    await request('admin/announcement', { method: 'POST', headers: customer, body: { ...draft, enabled: true }, status: 403 })
    if (process.env.SANDBOX_MAIL_OUTBOX) await delay(60_500)
    const otherCustomer = await login()
    const { data: buyer } = await request('auth/me', { headers: customer })
    const quoteKey = { userId_productId: { userId: buyer.id, productId: fixture.id } }
    const quoteFor = async (headers = customer, quantity = 2) => (await post('quotes', { productId: fixture.id, quantity }, headers)).data
    const [quote, simultaneous] = await Promise.all([quoteFor(), quoteFor()])
    assert.equal(simultaneous.total, quote.total)
    assert.notEqual(simultaneous.idempotencyKey, quote.idempotencyKey)
    const recorded = await db.quote.findUniqueOrThrow({ where: quoteKey })
    assert.equal(await db.quote.count({ where: { userId: buyer.id, productId: fixture.id } }), 1)
    assert.equal((await quoteFor()).total, quote.total)
    await request('orders', { method: 'POST', body: orderBody(quote), headers: { ...otherCustomer, 'Idempotency-Key': randomUUID() }, status: 404 })
    const single = await quoteFor(customer, 1)
    assert.equal(single.total, '3.00')
    const expiredProof = JSON.parse(decryptDelivery(single.quoteId, 'quote'))
    const expired = { quoteId: encryptDelivery(JSON.stringify({ ...expiredProof, expiresAt: 0 }), 'quote') }
    await request('orders', { method: 'POST', body: orderBody(expired), headers: { ...customer, 'Idempotency-Key': randomUUID() }, status: 409 })
    assert.equal((await quoteFor(customer, 1)).total, single.total)
    assert.deepEqual(await db.quote.findUniqueOrThrow({ where: quoteKey }), recorded)
    assert.equal(quote.total, '6.00')
    const orderHeaders = { ...customer, 'Idempotency-Key': quote.idempotencyKey }
    await request('orders', { method: 'POST', body: { quoteId: quote.quoteId }, headers: orderHeaders, status: 400 })
    await request('orders', { method: 'POST', body: { ...orderBody(quote), acknowledgement: '我已经查看' }, headers: orderHeaders, status: 400 })
    const { data: order } = await post('orders', orderBody(quote), orderHeaders)
    const { data: secondOrder } = await post('orders', orderBody(simultaneous), { ...customer, 'Idempotency-Key': simultaneous.idempotencyKey })
    assert.notEqual(secondOrder.id, order.id)
    assert.equal((await quoteFor()).total, quote.total)
    assert.deepEqual(await db.quote.findUniqueOrThrow({ where: quoteKey }), recorded)
    assert.equal((await post('orders', { quoteId: quote.quoteId }, orderHeaders)).data.id, order.id)
    await request('orders/' + order.id, { headers: otherCustomer, status: 404 })
    const { data: payment } = await post('orders/' + order.id + '/payments', undefined, { ...customer, 'Idempotency-Key': randomUUID() })
    const reference = randomUUID()
    const body = JSON.stringify({ eventId: randomUUID(), paymentId: payment.id, total: quote.total, currency: quote.currency, reference })
    const signature = createHmac('sha256', PAYMENT_WEBHOOK_KEY).update(body).digest('hex')
    for (let i = 0; i < 2; i++) await post('webhooks/payments/sandbox', body, { 'X-Payment-Signature': signature })

    const orderPath = 'orders/' + order.id
    let state
    for (let i = 0; i < 25; i++) {
        state = (await request(orderPath, { headers: customer })).data.status
        if (state === 'DELIVERED' || state === 'REVIEW') break
        await delay(500)
    }
    assert.equal(state, 'DELIVERED')
    const {
        data: [ledger]
    } = await request('admin/orders?status=DELIVERED&reference=' + reference, { headers: admin })
    assert.equal(ledger.id, order.id)
    assert.deepEqual((await request('admin/orders?status=REVIEW&reference=' + reference, { headers: admin })).data, [])
    assert.equal(ledger.tradeNo, 'FIXTURE-' + ledger.requestNo)
    assert.equal(ledger.procurementAmount, '4')
    assert.equal(ledger.delivery, undefined)
    assert.equal((await request(orderPath + '/delivery', { headers: customer })).data.content, 'SANDBOX-DELIVERY-' + ledger.requestNo)
    await request(orderPath + '/delivery', { headers: otherCustomer, status: 404 })
    const beforeUnpublish = await quoteFor()
    await post('admin/products/' + fixture.id, { published: false }, admin)
    await post('admin/products/' + fixture.id, { published: true, price: '3.00' }, admin)
    await request('orders', { method: 'POST', body: orderBody(beforeUnpublish),
        headers: { ...customer, 'Idempotency-Key': beforeUnpublish.idempotencyKey }, status: 409 })
    if (!process.env.SANDBOX_MAIL_OUTBOX) {
        try {
            const agent = await login({ verified: true })
            const { data: account } = await request('auth/me', { headers: agent })
            const statusPath = 'admin/accounts/' + account.id + '/agent'
            const enable = () => post(statusPath, { enabled: true }, admin)
            const disable = () => post(statusPath, { enabled: false }, admin)
            await enable()
            const { data: other } = await request('auth/me', { headers: otherCustomer })
            await db.user.update({ where: { id: other.id }, data: { emailVerifiedAt: new Date() } })
            await post('admin/accounts/' + other.id + '/agent', { enabled: true }, admin)
            const { data: profile } = await request('agent/me', { headers: agent })
            const ref = new URL(profile.invitation, base).searchParams.get('ref')
            const agentCustomer = await login({ ref })
            const { data: agentBuyer } = await request('auth/me', { headers: agentCustomer })
            const agentQuoteKey = { userId_productId: { userId: agentBuyer.id, productId: fixture.id } }
            const productPath = 'agent/products/' + fixture.id + '/price'
            const mainPath = 'admin/products/' + fixture.id
            const mainPrice = (price) => post(mainPath, { published: true, price }, admin)
            const agentRow = async () => (await request('agent/products', { headers: agent })).data.find((row) => row.id === fixture.id)
            const setPrice = async (price) => post(productPath, { price, version: (await agentRow()).version }, agent)
            const agentQuote = async () => (await post('quotes', { productId: fixture.id, quantity: 2 }, agentCustomer)).data
            const customerOrderHeaders = { ...agentCustomer, 'Idempotency-Key': randomUUID() }
            const staleOrderHeaders = { ...agentCustomer, 'Idempotency-Key': randomUUID() }
            await request('admin/products', { headers: agent, status: 403 })
            await request(statusPath, { method: 'POST', body: { enabled: false }, headers: { ...admin, Origin: 'https://example.invalid' }, status: 403 })
            await request(productPath, { method: 'POST', body: { price: '2.99', version: (await agentRow()).version }, headers: agent, status: 400 })
            const beforeAgentChange = await agentQuote()
            assert.equal(beforeAgentChange.total, '6.00')
            await setPrice('4.00')
            await request('orders', { method: 'POST', body: orderBody(beforeAgentChange), headers: staleOrderHeaders, status: 409 })
            assert.equal((await request('catalog/products/' + fixture.id, { headers: agentCustomer })).data.price, '4.00')
            assert.equal((await request('catalog/products/' + fixture.id, { headers: customer })).data.price, '3.00')
            assert.equal(Object.hasOwn(await agentRow(), 'upstreamCost'), false)
            const oldQuote = await agentQuote()
            assert.equal((await db.quote.findUniqueOrThrow({ where: agentQuoteKey })).unitPrice.toFixed(2), '4.00')
            const { data: oldOrder } = await post('orders', orderBody(oldQuote), customerOrderHeaders)
            const stale = await agentQuote()
            await disable()
            assert.equal((await agentQuote()).total, '6.00')
            await request('orders', { method: 'POST', body: orderBody(stale), headers: staleOrderHeaders, status: 409 })
            assert.equal((await post('orders', { quoteId: oldQuote.quoteId }, customerOrderHeaders)).data.id, oldOrder.id)
            await request('agent/products', { headers: agent, status: 403 })
            await mainPrice('5.00')
            await mainPrice('3.00')
            const disabledQuote = await agentQuote()
            await enable()
            await request('orders', { method: 'POST', body: orderBody(disabledQuote), headers: staleOrderHeaders, status: 409 })
            assert.equal((await agentRow()).customPrice, '4.00')
            assert.notEqual((await request('agent/me', { headers: agent })).data.invitation, profile.invitation)
            const belowNewFloor = await agentQuote()
            const priorQuote = await db.quote.findUniqueOrThrow({ where: agentQuoteKey })
            const priorAuditCount = await db.operationAudit.count()
            await db.$executeRaw`ALTER TABLE "PriceChangeNotification" ADD CONSTRAINT "sandbox_reject_test_price" CHECK ("newPrice" <> 5.01)`
            try {
                await request(mainPath, { method: 'POST', body: { published: true, price: '5.01' }, headers: admin, status: 500 })
                assert.equal((await agentRow()).customPrice, '4.00')
                assert.equal((await agentRow()).mainPrice, '3.00')
                assert.deepEqual(await db.quote.findUniqueOrThrow({ where: agentQuoteKey }), priorQuote)
                assert.equal(await db.operationAudit.count(), priorAuditCount)
            } finally {
                await db.$executeRaw`ALTER TABLE "PriceChangeNotification" DROP CONSTRAINT "sandbox_reject_test_price"`
            }
            await Promise.all([mainPrice('5.00'), mainPrice('5.00').catch(async () => mainPrice('5.00'))])
            await request('orders', { method: 'POST', body: orderBody(belowNewFloor), headers: { ...agentCustomer, 'Idempotency-Key': randomUUID() }, status: 409 })
            await mainPrice('3.00')
            assert.equal((await agentRow()).customPrice, '5.00')
            const notices = (await request('agent/notifications', { headers: agent })).data
            assert.equal(notices.unreadCount, 2)
            assert.equal(notices.list[0].newPrice, '3.00')
            const readPath = 'agent/notifications/' + notices.list[0].id + '/read'
            const otherNotices = (await request('agent/notifications', { headers: otherCustomer })).data
            await request(readPath, { method: 'POST', body: {}, headers: otherCustomer, status: 404 })
            const { data: read } = await post(readPath, {}, agent)
            assert.equal((await request('agent/notifications', { headers: otherCustomer })).data.unreadCount, otherNotices.unreadCount)
            assert.deepEqual((await post(readPath, {}, agent)).data, read)
            assert.equal((await request('agent/notifications', { headers: agent })).data.unreadCount, 1)
            const { version } = await agentRow()
            const { data: clear } = await post(productPath + '/clear', { version }, agent)
            assert.equal(clear.customPrice, null)
            assert.equal(clear.price, '3.00')
            assert.deepEqual((await post(productPath + '/clear', { version: clear.version }, agent)).data, clear)
            await request(productPath + '/clear', { method: 'POST', body: { version }, headers: agent, status: 409 })
            if (process.env.SANDBOX_UPSTREAM_FIXTURE) {
                await setPrice('4.00')
                const oldVersion = (await agentRow()).version
                const old = await agentQuote()
                try {
                    writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ code: 'REPLACEMENT' }))
                    await post('admin/catalog/sync', {}, admin)
                    await mainPrice('3.00')
                    assert.equal((await agentRow()).customPrice, null)
                    await request(productPath, { method: 'POST', body: { price: '4.00', version: oldVersion }, headers: agent, status: 409 })
                    await request('orders', { method: 'POST', body: orderBody(old), headers: { ...agentCustomer, 'Idempotency-Key': randomUUID() }, status: 409 })
                    assert.equal((await agentQuote()).total, '6.00')
                } finally {
                    unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
                    await post('admin/catalog/sync', {}, admin)
                }
            }
        } finally {
            await db.$disconnect()
        }
    }
    console.log('Sandbox flow passed: catalog, login, quote, idempotent order and settlement, procurement, delivery and reconciliation.')
    if (!process.env.SANDBOX_MAIL_OUTBOX) console.log('Agent checks passed: roles, invitation, pricing floor, disable and restore, notification isolation and rollback, and order retries.')
    if (!process.env.SANDBOX_MAIL_OUTBOX && process.env.SANDBOX_UPSTREAM_FIXTURE) console.log('Upstream replacement checks passed: old quotes and stale price edits were rejected.')
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
