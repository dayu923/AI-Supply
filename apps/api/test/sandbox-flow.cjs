const assert = require('node:assert/strict')
const { createHmac, randomUUID } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')

async function main() {
  const { SHOP_SANDBOX, PAYMENT_WEBHOOK_KEY, ADMIN_KEY, MALL_API_BASE, PORT = 3000 } = process.env
  assert.equal(SHOP_SANDBOX, '1')
  assert.match(new URL(MALL_API_BASE).hostname, /^(localhost|127\.0\.0\.1|\[::1\])$/)
  assert.ok(PAYMENT_WEBHOOK_KEY && ADMIN_KEY)
  const base = 'http://127.0.0.1:' + Number(PORT) + '/api/v1/'
  const admin = { 'X-Admin-Key': ADMIN_KEY }

  async function request(path, { method = 'GET', body, headers, status } = {}) {
    const response = await fetch(base + path, {
      method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    if (status) assert.equal(response.status, status, path)
    else assert.ok(response.ok, path + ': HTTP ' + response.status)
    return { data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }

  const post = (path, body, headers) => request(path, { method: 'POST', body, headers })
  assert.equal((await request('health')).data.ready, true)
  await request('admin/products', { status: 401 })
  await post('admin/catalog/sync', undefined, admin)
  const { data: products } = await request('admin/products', { headers: admin })
  const fixture = products.find(product => product.upstreamCode === 'FIXTURE')
  assert.ok(fixture)
  await request('admin/products/' + fixture.id, { method: 'PATCH', headers: admin, body: { published: true, price: '3.00' } })
  const { data: audit } = await request('admin/audit', { headers: admin })
  assert.ok(audit.some(entry => entry.action === 'product.update' && entry.operator && entry.details.id === fixture.id && entry.details.price === '3.00'))

  async function login() {
    const credentials = { email: randomUUID() + '@example.test', password: randomUUID() }
    const { data: { verificationRequired } } = await post('auth/register', credentials)
    if (verificationRequired) {
      const outbox = process.env.SANDBOX_MAIL_OUTBOX
      assert.ok(outbox, 'Use a local mail outbox fixture for this test')
      const tokenFromOutbox = purpose => {
        const emails = readFileSync(outbox, 'utf8').trim().split('\n').map(line => JSON.parse(line))
        const message = emails.findLast(mail => mail.to.includes(credentials.email) && mail.text.includes('#' + purpose + '='))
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

  const customer = await login()
  if (process.env.SANDBOX_MAIL_OUTBOX) await delay(60_500)
  const otherCustomer = await login()
  const { data: quote } = await post('quotes', { productId: fixture.id, quantity: 2 }, customer)
  assert.equal(quote.total, '6.00')
  const orderHeaders = { ...customer, 'Idempotency-Key': randomUUID() }
  const { data: order } = await post('orders', { quoteId: quote.quoteId }, orderHeaders)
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
  const { data: [ledger] } = await request('admin/orders?status=DELIVERED&reference=' + reference, { headers: admin })
  assert.equal(ledger.id, order.id)
  assert.deepEqual((await request('admin/orders?status=REVIEW&reference=' + reference, { headers: admin })).data, [])
  assert.equal(ledger.tradeNo, 'FIXTURE-' + ledger.requestNo)
  assert.equal(ledger.procurementAmount, '4')
  assert.equal(ledger.delivery, undefined)
  assert.equal((await request(orderPath + '/delivery', { headers: customer })).data.content, 'SANDBOX-DELIVERY-' + ledger.requestNo)
  await request(orderPath + '/delivery', { headers: otherCustomer, status: 404 })
  console.log('Sandbox flow passed: catalog, login, quote, idempotent order and settlement, procurement, delivery and reconciliation.')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
