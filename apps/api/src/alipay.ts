import { AlipaySdk } from 'alipay-sdk'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { amount } from './store'

const shanghaiOffset = 8 * 3_600_000

export function alipayTime(date: Date) {
    return new Date(date.getTime() + shanghaiOffset).toISOString().slice(0, 19).replace('T', ' ')
}

export function alipayPaidAt(value: unknown) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return null
    const date = new Date(value.replace(' ', 'T') + '+08:00')
    return Number.isFinite(date.getTime()) && alipayTime(date) === value && date.getTime() <= Date.now() + 300_000 ? date : null
}

function pem(value: string, label: string) {
    const key = value.replace(/\\n/g, '\n').trim()
    return key.startsWith('-----BEGIN ') ? key : `-----BEGIN ${label}-----\n${key}\n-----END ${label}-----`
}

export function loadAlipay(env = process.env) {
    const mode = env.ALIPAY_ENV
    if (!mode) return null
    if (mode !== 'sandbox' && mode !== 'production') throw new Error('ALIPAY_ENV must be sandbox or production')
    if (env.SHOP_SANDBOX === '1' || (mode === 'sandbox' && env.NODE_ENV === 'production')) {
        throw new Error('Alipay and the local payment simulator cannot be combined; Alipay sandbox requires a non-production API')
    }
    if (mode === 'production' && env.NODE_ENV !== 'production') throw new Error('Real Alipay payments require NODE_ENV=production')
    const appId = env.ALIPAY_APP_ID
    const sellerId = env.ALIPAY_SELLER_ID
    const publicUrl = env.SHOP_PUBLIC_URL && URL.canParse(env.SHOP_PUBLIC_URL) ? new URL(env.SHOP_PUBLIC_URL) : null
    if (!appId || !/^\d{16}$/.test(appId) || !sellerId || !/^\d{16}$/.test(sellerId) ||
        !publicUrl || publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password || env.SHOP_CURRENCY !== 'CNY') {
        throw new Error('Alipay requires APP_ID, SELLER_ID, a public HTTPS SHOP_PUBLIC_URL and SHOP_CURRENCY=CNY')
    }
    let privateKey: string
    let alipayPublicKey: string
    try {
        const key = createPrivateKey(pem(env.ALIPAY_PRIVATE_KEY ?? '', 'PRIVATE KEY'))
        const verifier = createPublicKey(pem(env.ALIPAY_PUBLIC_KEY ?? '', 'PUBLIC KEY'))
        if (key.asymmetricKeyType !== 'rsa' || verifier.asymmetricKeyType !== 'rsa' ||
            (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 || (verifier.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
            createPublicKey(key).export({ format: 'der', type: 'spki' }).equals(verifier.export({ format: 'der', type: 'spki' })))
            throw new Error('RSA 2048 or stronger required')
        privateKey = key.export({ format: 'pem', type: 'pkcs8' }).toString().trim()
        alipayPublicKey = verifier.export({ format: 'pem', type: 'spki' }).toString().trim()
    } catch {
        throw new Error('Set the application private key and Alipay public key to distinct RSA keys of at least 2048 bits')
    }
    const provider = mode === 'production' ? 'ALIPAY' : 'ALIPAY_SANDBOX'
    const gateway = mode === 'production' ? 'https://openapi.alipay.com/gateway.do' : 'https://openapi-sandbox.dl.alipaydev.com/gateway.do'
    const sdk = new AlipaySdk({ appId, privateKey, alipayPublicKey, gateway, keyType: 'PKCS8', signType: 'RSA2', camelcase: false })
    return { provider, merchantAppId: appId, merchantSellerId: sellerId, publicUrl, sdk, wapEnabled: env.ALIPAY_WAP_ENABLED === '1' } as const
}

export type Alipay = NonNullable<ReturnType<typeof loadAlipay>>

export const alipay = loadAlipay()

export const alipayRefundRequestId = (orderId: string) => 'refund-' + orderId

export const alipayPaidStatuses = new Set(['TRADE_SUCCESS', 'TRADE_FINISHED'])

export function alipayRefundTotal(value: unknown) {
    if (value == null || /^(?:0|0\.0{1,2})$/.test(String(value))) return null
    return amount(value, 2, 16)
}

export function queryAlipay(config: Alipay, paymentId: string) {
    return config.sdk.exec('alipay.trade.query', {
        timestamp: alipayTime(new Date()), bizContent: { out_trade_no: paymentId }
    }, { validateSign: true })
}

export function alipayCashier(config: Alipay, paymentId: string, orderId: string, subject: string, total: string, expiresAt: Date, userAgent: string) {
    const wap = config.wapEnabled && /Android|iPhone|iPad|iPod|\bMobile\b/i.test(userAgent)
    const returnUrl = new URL('/orders/' + orderId, config.publicUrl).href
    return config.sdk.pageExecute(wap ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay', 'GET', {
        timestamp: alipayTime(new Date()),
        notifyUrl: new URL('/api/v1/webhooks/payments/alipay', config.publicUrl).href,
        returnUrl,
        bizContent: {
            out_trade_no: paymentId, total_amount: total,
            ...(wap ? { product_code: 'QUICK_WAP_WAY', quit_url: returnUrl } : { product_code: 'FAST_INSTANT_TRADE_PAY' }),
            subject: Array.from(subject.replace(/\p{Cc}/gu, ' ').trim() || 'DAYU.AI').slice(0, 64).join(''),
            time_expire: alipayTime(expiresAt)
        }
    })
}

export function alipayNotification(config: Alipay, raw: Buffer) {
    const form = new URLSearchParams(raw.toString('utf8'))
    const fields = Object.fromEntries(form)
    if (form.size !== Object.keys(fields).length || fields.sign_type !== 'RSA2' ||
        fields.app_id !== config.merchantAppId || fields.seller_id !== config.merchantSellerId ||
        !config.sdk.checkNotifySignV2(fields)) return null
    return fields
}
