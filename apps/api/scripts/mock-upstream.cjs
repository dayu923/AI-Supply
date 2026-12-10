const { createServer } = require('node:http')

const { existsSync, readFileSync } = require('node:fs')

const orders = new Map()
const byTrade = new Map()
const raceCode = 'RACE-FIXTURE'
const offShelf = Symbol('off shelf')
const raceProduct = { id: 84, code: raceCode, name: 'Sandbox warranty options', price: '70.80', inventory_hidden: 1 }
const product = (overrides = fixture()) => ({ id: 1, code: 'FIXTURE', name: 'Sandbox digital product', price: '2.125', tags: 'Digital,Instant', stock: '99', delivery_way: 0, ...overrides })
function fixture() {
    const path = process.env.SANDBOX_UPSTREAM_FIXTURE
    return path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}
const handlers = {
    '/shared/authentication/connect': () => ({ shopName: 'Sandbox upstream', balance: '100.00' }),
    '/shared/commodity/items': () => {
        const { extraProducts = [], emptyCatalog, fixtureOffShelf, fixtureOmitted, raceOptions, ...overrides } = fixture()
        if (emptyCatalog) return []
        return [{ id: 1, name: 'Sandbox', children: [
            ...(fixtureOffShelf || fixtureOmitted ? [] : [product(overrides)]), ...extraProducts, ...(raceOptions ? [raceProduct] : [])
        ] }]
    },
    '/shared/commodity/item': (fields) => fields.get('code') === raceCode
        ? { ...raceProduct, widget: [], config: { category: fixture().raceOptions } }
        : fields.get('code') === 'FIXTURE' && fixture().fixtureOffShelf ? offShelf
          : fields.get('code') === 'FIXTURE' && fixture().detailUnavailable ? null : ({
        ...product(),
        description: '<p>Sandbox description</p>',
        widget: [{ name: 'internal-field' }],
        config: { internal: true }
    }),
    '/shared/commodity/inventoryState': (fields) => {
        const { raceOptions, soldOutRace } = fixture()
        const race = fields.get('race')
        if (fields.get('shared_code') === raceCode && (!Object.hasOwn(raceOptions ?? {}, race) || race === soldOutRace)) return null
        return Number(fields.get('num')) <= 99 ? {} : null
    },
    '/shared/commodity/valuation': (fields) => {
        const config = fixture()
        const quantity = Number(fields.get('num'))
        if (fields.get('code') === raceCode) {
            const price = fields.has('race') ? config.raceOptions?.[fields.get('race')] : raceProduct.price
            return price == null ? null : { price: (Number(price) * quantity).toFixed(2) }
        }
        return config.valuationUnavailable ? null : { price: quantity === 1 || config.bulkCost == null
            ? (Number(config.valuationPrice ?? 2) * quantity).toFixed(2) : String(config.bulkCost) }
    },
    '/shared/commodity/stock': () => ({ stock: '99' }),
    '/shared/commodity/trade': (fields) => {
        const requestNo = fields.get('request_no')
        if (!/^\d{18}$/.test(requestNo ?? '') || orders.has(requestNo)) return null
        const config = fixture()
        const price = fields.get('shared_code') === raceCode ? config.raceOptions?.[fields.get('race')] : config.tradePrice ?? 2
        if (price == null) return null
        const tradeNo = 'FIXTURE-' + requestNo
        const result = { status: 1, delivery_status: 1, secret: 'SANDBOX-DELIVERY-' + requestNo }
        orders.set(requestNo, { found: true, trade_no: tradeNo, ...result })
        byTrade.set(tradeNo, result)
        return { tradeNo, amount: (Number(price) * Number(fields.get('num'))).toFixed(2) }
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
    if (fixture().ipNotAllowed) {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ code: 403, msg: '来源 IP 不在该会员的商户 API 白名单内' }))
        return
    }
    const data = req.method === 'POST' && handler && fields.has('app_id') && fields.has('sign') ? handler(fields) : null
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(data === offShelf ? { code: 0, msg: '该商品暂未上架' }
        : data == null ? { code: 0, msg: 'Fixture rejected request' } : { code: 200, data }))
}).listen(Number(process.env.SANDBOX_UPSTREAM_PORT ?? 3090), '127.0.0.1')
