import test from 'node:test'
import assert from 'node:assert/strict'
import { zh, en } from '../src/i18n/messages/site.ts'
import { en as services } from '../src/i18n/messages/service.ts'
import { zh as zhServices } from '../src/i18n/messages/service.ts'

test('both storefront languages cover the same interface messages', () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
    assert.deepEqual(Object.keys(services).sort(), Object.keys(zhServices).sort())
    assert.equal(zh.productsCount(1), '1 件商品')
    assert.equal(en.productsCount(1), '1 product')
    assert.equal(en.productsCount(2), '2 products')
    assert.match(services.productCheckout, /order creation/)
    assert.equal(
        Object.values(services)
            .filter((value) => typeof value === 'string')
            .some((value) => /[\u4e00-\u9fff]/.test(value)),
        false
    )
})
