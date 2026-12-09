const assert = require('node:assert/strict')
const { sign, verify } = require('node:crypto')
const { existsSync, readFileSync } = require('node:fs')
const { createRequire } = require('node:module')

assert.equal(process.env.NODE_ENV, 'test')
assert.equal(process.env.ALIPAY_ENV, 'sandbox')
assert.ok(process.env.ALIPAY_FIXTURE_GATEWAY_PRIVATE_KEY)
const http = createRequire(require.resolve('alipay-sdk'))('urllib')
async function request(url, options) {
    const target = new URL(url)
    assert.equal(target.origin, 'https://openapi-sandbox.dl.alipaydev.com')
    const { sign: signature, ...fields } = { ...Object.fromEntries(target.searchParams), ...options.data }
    const source = Object.keys(fields).sort().map(key => key + '=' + fields[key]).join('&')
    assert.ok(verify('RSA-SHA256', Buffer.from(source), process.env.ALIPAY_FIXTURE_MERCHANT_PUBLIC_KEY, Buffer.from(signature, 'base64')))
    assert.equal(fields.app_id, process.env.ALIPAY_APP_ID)
    const { out_trade_no, out_request_no, refund_amount } = JSON.parse(fields.biz_content)
    const fixturePath = process.env.ALIPAY_FIXTURE_RESPONSES
    const fixture = existsSync(fixturePath) ? JSON.parse(readFileSync(fixturePath, 'utf8')) : {}
    const trade = fixture[out_trade_no]
    let result
    if (fields.method === 'alipay.trade.query') {
        result = trade ? { code: '10000', out_trade_no, ...trade } : { code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }
    } else if (fields.method === 'alipay.trade.refund') {
        assert.equal(out_request_no, trade.expectedRefundRequest)
        assert.equal(refund_amount, trade.total_amount)
        result = trade.rejectRefund ? { code: '40004' } : { code: '10000', out_trade_no, trade_no: trade.trade_no, fund_change: 'Y', refund_fee: refund_amount }
    } else if (fields.method === 'alipay.trade.fastpay.refund.query') {
        const refund = trade?.refunds?.[out_request_no]
        result = refund ? { code: '10000', refund_status: 'REFUND_SUCCESS', out_trade_no, out_request_no, ...refund } : { code: '40004' }
    } else {
        assert.equal(fields.method, 'alipay.trade.close')
        assert.equal(trade.trade_status, 'WAIT_BUYER_PAY')
        result = { code: '10000', out_trade_no }
    }
    const signed = sign('RSA-SHA256', Buffer.from(JSON.stringify(result)), process.env.ALIPAY_FIXTURE_GATEWAY_PRIVATE_KEY).toString('base64')
    return { status: 200, headers: {}, data: JSON.stringify({
        [fields.method.replaceAll('.', '_') + '_response']: result,
        sign: trade?.corrupt && fields.method === 'alipay.trade.query' ? 'AAAA' : signed
    }) }
}
http.default.request = http.request = request
