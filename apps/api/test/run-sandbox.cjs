const { spawn } = require('node:child_process')
const { generateKeyPairSync, randomBytes } = require('node:crypto')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { PrismaClient } = require('../generated/prisma')

async function runSuite(suite) {
    const database = new URL(process.env.DATABASE_URL)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname)) throw new Error('Use a local test database')
    const schema = 'sandbox_' + randomBytes(12).toString('hex')
    database.searchParams.set('schema', schema)
    const temporary = mkdtempSync(join(tmpdir(), 'dayu-sandbox-'))
    const port = process.env.SANDBOX_TEST_API_PORT || '43951'
    const supplierPort = process.env.SANDBOX_TEST_UPSTREAM_PORT || '43952'
    const base = 'http://127.0.0.1:' + port
    const alipay = suite === 'test/alipay-flow.cjs'
    const otp = suite === 'test/email-auth-flow.cjs'
    const worker = suite === 'test/sandbox-flow.cjs'
    const env = {
        ...process.env, DATABASE_URL: database.href, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: port,
        SUPER_ADMIN_EMAIL: 'admin@example.test', SHOP_SANDBOX: '1', ALIPAY_ENV: '', PROCUREMENT_ENABLED: '1', SHOP_PUBLIC_URL: base, SHOP_CURRENCY: 'CNY',
        MALL_API_BASE: 'http://127.0.0.1:' + supplierPort, MALL_APP_ID: 'fixture', MALL_APP_KEY: 'fixture',
        DELIVERY_KEY: randomBytes(32).toString('hex'), PAYOUT_KEY: '', PAYMENT_WEBHOOK_KEY: randomBytes(32).toString('hex'),
        SHOP_EMAIL_OTP: '0', SHOP_BACKGROUND_WORKER: worker ? 'external' : '', SHOP_EMAIL_FROM: '', RESEND_API_KEY: '', SANDBOX_MAIL_OUTBOX: '', SANDBOX_UPSTREAM_PORT: supplierPort,
        SANDBOX_UPSTREAM_FIXTURE: join(temporary, 'catalog.json'), SETTLEMENT_HOLD_DAYS: '0', PROMOTION_FIRST_ORDER_CNY: '1.50',
        SANDBOX_SOCIAL_FIXTURE: '1', WECHAT_APP_ID: 'fixture-wx', WECHAT_APP_SECRET: 'fixture', QQ_APP_ID: 'fixture-qq', QQ_APP_SECRET: 'fixture'
    }
    if (otp) Object.assign(env, {
        SHOP_EMAIL_OTP: '1', SHOP_EMAIL_OTP_KEY: randomBytes(32).toString('hex'),
        SHOP_PUBLIC_URL: 'https://shop.example.test', SHOP_EMAIL_FROM: 'sender@example.test', RESEND_API_KEY: 'test',
        TURNSTILE_SITE_KEY: 'fixture-site', TURNSTILE_SECRET_KEY: 'fixture-secret',
        SANDBOX_MAIL_OUTBOX: join(temporary, 'mail.jsonl')
    })
    if (alipay) {
        const options = { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }
        const merchant = generateKeyPairSync('rsa', options)
        const gateway = generateKeyPairSync('rsa', options)
        Object.assign(env, {
            SHOP_SANDBOX: '0', TZ: 'UTC', SHOP_PUBLIC_URL: 'https://shop.example.test',
            ALIPAY_ENV: 'sandbox', ALIPAY_WAP_ENABLED: '1', ALIPAY_APP_ID: '2021000000000001', ALIPAY_SELLER_ID: '2088000000000002',
            ALIPAY_PRIVATE_KEY: merchant.privateKey, ALIPAY_PUBLIC_KEY: gateway.publicKey,
            ALIPAY_FIXTURE_MERCHANT_PUBLIC_KEY: merchant.publicKey, ALIPAY_FIXTURE_GATEWAY_PRIVATE_KEY: gateway.privateKey,
            ALIPAY_FIXTURE_RESPONSES: join(temporary, 'alipay.json')
        })
    }
    const children = []
    function start(args) {
        const child = spawn(process.execPath, args, { cwd: join(__dirname, '..'), env, stdio: 'inherit' })
        const exit = new Promise((resolve, reject) => {
            child.once('exit', (code, signal) => resolve(code ?? signal))
            child.once('error', reject)
        })
        children.push({ child, exit })
        return exit
    }
    async function run(args) {
        const code = await start(args)
        if (code !== 0) throw new Error(args[0] + ' exited with ' + code)
    }
    let migrated = false
    try {
        await run(['node_modules/prisma/build/index.js', 'migrate', 'deploy'])
        migrated = true
        const supplierExit = start(['scripts/mock-upstream.cjs'])
        const apiExit = start(['--require', alipay ? './test/alipay-fixture.cjs' : otp ? './test/email-provider-fixture.cjs' : './test/social-provider-fixture.cjs', 'dist/main.js'])
        const workerExit = worker ? start(['dist/main.js', '--worker']) : null
        const ready = async () => {
            for (let attempt = 0; attempt < 100; attempt++) {
                const response = await fetch(base + '/api/v1/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)
                if (response?.ok) return
                await delay(100)
            }
            throw new Error('Sandbox API health check timed out')
        }
        await Promise.race([ready(), supplierExit.then(code => { throw new Error('Supplier exited with ' + code) }),
            apiExit.then(code => { throw new Error('API exited with ' + code) }),
            ...(workerExit ? [workerExit.then(code => { throw new Error('Worker exited with ' + code) })] : [])])
        await run([suite])
    } finally {
        for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill()
        await Promise.allSettled(children.map(({ exit }) => exit))
        rmSync(temporary, { recursive: true, force: true })
        if (migrated) {
            const db = new PrismaClient({ datasourceUrl: database.href })
            try { await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE') } finally { await db.$disconnect() }
        }
    }
}

async function main() {
    await runSuite('test/sandbox-flow.cjs')
    await runSuite('test/account-settlement-flow.cjs')
    await runSuite('test/alipay-flow.cjs')
    await runSuite('test/email-auth-flow.cjs')
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
