// Preload only in the isolated API integration test. Provider tokens never leave the local process.
const actualFetch = global.fetch
const fixture = process.env.SANDBOX_SOCIAL_FIXTURE === '1' && process.env.SHOP_SANDBOX === '1'
if (!fixture || process.env.NODE_ENV === 'production') throw new Error('Social fixture requires an explicit local sandbox')
global.fetch = (target, options) => {
    const url = new URL(target)
    if (url.hostname === 'api.weixin.qq.com' && url.pathname === '/sns/oauth2/access_token') {
        return Promise.resolve(Response.json({ openid: 'fixture-wechat-identity' }))
    }
    if (url.hostname === 'graph.qq.com' && url.pathname === '/oauth2.0/token') {
        return Promise.resolve(Response.json({ access_token: 'fixture-qq-token' }))
    }
    if (url.hostname === 'graph.qq.com' && url.pathname === '/oauth2.0/me') {
        return Promise.resolve(Response.json({ openid: 'fixture-qq-identity', client_id: process.env.QQ_APP_ID }))
    }
    return actualFetch(target, options)
}
