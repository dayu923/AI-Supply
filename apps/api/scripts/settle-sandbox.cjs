const { createHmac } = require('node:crypto')

async function main() {
    const [paymentId, total, currency, reference] = process.argv.slice(2)
    const key = process.env.PAYMENT_WEBHOOK_KEY
    if (!paymentId || !total || !currency || !reference || !key) throw new Error('Expected paymentId total currency reference and PAYMENT_WEBHOOK_KEY')
    const body = JSON.stringify({ eventId: 'settled-' + reference, paymentId, total, currency, reference })
    const response = await fetch('http://127.0.0.1:3000/api/v1/webhooks/payments/sandbox', {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': createHmac('sha256', key).update(body).digest('hex') }
    })
    console.log(response.status, await response.text())
    if (!response.ok) process.exitCode = 1
}

main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
})
