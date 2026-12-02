import { ApiError, request } from './api.ts'

export type Category = {
    id: number
    name: string
    commodity_count: number
    hide?: number
    children?: Category[]
}

export type Product = {
    id: number
    name: string
    price: string
    currency: string
    category_id: number
    cover?: string | null
    tags?: string[]
    stock?: string | number | null
    deliveryWay?: 0 | 1 | null
    description?: string | null
}

function parseList<T>(body: unknown, isItem: (value: unknown) => value is T): T[] {
    if (!Array.isArray(body) || !body.every(isItem)) throw new ApiError('Invalid server response', 502)
    return body
}

function isCategory(value: unknown): value is Category {
    return (
        typeof value === 'object' &&
        value !== null &&
        'id' in value &&
        typeof value.id === 'number' &&
        'name' in value &&
        typeof value.name === 'string' &&
        'commodity_count' in value &&
        typeof value.commodity_count === 'number'
    )
}

function isProduct(value: unknown): value is Product {
    return (
        typeof value === 'object' &&
        value !== null &&
        'id' in value &&
        typeof value.id === 'number' &&
        'name' in value &&
        typeof value.name === 'string' &&
        'price' in value &&
        typeof value.price === 'string' &&
        'currency' in value &&
        typeof value.currency === 'string' &&
        'category_id' in value &&
        typeof value.category_id === 'number' &&
        (!('cover' in value) || value.cover === null || typeof value.cover === 'string') &&
        (!('tags' in value) || (Array.isArray(value.tags) && value.tags.every((tag) => typeof tag === 'string'))) &&
        (!('stock' in value) || value.stock === null || typeof value.stock === 'number' || typeof value.stock === 'string') &&
        (!('deliveryWay' in value) || value.deliveryWay === null || value.deliveryWay === 0 || value.deliveryWay === 1) &&
        (!('description' in value) || value.description === null || typeof value.description === 'string')
    )
}

export function parseCategories(body: unknown): Category[] {
    return parseList(body, isCategory)
        .flatMap((category) => (category.commodity_count > 0 ? [category] : Array.isArray(category.children) ? category.children.filter(isCategory) : []))
        .filter((category) => category.hide !== 1 && category.commodity_count > 0)
}

export function parseProducts(body: unknown): Product[] {
    return parseList(body, isProduct)
}

export function coverUrl(cover?: string | null): string | undefined {
    if (!cover) return undefined
    try {
        const url = new URL(cover, 'https://dayuai.shop/')
        return url.protocol === 'https:' ? url.href : undefined
    } catch {
        return undefined
    }
}

export function filterProducts(products: Product[], search: string): Product[] {
    const query = search.trim().toLocaleLowerCase()
    return query ? products.filter((product) => product.name.toLocaleLowerCase().includes(query)) : products
}

export async function getCategories(): Promise<Category[]> {
    return parseCategories(await request('/catalog/categories'))
}

export async function getProducts(categoryId: number): Promise<Product[]> {
    return parseProducts(await request('/catalog/products?categoryId=' + categoryId))
}

export async function getProduct(id: number): Promise<Product | null> {
    try {
        const body = await request('/catalog/products/' + id)
        if (!isProduct(body)) throw new ApiError('Invalid server response', 502)
        return body
    } catch (error) {
        if (error instanceof ApiError && error.code === 404) return null
        throw error
    }
}
