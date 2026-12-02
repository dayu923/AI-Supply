import { createHash } from 'node:crypto'
import { ServiceUnavailableException } from '@nestjs/common'

type Value = string | number | Record<string, string>
export const endpoints = {
    connect: 'authentication/connect',
    items: 'commodity/items',
    item: 'commodity/item',
    inventory: 'commodity/inventory',
    stock: 'commodity/stock',
    inventoryState: 'commodity/inventoryState',
    valuation: 'commodity/valuation',
    draftCard: 'commodity/draftCard',
    draft: 'commodity/draft',
    trade: 'commodity/trade',
    query: 'commodity/query',
    queryByRequest: 'commodity/queryByRequest'
} as const

export function encodeSigned(fields: Record<string, Value>, appId: string, key: string) {
    const params = { ...fields, app_id: appId }
    const entries: Array<[string, string]> = []
    for (const name of Object.keys(params).sort()) {
        const value = (params as Record<string, Value>)[name]
        if (name === 'sign' || name === 'app_key' || value === '') continue
        if (typeof value === 'object') {
            for (const [option, selection] of Object.entries(value)) entries.push([`${name}[${option}]`, selection])
        } else entries.push([name, String(value)])
    }
    const source = Buffer.concat([
        Buffer.from(entries.map(([name, value]) => `${name}=${value}`).join('&') + '&key='),
        ...key
            .replace(/\+/g, ' ')
            .split(/(%[0-9a-f]{2})/gi)
            .map((part) => (/^%[0-9a-f]{2}$/i.test(part) ? Buffer.from(part.slice(1), 'hex') : Buffer.from(part)))
    ])
    const form = new URLSearchParams(entries)
    form.set('sign', createHash('md5').update(source).digest('hex'))
    return form
}

export async function upstream<T>(endpoint: keyof typeof endpoints, fields: Record<string, Value> = {}): Promise<T> {
    const { MALL_APP_ID, MALL_APP_KEY, MALL_API_BASE = 'https://dayuai.shop' } = process.env
    if (!MALL_APP_ID || !MALL_APP_KEY) throw new ServiceUnavailableException('Upstream credentials are missing')
    try {
        const result = await fetch(new URL('/shared/' + endpoints[endpoint], MALL_API_BASE), {
            method: 'POST',
            body: encodeSigned(fields, MALL_APP_ID, MALL_APP_KEY),
            signal: AbortSignal.timeout(20_000),
            redirect: 'error'
        })
        const body = await result.json()
        if (result.ok && body?.code === 200) return body.data as T
    } catch {
        // The worker resolves ambiguous outcomes with the original request number.
    }
    throw new ServiceUnavailableException('Upstream request could not be confirmed')
}
