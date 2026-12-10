// Run against an isolated local API with a mock supplier, immediate settlement and a CNY 1.50 first-order reward.
const assert = require('node:assert/strict')
const { randomUUID, randomBytes, createHash, createHmac, scryptSync } = require('node:crypto')
const { writeFileSync, unlinkSync } = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const { PrismaClient } = require('../generated/prisma')
const orderBody = quote => ({ quoteId: quote.quoteId, acknowledgement: '我已经查看并且阅读商品详情和注意事项' })

async function main() {
    assert.equal(process.env.SHOP_SANDBOX, '1')
    assert.equal(process.env.SETTLEMENT_HOLD_DAYS, '0')
    assert.equal(process.env.PROMOTION_FIRST_ORDER_CNY, '1.50')
    assert.equal(new URL(process.env.MALL_API_BASE).hostname, '127.0.0.1')
    const db = new PrismaClient()
    const base = 'http://127.0.0.1:' + Number(process.env.PORT || 3000)
    async function api(path, cookie, body, extra = {}, expected) {
        const multipart = body instanceof FormData
        const result = await fetch(base + '/api/v1/' + path, { method: body === undefined ? 'GET' : 'POST',
            headers: { Origin: base, ...(cookie && { Cookie: cookie }), ...(!multipart && { 'Content-Type': 'application/json' }), ...extra },
            body: multipart ? body : JSON.stringify(body) })
        const value = await result.json()
        assert.equal(expected ? result.status === expected : result.ok, true, path + ' ' + result.status + ' ' + JSON.stringify(value))
        return value
    }
    async function identity(role, options = {}) {
        const password = randomUUID()
        const salt = randomUUID()
        const secret = randomBytes(32).toString('hex')
        const user = await db.user.create({ data: { email: randomUUID() + '@example.test', emailVerifiedAt: new Date(),
            role, passwordHash: salt + ':' + scryptSync(password, salt, 64).toString('hex'), ...options,
            sessions: { create: { tokenHash: createHash('sha256').update(secret).digest('hex'), expiresAt: new Date(Date.now()+600000) } } } })
        return { id: user.id, cookie: 'dayu_session=' + secret, password }
    }
    try {
        const admin = await identity('CUSTOMER', { email: process.env.SUPER_ADMIN_EMAIL })
        const otherAdmin = await identity('SUPER_ADMIN')
        assert.equal((await api('auth/me', admin.cookie)).role, 'SUPER_ADMIN')
        assert.equal((await api('auth/me', otherAdmin.cookie)).role, 'CUSTOMER')
        await api('admin/products', otherAdmin.cookie, undefined, {}, 403)
        await api('admin/accounts/' + admin.id + '/agent', admin.cookie, { enabled: true }, {}, 403)
        await api('admin/catalog/sync',admin.cookie,{})
        const product = (await api('admin/products',admin.cookie)).find(p => p.upstreamCode === 'FIXTURE')
        const publish = price => api('admin/products/'+product.id,admin.cookie,{ published:true, price })
        await publish('100')
        const ref = randomBytes(32).toString('hex')
        const agent = await identity('AGENT',{ inviteCode: ref })
        async function setPrice(person, price) {
            const row = (await api('agent/products',person.cookie)).find(r => r.id === product.id)
            await api('agent/products/'+product.id+'/price',person.cookie,{ version:row.version, price })
        }
        await setPrice(agent,'120')
        const otherRef = randomBytes(32).toString('hex')
        const otherAgent = await identity('AGENT',{inviteCode:otherRef})
        await setPrice(otherAgent,'130')
        for (const [suffix, price] of [['','100.00'],['?ref='+ref,'120.00'],['?ref='+otherRef,'130.00']]) {
            const item = await api('catalog/products/'+product.id+suffix)
            assert.equal(item.price,price)
            assert.equal((await api('catalog/products'+suffix)).find(p => p.id===product.id).price,price)
            for(const field of ['agentId','upstreamCost','beneficiaryId','upstreamCode']) assert.equal(field in item,false)
        }
        async function register(invitation) {
            const credentials = { email:randomUUID()+'@example.test',password:randomUUID() }
            const result = await api('auth/register',null,{...credentials,...invitation})
            await db.user.update({ where:{id:result.id},data:{ emailVerifiedAt:new Date() } })
            const login = await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(credentials)})
            assert.equal(login.status,200)
            return { id:result.id, cookie:login.headers.get('set-cookie').split(';')[0], password: credentials.password }
        }
        const b = await register({ref})
        assert.equal((await api('catalog/products/'+product.id+'?ref='+otherRef,b.cookie)).price,'120.00')
        const quote = (person, quantity = 2) => api('quotes',person.cookie,{ productId: product.id, quantity })
        const build = (person,q) => api('orders',person.cookie,orderBody(q),{'Idempotency-Key':randomUUID()})
        const dashboard = person => api('account/overview',person.cookie)
        if (process.env.SANDBOX_UPSTREAM_FIXTURE) {
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ bulkCost: '210.00' }))
            try {
                await api('quotes',b.cookie,{ productId: product.id, quantity: 2 },{},503)
            } finally {
                unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            }
        }
        async function pay(person, quantity = 2) {
            const q = await quote(person, quantity)
            const o = await build(person,q)
            const payment = await api('orders/'+o.id+'/payments',person.cookie,{}, {'Idempotency-Key':randomUUID()})
            const payload = { eventId:randomUUID(), paymentId:payment.id, total:q.total, currency:q.currency, reference:randomUUID() }
            const signature=createHmac('sha256',process.env.PAYMENT_WEBHOOK_KEY).update(JSON.stringify(payload)).digest('hex')
            for (let i=0;i<2;i++) await api('webhooks/payments/sandbox',null,payload,{'x-payment-signature':signature})
            return o
        }
        const old = await quote(b)
        const quoteKey = { userId_productId: { userId: b.id, productId: product.id } }
        const originalPrice = await db.quote.findUniqueOrThrow({ where: quoteKey })
        await publish('110')
        await api('orders',b.cookie,orderBody(old),{'Idempotency-Key':randomUUID()},409)
        const repriced = await quote(b)
        assert.equal(repriced.total, old.total)
        assert.deepEqual(await db.quote.findUniqueOrThrow({ where: quoteKey }), originalPrice)
        const confirmed = await build(b, repriced)
        const stored = await db.order.findUniqueOrThrow({ where: { id: confirmed.id }, include: { quote: true } })
        assert.equal(stored.quote.mainPrice.toFixed(2), '110.00')
        assert.equal(stored.quote.rewardAmount.toFixed(2), '20.00')
        const decline = await quote(b)
        await publish('100')
        await api('orders',b.cookie,orderBody(decline),{'Idempotency-Key':randomUUID()},409)
        const original = await pay(b)
        assert.equal(original.total,'240.00')
        for(let i=0;i<40 && (await dashboard(agent)).wallet.available!=='40.00';i++) await delay(500)
        const a = await dashboard(agent)
        assert.equal(a.wallet.available,'40.00')
        assert.deepEqual(a.today,{count:1,turnover:'240.00',average:'240.00',commission:'40.00'})
        await api('account/promotion',b.cookie,{})
        const c = await register({promo:(await dashboard(b)).promo})
        const direct = await Promise.all([pay(c),pay(c)])
        assert.equal(direct[0].total,'200.00')
        assert.equal((await dashboard(b)).earnings.length,1)
        assert.equal((await dashboard(b)).earnings[0].amount,'1.50')
        assert.equal((await dashboard(agent)).earnings.length,1)

        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jgR0AAAAASUVORK5CYII=', 'base64')
        function upload(channel, bytes = png) {
            const form = new FormData()
            form.set('channel', channel)
            form.set('image', new Blob([bytes], { type: 'image/png' }), 'payout.png')
            return form
        }
        await db.payoutAccount.create({ data: { userId: agent.id, encrypted: 'legacy-test-account', suffix: '3456', verified: true } })
        assert.equal((await dashboard(agent)).payout, null)
        await api('account/withdrawals',agent.cookie,{amount:'40'},{'Idempotency-Key':randomUUID()},400)
        await api('account/payout-account',agent.cookie,upload('ALIPAY', Buffer.alloc(30)),{},400)
        await api('account/payout-account',agent.cookie,upload('BANK'),{},400)
        await api('account/payout-account',agent.cookie,upload('ALIPAY'))
        assert.deepEqual((await dashboard(agent)).payout, { channel:'ALIPAY', verified:false })
        await api('account/withdrawals',agent.cookie,{amount:'40'},{'Idempotency-Key':randomUUID()},400)
        const detailsPath = 'admin/settlements/accounts/'+agent.id+'/details'
        await api(detailsPath,b.cookie,{},{},403)
        const details = await api(detailsPath,admin.cookie,{})
        assert.equal(details.image, 'data:image/png;base64,' + png.toString('base64'))
        await api('admin/settlements/accounts/'+agent.id+'/verify',admin.cookie,{revision:details.revision})
        const submit = () => fetch(base+'/api/v1/account/withdrawals',{method:'POST',headers:{Origin:base,Cookie:agent.cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:'{"amount":"40.00"}'})
        const responses=await Promise.all([submit(),submit()])
        assert.deepEqual(responses.map(r=>r.status).sort(),[201,409])
        const w = await responses.find(r=>r.ok).json()
        const route = 'admin/settlements/withdrawals/'+w.id
        await api(route,admin.cookie,{status:'RETURNED',expectedStatus:'REQUESTED',note:'test decline'})
        assert.equal((await dashboard(agent)).wallet.available,'40.00')
        const second = await api('account/withdrawals',agent.cookie,{amount:'20'},{'Idempotency-Key':randomUUID()})
        const third = await api('account/withdrawals',agent.cookie,{amount:'20'},{'Idempotency-Key':randomUUID()})
        const secondPath = 'admin/settlements/withdrawals/'+second.id
        const thirdPath = 'admin/settlements/withdrawals/'+third.id
        assert.equal(second.channel, 'ALIPAY')
        await api('account/payout-account',agent.cookie,upload('WECHAT'))
        assert.deepEqual((await dashboard(agent)).payout, { channel:'WECHAT', verified:false })
        await api('admin/settlements/accounts/'+agent.id+'/verify',admin.cookie,{revision:details.revision},{},409)
        await api(secondPath+'/details',admin.cookie,{},{},403)
        await Promise.all(Array.from({ length: 2 }, () => api(secondPath,admin.cookie,{status:'PROCESSING'})))
        assert.equal((await api(secondPath+'/details',admin.cookie,{})).image, details.image)
        await api(secondPath,otherAdmin.cookie,{status:'PROCESSING'},{},403)
        await api(secondPath+'/details',otherAdmin.cookie,{},{},403)
        await api(secondPath,admin.cookie,{status:'RETURNED',expectedStatus:'REQUESTED',note:'stale rejection'},{},409)
        const receipt = randomUUID()
        const transfer = { status:'PAID',receipt,amount:'20.00' }
        await api(secondPath,otherAdmin.cookie,transfer,{},403)
        await api(secondPath,admin.cookie,{...transfer,amount:'19.99'},{},400)
        await Promise.all(Array.from({ length: 2 }, () => api(secondPath,admin.cookie,transfer)))
        await api(thirdPath,admin.cookie,{status:'PROCESSING'})
        await api(thirdPath,admin.cookie,{...transfer,receipt:' '+receipt+' '},{},409)
        assert.equal((await dashboard(agent)).wallet.frozen,'20.00')
        await api(thirdPath,admin.cookie,{...transfer,receipt:randomUUID()})
        const refund={ orderId:original.id,reference:randomUUID(),quantity:1,amount:'120.00' }
        await api('admin/settlements/refunds',admin.cookie,{...refund,amount:'119.99'},{},400)
        await api('admin/settlements/refunds',admin.cookie,refund)
        await api('admin/settlements/refunds',admin.cookie,refund)
        await api('admin/settlements/refunds',admin.cookie,{...refund,amount:'120.01'},{},409)
        assert.equal((await api('orders/'+original.id,b.cookie)).refundedAmount,'120.00')
        assert.equal((await dashboard(agent)).wallet.debt,'20.00')
        assert.equal((await dashboard(agent)).earnings[0].reversed,'20.00')
        const extra = await pay(b)
        for(let i=0;i<40 && (await dashboard(agent)).wallet.available!=='20.00';i++) await delay(500)
        const latest = await api(detailsPath,admin.cookie,{})
        await api('admin/settlements/accounts/'+agent.id+'/verify',admin.cookie,{revision:latest.revision})
        const awaitingApproval = await api('account/withdrawals',agent.cookie,{amount:'20'},{'Idempotency-Key':randomUUID()})
        await api('admin/settlements/refunds',admin.cookie,{orderId:extra.id,reference:randomUUID(),quantity:1,amount:'120.00'})
        const approveExtra = 'admin/settlements/withdrawals/'+awaitingApproval.id
        const blocked = await api(approveExtra,admin.cookie,{status:'PROCESSING'},{},409)
        assert.equal(blocked.message,'Insufficient settled payout balance')
        await api(approveExtra,admin.cookie,{status:'RETURNED',expectedStatus:'REQUESTED',note:'Refund reduced settled balances'})

        for (const [status, quantity, expected] of [['PAID', 2, 'REFUNDED'], ['PAID', 1, 'REVIEW'], ['RECONCILING', 2, 'REVIEW']]) {
            const held = await build(b, await quote(b))
            await api('orders/'+held.id+'/payments',b.cookie,{}, {'Idempotency-Key':randomUUID()})
            await db.order.update({ where:{id:held.id},data:{ status,nextCheck:new Date(Date.now()+90_000),
                payment:{update:{paidAt:new Date(),reference:randomUUID()}} } })
            const path = 'admin/settlements/orders/'+held.id+'/review'
            await api('admin/settlements/refunds',admin.cookie,{orderId:held.id,reference:randomUUID(),quantity,amount:quantity === 1 ? '120.00' : '240.00'})
            assert.equal((await api('orders/'+held.id,b.cookie)).status,expected)
            await api('orders/'+held.id+'/delivery',b.cookie,undefined,{},404)
            if (quantity === 1) {
                await api(path,admin.cookie,{action:'CLOSE_REFUNDED',note:'Not fully refunded yet'},{},409)
                await api('admin/settlements/refunds',admin.cookie,{orderId:held.id,reference:randomUUID(),quantity:1,amount:'120.00'})
            }
            if (status === 'RECONCILING') await api(path,admin.cookie,{action:'CLOSE_REFUNDED',note:'Mock supplier confirmed no debit'})
            const final = await api('orders/'+held.id,b.cookie)
            assert.equal(final.status,'REFUNDED')
            assert.equal(final.refundedAmount,'240.00')
        }
        const duplicateRefund = randomUUID()
        const refundResponses = await Promise.all(direct.map(order => fetch(base+'/api/v1/admin/settlements/refunds', {
            method:'POST',headers:{Origin:base,Cookie:admin.cookie,'Content-Type':'application/json'},
            body:JSON.stringify({orderId:order.id,reference:duplicateRefund,quantity:1,amount:'100.00'})
        })))
        assert.deepEqual(refundResponses.map(response=>response.status).sort(),[201,409])
        await api('admin/settlements',b.cookie,undefined,{},403)
        await api('admin/accounts/'+agent.id+'/agent',admin.cookie,{enabled:false})
        assert.equal((await dashboard(agent)).wallet.paid,'40.00')
        assert.equal((await api('catalog/products/'+product.id+'?ref='+ref)).price,'100.00')
        assert.equal((await api('auth/register',null,{email:randomUUID()+'@example.test',password:randomUUID(),ref},{},400)).message,'Invalid invitation')
        assert.equal((await api('auth/register',null,{email:randomUUID()+'@example.test',password:randomUUID(),ref:'invalid'},{},400)).message,'Invalid invitation')
        await setPrice(otherAgent, '100')
        const atMainPrice = await pay(await register({ref: otherRef}))
        assert.equal(atMainPrice.total, '200.00')
        assert.deepEqual((await dashboard(otherAgent)).today, { count: 1, turnover: '200.00', average: '200.00', commission: '0.00' })
        if (process.env.SANDBOX_UPSTREAM_FIXTURE) {
            for (let i = 0; i < 40 && (await db.order.findUnique({ where: { id: atMainPrice.id } })).status !== 'DELIVERED'; i++) await delay(500)
            assert.equal((await db.order.findUniqueOrThrow({ where: { id: atMainPrice.id } })).status, 'DELIVERED')
            writeFileSync(process.env.SANDBOX_UPSTREAM_FIXTURE, JSON.stringify({ tradePrice: '3.00' }))
            try {
                const over = await pay(b, 1)
                for (let i = 0; i < 40 && (await api('orders/'+over.id,b.cookie)).status !== 'DELIVERED'; i++) await delay(500)
                const ledger = (await api('admin/orders?status=EXCEPTIONS&reference='+over.id,admin.cookie))[0]
                assert.equal(ledger.status, 'DELIVERED')
                assert.equal(ledger.procurementAmount, '3')
                assert.equal(ledger.procurementNeedsReview, true)
                const path = 'admin/settlements/orders/'+over.id+'/review'
                await api(path,admin.cookie,{ action:'CONFIRM_COST', amount:'2.00', note:'Wrong amount' },{},400)
                await api(path,admin.cookie,{ action:'CONFIRM_COST', amount:'3.00', note:'Checked against supplier ledger' })
                assert.deepEqual(await api('admin/orders?status=EXCEPTIONS&reference='+over.id,admin.cookie), [])
            } finally {
                unlinkSync(process.env.SANDBOX_UPSTREAM_FIXTURE)
            }
        }
        const manual = await build(b, await quote(b))
        await api('orders/'+manual.id+'/payments',b.cookie,{}, {'Idempotency-Key':randomUUID()})
        await db.order.update({ where:{id:manual.id},data:{ status:'PAID',nextCheck:new Date(Date.now()+90_000),
            payment:{update:{paidAt:new Date(),reference:randomUUID()}} } })
        await api('admin/settlements/refunds',admin.cookie,{orderId:manual.id,reference:randomUUID(),quantity:1,amount:'100.00'})
        const manualPath = 'admin/settlements/orders/'+manual.id+'/review'
        const delivered = { action:'CONFIRM_DELIVERY', note:'Confirmed one unit shipped', delivery:'remaining-unit' }
        await api(manualPath,admin.cookie,{...delivered,quantity:2},{},409)
        await api(manualPath,admin.cookie,{...delivered,quantity:1})
        assert.equal((await api('orders/'+manual.id+'/delivery',b.cookie)).content,'remaining-unit')
        assert.equal((await api('orders/'+manual.id,b.cookie)).refundedQuantity,1)
        const rounded = await build(b, await quote(b, 3))
        await api('orders/'+rounded.id+'/payments',b.cookie,{}, {'Idempotency-Key':randomUUID()})
        await db.order.update({ where:{id:rounded.id},data:{ status:'PAID',nextCheck:new Date(Date.now()+90_000),
            quote:{update:{total:'100.00',unitPrice:'33.33'}},payment:{update:{paidAt:new Date(),reference:randomUUID()}} } })
        for (const amount of ['33.33', '33.34', '33.33']) {
            await api('admin/settlements/refunds',admin.cookie,{orderId:rounded.id,reference:randomUUID(),quantity:1,amount})
        }
        const roundedResult = await api('orders/'+rounded.id,b.cookie)
        assert.equal(roundedResult.refundedAmount,'100.00')
        assert.equal(roundedResult.status,'REFUNDED')
        await db.withdrawal.createMany({ data: ['REQUESTED', 'PROCESSING'].flatMap(status =>
            Array.from({length: status === 'PROCESSING' ? 105 : 1 }, () => ({
                userId:admin.id,key:randomUUID(),amount:'1',currency:'CNY',destination:'fixture',status
            }))) })
        const queue = 'admin/settlements?status='
        const waiting = await api(queue+'REQUESTED',admin.cookie)
        assert.equal(waiting.withdrawals.length,1)
        const page = await api(queue+'PROCESSING',admin.cookie)
        assert.equal(page.withdrawals.length,100)
        const next = await api(queue+'PROCESSING&cursor='+encodeURIComponent(page.nextCursor),admin.cookie)
        assert.equal(next.withdrawals.length,5)
        assert.equal(next.nextCursor,null)
        assert.equal(new Set([...page.withdrawals, ...next.withdrawals].map(row=>row.id)).size,105)
        const handedOff = page.withdrawals[0].id
        await db.withdrawal.update({ where: { id: handedOff }, data: { handlerId: b.id } })
        const handoffPath = 'admin/settlements/withdrawals/' + handedOff + '/handoff'
        const body = { previousHandler: b.id, note: 'Provider ledger checked; no transfer yet', confirmed: true }
        await api(handoffPath, b.cookie, body, {}, 403)
        await api(handoffPath, admin.cookie, { ...body, confirmed: false }, {}, 400)
        await api(handoffPath, admin.cookie, body)
        await api(handoffPath, admin.cookie, body, {}, 409)
        assert.equal((await db.withdrawal.findUniqueOrThrow({ where: { id: handedOff } })).handlerId, admin.id)
        assert.equal(await db.operationAudit.count({ where: { operator: admin.id, action: 'payout.handoff' } }), 1)

        if (process.env.SANDBOX_SOCIAL_FIXTURE === '1') {
            for (const provider of ['wechat','qq']) {
                const path = 'account/social/'+provider
                const start = async who => {
                    const { url } = await api(path+'/start',who.cookie,{})
                    return { code:'local-provider-code',state:new URL(url).searchParams.get('state') }
                }
                const grant = await start(b)
                await api(path+'/complete',c.cookie,grant,{},400)
                await api(path+'/complete',b.cookie,grant)
                await api(path+'/complete',b.cookie,grant,{},400)
                await api(path+'/complete',c.cookie,await start(c),{},409)
                assert((await api('account/social',b.cookie)).find(item=>item.provider===provider).bound)
                await api(path+'/unbind',b.cookie,{password:'incorrect'}, {},403)
                await api(path+'/unbind',b.cookie,{password:b.password})
                assert(!(await api('account/social',b.cookie)).find(item=>item.provider===provider).bound)
            }
            console.log('Passed WeChat and QQ callbacks with fixture providers, session isolation, one-time state, unique identity and password-confirmed unlink.')
        }
        await api('auth/password',b.cookie,{ currentPassword:b.password,password:randomUUID() })
        await api('auth/me',b.cookie,undefined,{},401)
        console.log('Passed price and commission limits, payment replay, payout ownership and exact amounts, refund balances and replay, procurement cost reconciliation, and manual delivery.')
    } finally { await db.$disconnect() }
}
main().catch(e=>{console.error(e);process.exitCode=1})
