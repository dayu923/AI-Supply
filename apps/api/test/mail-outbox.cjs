const assert = require('node:assert/strict')
const { appendFileSync } = require('node:fs')

const { SHOP_SANDBOX, SANDBOX_MAIL_OUTBOX } = process.env
assert.equal(SHOP_SANDBOX, '1')
assert.ok(SANDBOX_MAIL_OUTBOX)

const fetchOriginal = global.fetch
global.fetch = (url, options) => {
    if (url !== 'https://api.resend.com/emails') return fetchOriginal(url, options)
    const message = JSON.parse(options.body)
    assert.ok(message.to.every((email) => email.endsWith('@example.test')))
    appendFileSync(SANDBOX_MAIL_OUTBOX, JSON.stringify(message) + '\n', { mode: 0o600 })
    return Promise.resolve(new Response('{}', { status: 200 }))
}
