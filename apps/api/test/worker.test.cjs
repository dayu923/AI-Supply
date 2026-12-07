const test = require('node:test')
const assert = require('node:assert/strict')
const { Prisma } = require('../generated/prisma')
const store = require('../dist/store')
const upstream = require('../dist/upstream')
const { runWorker } = require('../dist/worker')

test('ambiguous purchase is looked up with the original number and never resent', async (t) => {
    const oldKey = process.env.DELIVERY_KEY
    process.env.DELIVERY_KEY = 'ab'.repeat(32)
    t.after(() => {
        if (oldKey === undefined) delete process.env.DELIVERY_KEY
        else process.env.DELIVERY_KEY = oldKey
    })

    const requestNo = '123456789123456789'
    const row = {
        id: 'customer-order',
        status: 'PAID',
        nextCheck: new Date(0),
        requestNo,
        tradeNo: null,
        quote: { code: 'DEMO', quantity: 1, cost: new Prisma.Decimal('2.00'), total: new Prisma.Decimal('3.00'), product: { published: true, upstreamCode: 'DEMO' } }
    }
    const realDb = store.db
    t.after(() => {
        store.db = realDb
    })
    store.db = {
        order: {
            findMany: async () => [{ ...row }],
            updateMany: async ({ where, data }) => {
                assert.equal(where.status, row.status)
                Object.assign(row, data)
                return { count: 1 }
            }
        }
    }
    const calls = []
    let valuationUnavailable = true
    t.mock.method(upstream, 'upstream', async (endpoint, fields) => {
        calls.push(endpoint)
        if (endpoint === 'valuation') {
            assert.equal(row.status, 'PAID')
            if (valuationUnavailable) throw new Error('Quote unavailable')
            return { price: '2.00' }
        }
        assert.equal(fields.request_no, requestNo)
        if (endpoint === 'trade') {
            assert.equal(row.status, 'RECONCILING')
            throw new Error('Connection lost')
        }
        if (calls.length === 4) return { found: false }
        return { found: true, trade_no: 'upstream-1', status: 1, delivery_status: 1, secret: 'sample-delivery' }
    })

    await runWorker()
    assert.equal(row.status, 'PAID')
    valuationUnavailable = false
    await runWorker()
    assert.equal(row.status, 'RECONCILING')
    await runWorker()
    assert.equal(row.status, 'RECONCILING')
    await runWorker()
    assert.deepEqual(calls, ['valuation', 'valuation', 'trade', 'queryByRequest', 'queryByRequest'])
    assert.equal(row.status, 'DELIVERED')
    assert.equal(row.procurementNeedsReview, true)
    assert.equal(row.tradeNo, 'upstream-1')
    assert.notEqual(row.delivery, 'sample-delivery')
    assert.equal(store.decryptDelivery(row.delivery), 'sample-delivery')
})
