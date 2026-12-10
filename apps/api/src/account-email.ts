import { ServiceUnavailableException } from '@nestjs/common'
import { db, digest, token } from './store'

const lifetime = 30 * 60_000

export function mailConfigured() {
    const { SHOP_PUBLIC_URL, SHOP_EMAIL_FROM, RESEND_API_KEY } = process.env
    return Boolean(SHOP_PUBLIC_URL && URL.canParse(SHOP_PUBLIC_URL) && new URL(SHOP_PUBLIC_URL).protocol === 'https:' && SHOP_EMAIL_FROM && RESEND_API_KEY)
}

export async function sendAccountLink(email: string, purpose: 'verify' | 'reset') {
    if (!mailConfigured()) throw new ServiceUnavailableException('Account email is unavailable')
    const code = token()
    const hash = digest(code)
    const until = new Date(Date.now() + lifetime)
    const cooldown = new Date(until.getTime() - 60_000)
    const changes =
        purpose === 'verify'
            ? await db.user.updateMany({
                  where: { email, emailVerifiedAt: null, OR: [{ verifyUntil: null }, { verifyUntil: { lte: cooldown } }] },
                  data: { verifyHash: hash, verifyUntil: until }
              })
            : await db.user.updateMany({
                  where: { email, OR: [{ resetUntil: null }, { resetUntil: { lte: cooldown } }] },
                  data: { resetHash: hash, resetUntil: until }
              })
    if (!changes.count) return

    const link = new URL('/auth', process.env.SHOP_PUBLIC_URL)
    link.hash = new URLSearchParams({ [purpose]: code }).toString()
    const subject = purpose === 'verify' ? '验证邮箱 / Verify your email' : '重置密码 / Reset your password'
    try {
        await sendAccountEmail(email, subject, subject + '\n' + link.toString() + '\n链接有效期 30 分钟。 / This link expires in 30 minutes.')
    } catch {
        // Preserve a uniform response for existing and unknown email addresses.
    }
}

export async function sendAccountEmail(email: string, subject: string, text: string) {
    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: process.env.SHOP_EMAIL_FROM, to: [email], subject, text }),
            redirect: 'error',
            signal: AbortSignal.timeout(5_000)
        })
        if (response.ok) return
        console.error('Account email delivery rejected', response.status)
    } catch {
        console.error('Account email delivery unavailable')
    }
    throw new ServiceUnavailableException('Account email is unavailable')
}
