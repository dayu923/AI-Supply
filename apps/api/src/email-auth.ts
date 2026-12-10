import { BadRequestException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common'
import { createHmac, randomInt } from 'node:crypto'
import { Prisma } from '../generated/prisma'
import { mailConfigured, sendAccountEmail } from './account-email'
import { db, digest, input } from './store'

export const emailCodesEnabled = () => process.env.SHOP_EMAIL_OTP === '1'
export const browserTrustAge = 72 * 3600
type Purpose = 'register' | 'login'

export function emailAuthConfig() {
    const { TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secret, SHOP_EMAIL_OTP_KEY: key, SHOP_PUBLIC_URL } = process.env
    if (!siteKey || !secret || !key || !/^[a-f0-9]{64}$/i.test(key) || !mailConfigured()) {
        throw new ServiceUnavailableException('Email verification is unavailable')
    }
    return { siteKey, secret, key, hostname: new URL(SHOP_PUBLIC_URL!).hostname }
}

async function rate(key: string, limit: number, window = 60_000) {
    const expiresAt = new Date((Math.floor(Date.now() / window) + 1) * window)
    const bucket = digest(key + ':' + expiresAt.getTime())
    const hit = await db.$queryRaw<{ count: number }[]>`
        INSERT INTO "AuthRateBucket" ("key", "count", "expiresAt") VALUES (${bucket}, 1, ${expiresAt})
        ON CONFLICT ("key") DO UPDATE SET count = "AuthRateBucket".count + 1
        WHERE "AuthRateBucket".count < ${limit} RETURNING count
    `
    if (!hit.length) throw new HttpException('Try again later', 429)
}

export async function protectEmailAuth(action: string, ip: string | undefined, email: string) {
    emailAuthConfig()
    await rate('auth-ip:' + (ip ?? 'unknown'), 30)
    await rate(action + ':' + email, action.endsWith('-send') ? 6 : 12, 10 * 60_000)
}

export async function verifyHuman(value: unknown, action: string) {
    const { secret, hostname } = emailAuthConfig()
    if (typeof value !== 'string' || !value || value.length > 2048) throw new ForbiddenException('Human verification required')
    const verification = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', body: new URLSearchParams({ secret, response: value }),
        signal: AbortSignal.timeout(5000), redirect: 'error'
    }).then(async response => response.ok ? response.json() : null).catch(() => null)
    if (!verification) throw new ServiceUnavailableException('Human verification is unavailable')
    if (verification.success !== true || verification.action !== action || verification.hostname !== hostname) {
        throw new ForbiddenException('Human verification required')
    }
    const expiresAt = new Date(Date.now() + 5 * 60_000)
    const used = await db.$executeRaw`
        INSERT INTO "AuthRateBucket" ("key", "count", "expiresAt") VALUES (${digest('turnstile:' + value)}, 1, ${expiresAt})
        ON CONFLICT ("key") DO NOTHING
    `
    if (!used) throw new ForbiddenException('Human verification required')
}

function challengeKey(email: string, purpose: Purpose) {
    return digest(purpose + ':' + email)
}

function challengeHash(key: string, code: string, credential: string) {
    return createHmac('sha256', Buffer.from(emailAuthConfig().key, 'hex')).update(key + ':' + code + ':' + credential).digest('hex')
}

export async function sendEmailCode(email: string, purpose: Purpose, credential = '') {
    const key = challengeKey(email, purpose)
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const hash = challengeHash(key, code, credential)
    const now = new Date()
    const expiresAt = new Date(now.getTime() + 10 * 60_000)
    const resendAt = new Date(now.getTime() + 60_000)
    const inserted = await db.$executeRaw`
        INSERT INTO "EmailChallenge" ("key", "hash", "remaining", "expiresAt", "resendAt")
        VALUES (${key}, ${hash}, 5, ${expiresAt}, ${resendAt})
        ON CONFLICT ("key") DO UPDATE SET "hash" = excluded."hash", remaining = 5,
            "expiresAt" = excluded."expiresAt", "resendAt" = excluded."resendAt"
        WHERE "EmailChallenge"."resendAt" <= ${now}
    `
    if (!inserted) throw new HttpException('Try again later', 429)
    try {
        await rate('email-codes-shop', 120)
        const subject = purpose === 'register' ? '注册验证码 / Registration code' : '登录验证码 / Sign-in code'
        await sendAccountEmail(email, subject, subject + '：' + code + '\n验证码 10 分钟内有效。 / This code expires in 10 minutes.')
    } catch (error) {
        await db.emailChallenge.deleteMany({ where: { key, hash } })
        throw error
    }
    if (randomInt(20) === 0) {
        await Promise.all([
            db.emailChallenge.deleteMany({ where: { expiresAt: { lte: now } } }),
            db.authRateBucket.deleteMany({ where: { expiresAt: { lte: now } } }),
            db.trustedBrowser.deleteMany({ where: { expiresAt: { lte: now } } })
        ]).catch(() => console.error('Email auth cleanup failed'))
    }
}

export async function consumeEmailCode(tx: Prisma.TransactionClient, email: string, purpose: Purpose, value: unknown, credential = '') {
    const code = input(value, 6, 6)
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('Invalid or expired email code')
    const key = challengeKey(email, purpose)
    const hash = challengeHash(key, code, credential)
    const consumed = await tx.$queryRaw<{ matched: boolean }[]>`
        UPDATE "EmailChallenge"
        SET remaining = CASE WHEN "hash" = ${hash} THEN 0 ELSE remaining - 1 END
        WHERE "key" = ${key} AND remaining > 0 AND "expiresAt" > NOW()
        RETURNING "hash" = ${hash} AS matched
    `
    return consumed[0]?.matched === true
}
