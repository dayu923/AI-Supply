export function signInLink(returnTo: string) {
    return '/auth?' + new URLSearchParams({ returnTo })
}

export const purchaseAcknowledgement = '我已经查看并且阅读商品详情和注意事项'

export function orderPath(id: string) {
    return '/orders/' + encodeURIComponent(id)
}

export function checkoutReturn(value: string | null) {
    if (!value) return '/account'
    const [path, search = ''] = value.split('?')
    if (/^\/admin(?:\/(?:dashboard|products|orders|settings|agents|settlements|announcement))?\/?$/.test(path) || path === '/messages') return path
    if (/^\/orders\/[a-f0-9-]{36}$/i.test(path)) return path
    if (path === '/orders') {
        const id = new URLSearchParams(search).get('id')
        return id && /^[a-f0-9-]{36}$/i.test(id) ? orderPath(id) : path
    }
    if (!/^\/product\/\d+\/\d+$/.test(path)) return '/account'
    const query = new URLSearchParams(search)
    const params = new URLSearchParams({ quantity: String(checkoutQuantity(query.get('quantity'))) })
    const race = query.get('race')
    if (race && race.length <= 128) params.set('race', race)
    return path + '?' + params
}

export function checkoutQuantity(value: string | null) {
    const quantity = Number(value)
    return Number.isInteger(quantity) && quantity >= 1 && quantity <= 99 ? quantity : 1
}
