const { createServer } = require('node:http')

const orders = new Map()
const byTrade = new Map()
const product = { id: 1, code: 'FIXTURE', name: 'Sandbox digital product', price: '2.125', tags: 'Digital,Instant', stock: '99', delivery_way: 0 }
const handlers = {
    '/shared/authentication/connect': () => ({ shopName: 'Sandbox upstream', balance: '100.00' }),
    '/shared/commodity/items': () => [{ id: 1, name: 'Sandbox', children: [product] }],
    '/shared/commodity/item': () => ({
        ...product,
        description: '<p>Sandbox description</p>',
        widget: [{ name: 'internal-field' }],
        config: { internal: true }
    }),
    '/shared/commodity/inventoryState': (fields) => (Number(fields.get('num')) <= 99 ? {} : null),
    '/shared/commodity/valuation': (fields) => ({ price: (2 * Number(fields.get('num'))).toFixed(2) }),
    '/shared/commodity/stock': () => ({ stock: '99' }),
    '/shared/commodity/trade': (fields) => {
        const requestNo = fields.get('request_no')
        if (!/^\d{18}$/.test(requestNo ?? '') || orders.has(requestNo)) return null
        const tradeNo = 'FIXTURE-' + requestNo
        const result = { status: 1, delivery_status: 1, secret: 'SANDBOX-DELIVERY-' + requestNo }
        orders.set(requestNo, { found: true, trade_no: tradeNo, ...result })
        byTrade.set(tradeNo, result)
        return { tradeNo, amount: (2 * Number(fields.get('num'))).toFixed(2) }
    },
    '/shared/commodity/queryByRequest': (fields) => orders.get(fields.get('request_no')) ?? { found: false },
    '/shared/commodity/query': (fields) => byTrade.get(fields.get('tradeNo')) ?? null
}

createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) {
        body += chunk
        if (body.length > 4096) {
            res.writeHead(413).end()
            return
        }
    }
    const fields = new URLSearchParams(body)
    const handler = handlers[req.url]
    const data = req.method === 'POST' && handler && fields.has('app_id') && fields.has('sign') ? handler(fields) : null
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(data == null ? { code: 0, msg: 'Fixture rejected request' } : { code: 200, data }))
}).listen(3090, '127.0.0.1', () => console.log('Sandbox upstream listening on http://127.0.0.1:3090'))
