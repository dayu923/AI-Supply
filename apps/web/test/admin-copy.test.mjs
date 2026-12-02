import test from 'node:test'
import assert from 'node:assert/strict'
import { zh, en } from '../src/i18n/messages/admin.ts'

test('both admin languages cover the same interface messages', () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
    assert.equal(en.products, 'Products')
    assert.equal(Object.hasOwn(en, 'dashboard'), false)
})
