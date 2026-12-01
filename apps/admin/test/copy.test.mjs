import test from 'node:test'
import assert from 'node:assert/strict'
import { zh, en } from '../src/copy.ts'

test('both admin languages cover the same interface messages', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  assert.match(en.productsDesc, /Sync upstream products/)
  assert.equal(en.dashboard, 'Dashboard')
})
