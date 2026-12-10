const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { randomUUID } = require('node:crypto')
const { PrismaClient } = require('../generated/prisma')

async function main() {
    const db = new PrismaClient()
    const email = 'buyer@example.test'
    const password = 'strong-unique-password'
    const origin = process.env.SHOP_PUBLIC_URL
    const base = 'http://127.0.0.1:' + process.env.PORT + '/api/v1'
    const captcha = (action, host = 'shop.example.test') => action + ':' + host + ':' + randomUUID()
    async function post(path, body, cookies = []) {
        const response = await fetch(base + '/auth/' + path, {
            method: 'POST', headers: { Origin: origin, Cookie: cookies.join('; '), 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })
        return { status: response.status, body: await response.json(),
            cookies: response.headers.getSetCookie().map(cookie => cookie.split(';')[0]) }
    }
    function code(address = email) {
        const row = readFileSync(process.env.SANDBOX_MAIL_OUTBOX, 'utf8').trim().split('\n').map(JSON.parse).filter(entry => entry.email === address).at(-1)
        return row.text.match(/\b[0-9]{6}\b/)[0]
    }
    try {
        assert.equal((await fetch(base + '/auth/settings').then(res => res.json())).siteKey, 'fixture-site')
        assert.equal((await post('register/request', { email })).status, 403)
        assert.equal((await post('register/request', { email, captcha: captcha('register', 'wrong.example.test') })).status, 403)
        assert.equal((await post('register/request', { email: 'bounce@example.test', captcha: captcha('register') })).status, 503)
        assert.equal((await post('register/request', { email, captcha: captcha('register') })).status, 201)
        assert.equal((await post('register/request', { email, captcha: captcha('register') })).status, 429)
        const registration = code()
        const wrong = registration === '123456' ? '654321' : '123456'
        assert.equal((await post('register', { email, password, code: wrong })).status, 400)
        const signup = await Promise.all(Array.from({ length: 2 }, () => post('register', { email, password, code: registration })))
        assert.deepEqual(signup.map(result => result.status).sort(), [201, 400])
        assert.equal(signup.find(result => result.status === 201).cookies.length, 1)
        const login = () => post('login', { email, password, captcha: captcha('login') })
        assert.deepEqual((await login()).body, { codeRequired: true, trustAvailable: true })
        const verified = await post('login', { email, password, code: code(), trust: true })
        assert.equal(verified.status, 200)
        assert.equal(verified.cookies.length, 2)
        assert.ok(verified.cookies[1].startsWith('dayu_browser='))
        const browser = verified.cookies[1]
        const trusted = () => post('login', { email, password, captcha: captcha('login') }, [browser])
        const again = await trusted()
        assert.equal(again.body.role, 'CUSTOMER')
        await db.trustedBrowser.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } })
        await db.emailChallenge.deleteMany()
        assert.equal((await trusted()).body.codeRequired, true)
        const fresh = await post('login', { email, password, code: code(), trust: true }, [browser])
        const newPassword = 'new-strong-unique-password'
        assert.equal((await post('password', { currentPassword: password, password: newPassword }, fresh.cookies)).status, 201)
        assert.equal(await db.trustedBrowser.count(), 0)
        assert.equal(await db.session.count(), 0)

        const legacy = process.env.SUPER_ADMIN_EMAIL
        await db.user.update({ where: { email }, data: { email: legacy, emailVerifiedAt: null } })
        assert.deepEqual((await post('login', { email: legacy, password: newPassword, captcha: captcha('login') })).body,
            { codeRequired: true, trustAvailable: false })
        const admin = await post('login', { email: legacy, password: newPassword, code: code(legacy), trust: true })
        assert.equal(admin.body.role, 'SUPER_ADMIN')
        assert.equal(admin.cookies.length, 1)
        assert.equal((await fetch(base + '/health/live')).status, 200)
        await db.$executeRaw`ALTER TABLE "EmailChallenge" RENAME TO "EmailChallenge_missing"`
        try { assert.equal((await fetch(base + '/health')).status, 503) }
        finally { await db.$executeRaw`ALTER TABLE "EmailChallenge_missing" RENAME TO "EmailChallenge"` }
        assert.equal((await fetch(base + '/health')).status, 200)
        console.log('Email codes, trusted browser, Turnstile and readiness checks passed')
    } finally {
        await db.$disconnect()
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
