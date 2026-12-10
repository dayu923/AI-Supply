import { createHash } from 'node:crypto'
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import type { Prisma } from '../generated/prisma'

type Value = string | number | Record<string, string>
export class SupplierProductOffShelf extends NotFoundException {
    constructor() { super('Product is unpublished upstream') }
}

export class SupplierIpNotAllowed extends ServiceUnavailableException {
    constructor() { super('Upstream request could not be confirmed') }
}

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

export async function upstream<T>(endpoint: keyof typeof endpoints, fields: Record<string, Value> = {}, signal = AbortSignal.timeout(20_000)): Promise<T> {
    const { MALL_APP_ID, MALL_APP_KEY, MALL_API_BASE = 'https://dayuai.shop' } = process.env
    if (!MALL_APP_ID || !MALL_APP_KEY) throw new ServiceUnavailableException('Upstream credentials are missing')
    try {
        const result = await fetch(new URL('/shared/' + endpoints[endpoint], MALL_API_BASE), {
            method: 'POST',
            body: encodeSigned(fields, MALL_APP_ID, MALL_APP_KEY),
            signal,
            redirect: 'error'
        })
        const body = await result.json()
        if (result.ok && body?.code === 200) return body.data as T
        if (Number(body?.code) === 403 && (body.msg ?? body.message) === '来源 IP 不在该会员的商户 API 白名单内') {
            throw new SupplierIpNotAllowed()
        }
        if (result.ok && endpoint === 'item' && body?.code === 0 && (body.msg ?? body.message) === '该商品暂未上架') {
            throw new SupplierProductOffShelf()
        }
    } catch (error) {
        if (error instanceof SupplierProductOffShelf || error instanceof SupplierIpNotAllowed) throw error
        // The worker resolves ambiguous outcomes with the original request number.
    }
    throw new ServiceUnavailableException('Upstream request could not be confirmed')
}

export function jsonObject(value: Prisma.JsonValue | undefined): Prisma.JsonObject | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

export function productRaces(detail: Prisma.JsonValue) {
    const category = jsonObject(jsonObject(detail)?.config)?.category
    if (category == null) return []
    const options = jsonObject(category)
    if (!options) throw new ServiceUnavailableException('Upstream product options are unavailable')
    const races = Object.keys(options)
    if (races.length > 32 || races.some(race => !race.trim() || race.length > 128 || /\p{Cc}/u.test(race))) {
        throw new ServiceUnavailableException('Upstream product options are unavailable')
    }
    return races
}

export function requiresUnsupportedOptions(detail: Prisma.JsonValue) {
    const product = jsonObject(detail)
    const sku = jsonObject(product?.config)?.sku
    const widgets = product?.widget
    if (sku != null && typeof sku === 'object' && Object.keys(sku).length > 0) return true
    return Array.isArray(widgets) && widgets.some(value => {
        const required = jsonObject(value)?.required
        return required === true || required === 1 || required === '1' || required === 'true'
    })
}

export async function liveProductDetail(code: string, signal?: AbortSignal) {
    const detail = jsonObject(await upstream<Prisma.JsonValue>('item', { code }, signal))
    if (!detail) throw new ServiceUnavailableException('Upstream product options are unavailable')
    return detail
}
