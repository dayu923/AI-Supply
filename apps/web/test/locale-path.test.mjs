import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyLocalePath } from '../src/i18n/localePath.ts'

test('legacy locale routes resolve to paths without language prefixes', () => {
    assert.deepEqual(legacyLocalePath('/en/admin/products'), { locale: 'en', pathname: '/admin/products' })
    assert.deepEqual(legacyLocalePath('/zh'), { locale: 'zh', pathname: '/' })
    assert.deepEqual(legacyLocalePath('/zh//catalog'), { locale: 'zh', pathname: '/catalog' })
    assert.equal(legacyLocalePath('/english'), undefined)
    assert.equal(legacyLocalePath('/admin/products'), undefined)
})
