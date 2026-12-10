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
    for (const path of ['admin/access', 'admin/dashboard', 'admin/agents']) await request(path, { status: 401 })
    const admin = await login({ admin: true })
    const { data: access } = await request('admin/access', { headers: admin })
    assert.equal(access.role, 'SUPER_ADMIN')
    assert.equal(access.defaultPath, 'dashboard')
    assert.deepEqual(access.routes.map(route => route.path), ['dashboard', 'products', 'orders', 'agents'])
    assert.ok(access.permissions.includes('announcement:manage'))
    assert.deepEqual(access.redirects.find(route => route.path === 'announcement'), { path: 'announcement', section: 'announcement' })
    assert.equal((await request('auth/me', { headers: admin })).data.adminPath, '/admin/dashboard')
    assert.deepEqual((await request('admin/agents', { headers: admin })).data, { rows: [], total: 0 })
    const draft = { title: 'Store notice', content: 'First line\nSecond line', enabled: false }
    await post('admin/announcement', draft, admin)
    assert.equal((await request('announcement')).data.announcement, null)
    assert.equal((await request('admin/announcement', { headers: admin })).data.announcement.content, draft.content)
    await request('admin/announcement', { method: 'POST', headers: admin, body: { ...draft, enabled: true, title: '' }, status: 400 })
    const live = (await post('admin/announcement', { ...draft, enabled: true }, admin)).data.announcement
    assert.deepEqual((await request('announcement')).data.announcement, live)
    assert.equal(live.contentMarkup, null)
    const { data: { announcement: formatted } } = await post('admin/announcement', {
        title: 'Formatted notice', enabled: true,
        contentMarkup: '<h3 style="color:red">Read &amp; verify</h3><p><strong>Support</strong><br>' +
            '<a href="https://example.test/help" onclick="void 0">Help</a><a href="javascript:void(0)">Text only</a></p>' +
            '<script>Excluded text</script><hr>'
    }, admin)
    assert.equal(formatted.content, 'Read & verify\nSupport\nHelpText only')
    assert.equal(formatted.contentMarkup, '<h3>Read &amp; verify</h3><p><strong>Support</strong><br />' +
        '<a href="https://example.test/help" target="_blank" rel="noopener noreferrer">Help</a>Text only</p><hr />')
    assert.deepEqual((await request('announcement')).data.announcement, formatted)
    await post('admin/announcement', { title: 'Empty notice', enabled: true, contentMarkup: '<p>&nbsp;</p><hr>' }, admin, 400)
    const replaced = (await post('admin/announcement', { ...draft, enabled: true, title: 'New notice' }, admin)).data.announcement
    assert.notEqual(replaced.version, live.version)
    assert.equal(replaced.contentMarkup, null)
    await post('admin/announcement', draft, admin)
    assert.equal((await request('announcement')).data.announcement, null)
    await request('admin/products', { headers: { 'X-Admin-Key': 'old-key' }, status: 401 })
    await post('admin/catalog/sync', {}, admin)
    await db.backgroundTask.update({ where: { name: 'catalog' }, data: { owner: 'fixture-lock', leaseUntil: new Date(Date.now() + 20_000) } })
    try {
        const { data: queued } = await post('admin/catalog/sync', {}, admin, 202)
        assert.equal(queued.status, 'running')
        assert.equal((await request('admin/catalog/sync', { headers: admin })).data.running, true)
    } finally {
        await db.backgroundTask.updateMany({ where: { name: 'catalog', owner: 'fixture-lock' }, data: { owner: null, leaseUntil: null } })
    }
    assert.equal((await request('admin/catalog/sync', { headers: admin })).data.running, false)
    const { data: products } = await request('admin/products', { headers: admin })
    const fixture = products.find((product) => product.upstreamCode === 'FIXTURE')
    assert.ok(fixture)
    assert.equal(fixture.upstreamCost, '2.125')
    assert.equal(fixture.salePauseReason, 'UNPUBLISHED')
    assert.equal(fixture.stock, 99)
    assert.equal(Object.hasOwn(fixture, 'upstreamCatalog'), false)
    await request('catalog/products/' + fixture.id, { status: 404 })
    assert.deepEqual((await request('catalog/products?recommended=1')).data, [])
    await request('admin/products/' + fixture.id + '/cost', { status: 401 })
    assert.deepEqual((await request('admin/products/' + fixture.id + '/cost', { headers: admin })).data, { cost: '2', minimumPrice: '2.00', stock: 99 })
    await request('admin/products/' + fixture.id, { method: 'POST', headers: admin, body: { published: true, price: '1.99' }, status: 400 })
    await request('admin/products/' + fixture.id, { method: 'POST', headers: admin, body: { published: false, price: '1.99' }, status: 400 })
    const fixturePath = 'admin/products/' + fixture.id
    const { data: initialPublication } = await post(fixturePath, { published: true, price: '3.00' }, admin)
    const { data: hidden } = await post(fixturePath, { published: false, revision: initialPublication.revision }, admin)
    assert.equal(hidden.published, false)
    await request('catalog/products/' + fixture.id, { status: 404 })
    const { data: visible } = await post(fixturePath, { published: true, revision: hidden.revision }, admin)
    assert.equal(visible.published, true)
    assert.equal(Number(visible.price), 3)
    const readFixture = async () => (await request('admin/products', { headers: admin })).data.find(product => product.id === fixture.id)
    assert.equal((await readFixture()).cost, '2')
    assert.equal((await readFixture()).salePauseReason, null)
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
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ ipNotAllowed: true }))
            const detail = 'The API server outbound IP is not on the supplier allowlist'
            assert.equal((await post('admin/catalog/sync', {}, admin, 503)).data.message, detail)
            for (const path of [fixturePath + '/cost', 'admin/upstream/balance']) {
                assert.equal((await request(path, { headers: admin, status: 503 })).data.message, detail)
            }
            assert.equal((await request('admin/catalog/sync', { headers: admin })).data.running, false)
            assert.equal((await readFixture()).salePauseReason, null)
        } finally {
            unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
        }
        const verifyHidden = async () => {
            assert.equal(await readFixture(), undefined)
            const { data: page } = await request('admin/products/page?search=' + fixture.upstreamCode, { headers: admin })
            assert.deepEqual(page.rows, [])
            assert.equal(page.total, 0)
        }
        const fallbackProducts = [{ id: 998, code: 'STILL-ON-SALE', name: 'Still available', price: '2' }]
        const saveSupplier = value => writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify(value))
        try {
            saveSupplier({ fixtureOmitted: true, detailUnavailable: true, extraProducts: fallbackProducts })
            const { data: uncertain } = await post('admin/catalog/sync', {}, admin)
            assert.ok(uncertain.failedIds.includes(fixture.id))
            assert.ok(await readFixture())
            saveSupplier({ fixtureOffShelf: true, extraProducts: fallbackProducts })
            assert.deepEqual((await request('admin/products/' + fixture.id + '/cost', { headers: admin })).data, {
                upstreamUnavailable: true, cost: '2', minimumPrice: '2.00', stock: 99
            })
            await verifyHidden()
            const { data: synced } = await post('admin/catalog/sync', {}, admin)
            assert.ok(synced.unavailableIds.includes(fixture.id))
            assert.ok(!(await request('catalog/products')).data.some(product => product.id === fixture.id))
            await request('catalog/products/' + fixture.id, { status: 404 })
        } finally {
            unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/catalog/sync', {}, admin)
        }
        assert.ok((await request('catalog/products')).data.some(product => product.id === fixture.id))
        await post(fixturePath, { published: false }, admin)
        try {
            saveSupplier({ fixtureOffShelf: true, extraProducts: fallbackProducts })
            assert.equal((await post(fixturePath, { published: true }, admin, 404)).data.message, 'Product is unpublished upstream')
            await verifyHidden()
            saveSupplier({})
            await post('admin/catalog/sync', {}, admin)
            assert.equal((await readFixture()).published, false)

            saveSupplier({ fixtureOffShelf: true, extraProducts: fallbackProducts })
            const { data: synced } = await post('admin/catalog/sync', {}, admin)
            assert.ok(synced.unavailableIds.includes(fixture.id))
            await verifyHidden()
        } finally {
            unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/catalog/sync', {}, admin)
        }
        assert.equal((await readFixture()).price, '3')
        await post(fixturePath, { published: true }, admin)
        try {
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ emptyCatalog: true }))
            await post('admin/catalog/sync', {}, admin, 503)
            assert.ok((await request('catalog/products')).data.some(product => product.id === fixture.id))
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ valuationUnavailable: true }))
            const fallback = (await request('catalog/products/' + fixture.id)).data
            assert.equal(fallback.description, 'Sandbox description')
            assert.equal(fallback.checkoutAvailable, false)
            assert.equal(fallback.checkoutNotice, 'SUPPLIER_UNAVAILABLE')
            await post('admin/products/' + fixture.id, { published: false }, admin)
            assert.ok(!(await request('catalog/products')).data.some(product => product.id === fixture.id))
            unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/products/' + fixture.id, { published: true, price: '3.00' }, admin)
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ valuationPrice: 4 }))
            assert.ok((await request('catalog/products')).data.some(product => product.id === fixture.id))
            await request('catalog/products/' + fixture.id, { status: 404 })
            await post('admin/catalog/sync', {}, admin)
            assert.ok(!(await request('catalog/products')).data.some(product => product.id === fixture.id))
            assert.equal((await readFixture()).salePauseReason, 'BELOW_COST')
        } finally {
            if (existsSync(process.env.SANDBOX_UPSTREAM_FIXTURE)) unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            await post('admin/catalog/sync', {}, admin)
        }
        const extraProducts = Array.from({ length: 5 }, (_, i) => ({ id: fixture.id + i + 1, code: 'EXTRA-' + i, name: 'Extra product ' + i, price: '2.00' }))
        try {
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ extraProducts }))
            await post('admin/catalog/sync', {}, admin)
            const { data: firstPrice } = await post('admin/products/batch/preview', {
                ids: [extraProducts[4].id], action: 'adjust', percent: '25'
            }, admin)
            assert.equal(firstPrice.rows[0].oldPrice, '0.00')
            assert.equal(firstPrice.rows[0].price, '2.50')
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
    const { data: productAudit } = await request('admin/audit?scope=products', { headers: admin })
    assert.ok(productAudit.some(entry => entry.action === 'catalog.sync'))
    assert.ok(productAudit.every(entry => ['catalog.sync', 'product.update'].includes(entry.action)))

    async function login(options = {}) {
        const credentials = { email: options.admin ? process.env.SUPER_ADMIN_EMAIL : randomUUID() + '@example.test', password: randomUUID() }
        const { data: { id, verificationRequired } } = await post('auth/register', { ...credentials, ...(options.ref ? { ref: options.ref } : {}) })
        if (options.admin || options.verified) {
            await db.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } })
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
    const { data: customerAccess } = await request('admin/access', { headers: customer })
    assert.equal(customerAccess.defaultPath, null)
    assert.deepEqual(customerAccess.routes, [])
    assert.deepEqual(customerAccess.permissions, [])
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
    const { data: revenue } = await request('admin/dashboard', { headers: admin })
    assert.equal(revenue.currency, 'CNY')
    assert.equal(revenue.paidOrders, 1)
    assert.equal(revenue.paid, '6.00')
    assert.equal(revenue.refunded, '0.00')
    assert.equal(revenue.received, '6.00')
    assert.equal(revenue.procurement, '4.00')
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
            const { data: agentAccess } = await request('admin/access', { headers: agent })
            assert.deepEqual(agentAccess.routes.map(route => route.id), ['agent-prices'])
            assert.deepEqual(agentAccess.permissions, ['agent-prices:manage'])
            for (const path of ['admin/dashboard', 'admin/agents']) await request(path, { headers: agent, status: 403 })
            const { data: other } = await request('auth/me', { headers: otherCustomer })
            await db.user.update({ where: { id: other.id }, data: { emailVerifiedAt: new Date() } })
            await post('admin/accounts/' + other.id + '/agent', { enabled: true }, admin)
            const { data: profile } = await request('agent/me', { headers: agent })
            const ref = new URL(profile.invitation, base).searchParams.get('ref')
            const agentCustomer = await login({ ref })
            const { data: agentList } = await request('admin/agents?page=1', { headers: admin })
            assert.equal(agentList.total, 2)
            assert.equal(agentList.rows.find(row => row.id === account.id).customers, 1)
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
    if (process.env.SANDBOX_UPSTREAM_FIXTURE && !process.env.SANDBOX_MAIL_OUTBOX) {
        const fixturePath = process.env.SANDBOX_UPSTREAM_FIXTURE
        const full = 'plus（质保全程）'
        const first = 'plus（质保首登）'
        const raceOptions = { [full]: '70.80', [first]: '61.20' }
        const racePrices = { [full]: '92.00', [first]: '81.00' }
        writeFileSync(fixturePath, JSON.stringify({ raceOptions }))
        try {
            await post('admin/catalog/sync', {}, admin)
            const cost = (await request('admin/products/84/cost', { headers: admin })).data
            assert.deepEqual(cost.raceCosts, [
                { race: full, cost: '70.8', minimumPrice: '70.80' },
                { race: first, cost: '61.2', minimumPrice: '61.20' }
            ])
            await post('admin/products/84', { published: true, price: '100', racePrices: { [first]: '61.19' } }, admin, 400)
            await post('admin/products/84', { published: true, price: '100', racePrices: { invalid: '90' } }, admin, 400)
            const draft = (await post('admin/products/84', { published: false, price: '100', racePrices }, admin)).data
            assert.equal(draft.published, false)
            assert.deepEqual(draft.racePrices, racePrices)
            await request('catalog/products/84', { status: 404 })
            await post('admin/products/84', { published: true, price: '100', revision: draft.revision }, admin)
            const detail = (await request('catalog/products/84')).data
            assert.equal(detail.stock, null)
            assert.equal(detail.racePrices, undefined)
            assert.equal(detail.config, undefined)
            assert.deepEqual(detail.options, [{ race: full, price: '92.00' }, { race: first, price: '81.00' }])
            const shopper = otherCustomer
            await post('quotes', { productId: 84, quantity: 1 }, shopper, 400)
            await post('quotes', { productId: 84, quantity: 1, race: 'Unknown' }, shopper, 400)
            writeFileSync(fixturePath, JSON.stringify({ raceOptions, soldOutRace: first }))
            await post('quotes', { productId: 84, quantity: 1, race: first }, shopper, 503)
            const firstQuote = (await post('quotes', { productId: 84, quantity: 1, race: full }, shopper)).data
            writeFileSync(fixturePath, JSON.stringify({ raceOptions }))
            const secondQuote = (await post('quotes', { productId: 84, quantity: 1, race: first }, shopper)).data
            const drafts = [[firstQuote, full, '92.00'], [secondQuote, first, '81.00']]
            const placed = []
            for (const [quote, race, total] of drafts) {
                assert.equal(quote.total, total)
                const headers = { ...shopper, 'Idempotency-Key': quote.idempotencyKey }
                const { data: order } = await post('orders', orderBody(quote), headers)
                assert.equal(order.race, race)
                assert.equal((await post('orders', orderBody(quote), headers)).data.id, order.id)
                placed.push(order)
            }
            await post('admin/products/84', { published: true, price: '100', racePrices: { ...racePrices, [first]: '83.00' } }, admin)
            await post('orders', orderBody(secondQuote), { ...shopper, 'Idempotency-Key': randomUUID() }, 409)
            for (const order of placed) {
                const { data: payment } = await post('orders/' + order.id + '/payments', {}, { ...shopper, 'Idempotency-Key': randomUUID() })
                const body = JSON.stringify({ eventId: randomUUID(), paymentId: payment.id, total: order.total, currency: order.currency, reference: randomUUID() })
                await post('webhooks/payments/sandbox', body, { 'X-Payment-Signature': createHmac('sha256', PAYMENT_WEBHOOK_KEY).update(body).digest('hex') })
            }
            for (const order of placed) {
                const where = { id: order.id }
                let stored
                for (let attempt = 0; attempt < 30; attempt++) {
                    stored = await db.order.findUniqueOrThrow({ where, include: { quote: true } })
                    if (stored.status === 'DELIVERED') break
                    await delay(500)
                }
                assert.equal(stored.status, 'DELIVERED')
                assert.equal(stored.quote.race, order.race)
                assert.equal(stored.quote.total.toFixed(2), order.total)
                assert.equal(stored.procurementAmount.toFixed(2), raceOptions[order.race])
            }
            const list = (await request('admin/products/page?state=live', { headers: admin })).data
            assert.ok(list.rows.some(row => row.id === 84 && row.races.includes(first)))
            const adminOrders = (await request('admin/orders?page=1', { headers: admin })).data
            assert.ok(adminOrders.rows.length > 0)
            const initialPreview = (await post('admin/products/batch/preview', { action: 'adjust', ids: [84], race: first, percent: '0' }, admin)).data
            assert.equal(initialPreview.rows[0].oldPrice, '83.00')
            assert.equal(initialPreview.rows[0].cost, '61.2')
            assert.equal(initialPreview.rows[0].price, '61.20')
            const preview = (await post('admin/products/batch/preview', { action: 'adjust', ids: [84, fixture.id], race: first, percent: '10' }, admin)).data
            assert.equal(preview.rows[0].oldPrice, '83.00')
            assert.equal(preview.rows[0].price, '67.32')
            assert.equal(preview.rows[1].reason, 'OPTION_UNAVAILABLE')
            const apply = () => post('admin/products/batch/apply', { preview: preview.preview }, admin)
            assert.equal((await apply()).data.results[0].ok, true)
            assert.equal((await apply()).data.results[0].ok, true)
            const adjusted = await db.product.findUniqueOrThrow({ where: { id: 84 } })
            assert.equal(adjusted.price.toFixed(2), '100.00')
            assert.equal(adjusted.racePrices[first], '67.32')
            const staleBatch = (await post('admin/products/batch/preview', { action: 'adjust', ids: [84], race: first, percent: '30' }, admin)).data
            writeFileSync(fixturePath, JSON.stringify({ raceOptions: { ...raceOptions, [first]: '62.00' } }))
            const staleCost = (await post('admin/products/batch/apply', { preview: staleBatch.preview }, admin)).data
            assert.equal(staleCost.results[0].reason, 'Upstream base cost changed')
            writeFileSync(fixturePath, JSON.stringify({ raceOptions }))
            await post('admin/products/84', { published: true, price: '100', racePrices: { ...racePrices, [first]: '90.00' } }, admin)
            assert.equal((await post('admin/products/batch/apply', { preview: staleBatch.preview }, admin)).data.results[0].ok, false)
            const beforePause = (await post('quotes', { productId: 84, quantity: 1, race: first }, shopper)).data
            await post('admin/products/84', { published: true, price: '100', disabledRaces: [first] }, admin)
            const paused = (await request('catalog/products/84')).data
            assert.equal(paused.options.find(option => option.race === first).available, false)
            await post('quotes', { productId: 84, quantity: 1, race: first }, shopper, 400)
            await post('orders', orderBody(beforePause), { ...shopper, 'Idempotency-Key': beforePause.idempotencyKey }, 409)
            await post('quotes', { productId: 84, quantity: 1, race: full }, shopper)
            await post('admin/products/84', { published: true, price: '100', disabledRaces: [first, full] }, admin)
            const { data: adminProducts } = await request('admin/products', { headers: admin })
            assert.equal(adminProducts.find(product => product.id === 84).salePauseReason, 'NO_ENABLED_OPTIONS')
            await post('admin/products/84', { published: true, price: '100', disabledRaces: [] }, admin)
            const removed = (await post('quotes', { productId: 84, quantity: 1, race: first }, shopper)).data
            writeFileSync(fixturePath, JSON.stringify({ raceOptions: { [full]: '70.80' } }))
            await request('catalog/products/84')
            await post('orders', orderBody(removed), { ...shopper, 'Idempotency-Key': removed.idempotencyKey }, 409)
            console.log('Option checks passed: prices, selected inventory, order snapshot, and supplier procurement.')
        } finally {
            unlinkSync(fixturePath)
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
