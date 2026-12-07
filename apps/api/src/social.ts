import { BadRequestException, Body, Controller, Get, Headers, Param, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { conflict, db, verifyPassword, digest, input, session, token } from './store'

function settings(provider: string) {
    if (provider !== 'wechat' && provider !== 'qq') throw new BadRequestException()
    const prefix = provider === 'wechat' ? 'WECHAT' : 'QQ'
    const appId = process.env[prefix + '_APP_ID']
    const secret = process.env[prefix + '_APP_SECRET']
    const base = process.env.SHOP_PUBLIC_URL
    if (!appId || !secret || !base) return null
    return { appId, secret, redirect: new URL('/account?provider=' + provider, base).href }
}

async function remote(endpoint: string, params: Record<string, string>) {
    const res = await fetch(endpoint + '?' + new URLSearchParams(params), { signal: AbortSignal.timeout(8000), redirect: 'error' })
    if (!res.ok) throw new ServiceUnavailableException('Identity provider unavailable')
    return await res.json() as Record<string, unknown>
}

@Controller('account/social')
export class SocialAccounts {
    @Get()
    async list(@Headers('cookie') cookie: string) {
        const { userId } = await session(cookie)
        const ids = await db.socialIdentity.findMany({ where: { userId }, select: { provider: true } })
        return ['wechat','qq'].map(provider => ({ provider, available: Boolean(settings(provider)), bound: ids.some(row => row.provider === provider) }))
    }

    @Post(':provider/start')
    async start(@Headers('cookie') cookie: string, @Param('provider') provider: string) {
        const row = await session(cookie)
        const config = settings(provider)
        if (!config) throw new ServiceUnavailableException('Provider is not configured')
        const state = token()
        const data = { stateHash: digest(state), expiresAt: new Date(Date.now() + 600_000) }
        const where = { sessionHash: row.tokenHash, provider }
        await db.socialChallenge.upsert({ where: { sessionHash_provider: where }, update: data, create: { ...where, ...data } })
        const params = new URLSearchParams({ state, redirect_uri: config.redirect, response_type: 'code' })
        if (provider === 'wechat') {
            params.set('appid', config.appId)
            params.set('scope', 'snsapi_login')
            return { url: 'https://open.weixin.qq.com/connect/qrconnect?' + params + '#wechat_redirect' }
        }
        params.set('client_id', config.appId)
        params.set('scope', 'get_user_info')
        return { url: 'https://graph.qq.com/oauth2.0/authorize?' + params }
    }

    @Post(':provider/complete')
    async complete(@Headers('cookie') cookie: string, @Param('provider') provider: string, @Body() body: Record<string, unknown>) {
        const row = await session(cookie)
        const config = settings(provider)
        if (!config) throw new ServiceUnavailableException()
        const code = input(body.code, 1, 512)
        const used = await db.socialChallenge.deleteMany({ where: { provider, sessionHash: row.tokenHash,
            stateHash: digest(input(body.state, 64, 64)), expiresAt: { gt: new Date() } } })
        if (!used.count) throw new BadRequestException('Authorization expired')
        let subject: unknown
        if (provider === 'wechat') {
            const result = await remote('https://api.weixin.qq.com/sns/oauth2/access_token', { appid: config.appId, secret: config.secret, code, grant_type: 'authorization_code' })
            subject = result.openid
        } else {
            const result = await remote('https://graph.qq.com/oauth2.0/token', { client_id: config.appId, client_secret: config.secret,
                redirect_uri: config.redirect, code, grant_type: 'authorization_code', fmt: 'json' })
            const identity = await remote('https://graph.qq.com/oauth2.0/me', { access_token: input(result.access_token, 1, 512), fmt: 'json' })
            if (String(identity.client_id) !== config.appId) throw new BadRequestException()
            subject = identity.openid
        }
        const id = input(subject, 1, 256)
        return db.$transaction(async tx => {
            // Serialize with password changes while checking that the authorizing session still exists.
            await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${row.userId} FOR NO KEY UPDATE`
            const active = await tx.session.findUnique({ where: { tokenHash: row.tokenHash }, select: { expiresAt: true } })
            if (!active || active.expiresAt <= new Date()) throw new UnauthorizedException()
            const saved = await tx.socialIdentity.createMany({ data: [{ userId: row.userId, provider, subject: id }], skipDuplicates: true })
            if (!saved.count) conflict()
            return { ok: true }
        })
    }

    @Post(':provider/unbind')
    async unbind(@Headers('cookie') cookie: string, @Param('provider') provider: string, @Body('password') password: string) {
        const { user } = await session(cookie)
        await verifyPassword(user.passwordHash, password)
        await db.socialIdentity.deleteMany({ where: { userId: user.id, provider } })
        return { ok: true }
    }
}
