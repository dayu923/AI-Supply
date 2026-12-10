const { appendFileSync } = require('node:fs')
const actual = global.fetch
if (process.env.NODE_ENV !== 'test' || process.env.SHOP_SANDBOX !== '1' || !process.env.SANDBOX_MAIL_OUTBOX) {
    throw new Error('Email fixture requires a local test suite')
}
global.fetch = (target, options) => {
    const { hostname } = new URL(target)
    if (hostname === 'challenges.cloudflare.com') {
        const [action, hostname] = options.body.get('response').split(':')
        return Promise.resolve(Response.json({ success: action !== 'invalid', action, hostname }))
    }
    if (hostname === 'api.resend.com') {
        const { to, text } = JSON.parse(options.body)
        if (to.includes('bounce@example.test')) return Promise.resolve(Response.json({}, { status: 403 }))
        appendFileSync(process.env.SANDBOX_MAIL_OUTBOX, JSON.stringify({ email: to[0], text }) + '\n')
        return Promise.resolve(Response.json({ id: 'fixture' }))
    }
    return actual(target, options)
}
