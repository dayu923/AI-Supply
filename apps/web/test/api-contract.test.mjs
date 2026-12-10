import test from 'node:test'
import assert from 'node:assert/strict'
import { getCategories, getProducts } from '../src/lib/catalog.ts'
import { request } from '../src/lib/api.ts'
import { checkoutReturn, purchaseAcknowledgement, signInLink } from '../src/lib/checkout.ts'

test('storefront uses its own same-origin catalog and JSON checkout endpoints', async (t) => {
    const calls = []
    t.mock.method(globalThis, 'fetch', async (path, options) => {
        calls.push([path, options])
        return Response.json(path.includes('catalog') ? [] : { id: 'order' })
    })
    assert.deepEqual(await getCategories(), [])
    assert.deepEqual(await getProducts(56), [])
    assert.deepEqual(await getProducts('recommended', 'invite'), [])
    await request('/orders', { quoteId: 'quote', acknowledgement: purchaseAcknowledgement }, 'checkout-key')
    assert.deepEqual(
        calls.map(([path]) => path),
        ['/api/v1/catalog/categories', '/api/v1/catalog/products?categoryId=56', '/api/v1/catalog/products?recommended=1&ref=invite', '/api/v1/orders']
    )
    assert.deepEqual(calls[3][1], {
        credentials: 'same-origin',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'checkout-key' },
        body: '{"quoteId":"quote","acknowledgement":"我已经查看并且阅读商品详情和注意事项"}'
    })
})

test('API errors retain the HTTP status', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'Unauthorized' }, { status: 401 }))
    await assert.rejects(request('/auth/me'), { code: 401, message: 'Unauthorized' })
})

test('checkout sign-in preserves a local product and quantity, and rejects external redirects', () => {
    const link = signInLink('/product/12/34?quantity=3')
    const target = new URL(link, 'http://localhost').searchParams.get('returnTo')
    assert.equal(checkoutReturn(target), '/product/12/34?quantity=3')
    assert.equal(checkoutReturn('/product/12/34?quantity=1000'), '/product/12/34?quantity=1')
    for (const target of ['//evil.example', 'https://evil.example', '/product/12/34/../../..', '/\\evil.example']) {
        assert.equal(checkoutReturn(target), '/account')
    }
    const orderPath = '/orders/6127394d-5f1d-49d8-bd92-d44ae18acdcc'
    assert.equal(checkoutReturn(orderPath), orderPath)
    assert.equal(checkoutReturn('/orders?id=6127394d-5f1d-49d8-bd92-d44ae18acdcc'), orderPath)
    assert.equal(checkoutReturn('/admin/announcement'), '/admin/announcement')
    const query = new URLSearchParams({ quantity: '2', race: 'plus（质保首登）' })
    assert.equal(checkoutReturn('/product/12/34?' + query), '/product/12/34?' + query)
})
