export function signInLink(returnTo: string) {
    return '/auth?' + new URLSearchParams({ returnTo })
}

export function checkoutReturn(value: string | null) {
    if (!value) return '/account'
    const [path, search = ''] = value.split('?')
    if (path === '/orders') {
        const id = new URLSearchParams(search).get('id')
        return id && /^[a-f0-9-]{36}$/i.test(id) ? path + '?id=' + id : path
    }
    if (!/^\/product\/\d+\/\d+$/.test(path)) return '/account'
    const quantity = checkoutQuantity(new URLSearchParams(search).get('quantity'))
    return path + '?quantity=' + quantity
}

export function checkoutQuantity(value: string | null) {
    const quantity = Number(value)
    return Number.isInteger(quantity) && quantity >= 1 && quantity <= 99 ? quantity : 1
}
