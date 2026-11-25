import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { URL, URLSearchParams } from 'node:url'
import axios from 'axios'
import { getCategories, getProducts } from '../src/catalog.ts'
import * as api from '../src/api.ts'

const sampleImage = 'data:image/png;base64,iVBORw0KGgo='

function responseFor(path) {
  if (path.endsWith('/stock')) return { stock: '10', stock_raw: 10, stock_state: 1, reservation_enabled: false, manual_delivery: 0 }
  if (path.endsWith('/valuation')) return { price: '35.75' }
  if (path.endsWith('/captcha/slider')) return { token: 'challenge', background: sampleImage, piece: sampleImage, width: 300, height: 220, piece_width: 48, piece_top: 57, expires_in: 300 }
  if (path.endsWith('/captcha/verify')) return { captcha_proof: 'proof', action: 'login', expires_in: 90 }
  if (path.endsWith('/afterSale/context')) return { trade_no: 'ORDER', notice: '', email_notice: '', is_guest_order: false, can_apply: true, reason: '', record: null }
  if (path.endsWith('/translation/settings')) return { enabled: true, languages: ['zh', 'en'], timeout: 45, cache_days: 30 }
  if (path.endsWith('/ip-query')) return { ip: '203.0.113.1', ip_version: 4, country: 'Example', province: '', city: '', isp: '', country_code: 'EX' }
  if (path.endsWith('/devices')) return { list: [] }
  if (path.endsWith('/message/data')) return { list: [], total: 0, count: 0 }
  if (path.endsWith('/message/recent') || path.endsWith('/message/popup') || path.endsWith('/message/forced') || path.endsWith('/publicMessage/popup')) return { count: 0, list: [] }
  if (path.endsWith('/purchaseRecord/data') || path.endsWith('/index/query') || path.endsWith('/bill/data') || path.endsWith('/reservation/data') || path.endsWith('/operationLog/data')) return { list: [], total: 0 }
  return []
}

test('every documented endpoint uses its observed method, path, and parameter encoding', async () => {
  const calls = []
  const adapter = async config => {
    const path = new URL(config.url, 'https://dayuai.shop').pathname
    calls.push({ path, method: config.method?.toUpperCase(), params: config.params, form: config.data ? Object.fromEntries(new URLSearchParams(config.data)) : {}, headers: config.headers })
    return { config, status: 200, statusText: 'OK', headers: {}, data: { code: path.endsWith('/ip-query') ? 0 : 200, data: responseFor(path) } }
  }
  const originalSiteAdapter = api.client.defaults.adapter
  const originalExternalAdapter = axios.defaults.adapter
  const originalDocument = globalThis.document
  api.client.defaults.adapter = adapter
  axios.defaults.adapter = adapter
  globalThis.document = { querySelector: () => ({ content: 'test-csrf' }) }
  try {
    const answer = { action: 'login', captcha_challenge: 'challenge', captcha_offset: 72, captcha_elapsed: 450 }
    await getCategories()
    await getProducts(56)
    await api.getStock(5, 2, '', '')
    await api.getValuation(5, 2, '', '')
    await api.getItemPayments(5)
    await api.getChallenge('login')
    await api.verifyChallenge(answer)
    await api.sendRegistrationCode('person@example.test', answer, 'proof')
    await api.register('person', 'password', 'person@example.test', '123456')
    await api.login('person', 'password', answer, 'proof', true)
    await api.queryOrders('ORDER')
    await api.getPurchaseRecords(2)
    await api.getAfterSale('ORDER', '')
    await api.getBills(2)
    await api.getReservations(2)
    await api.getGroupBuys()
    await api.getRechargePayments()
    await api.getPublicMessages()
    await api.getMessages(2, 'hello', 1)
    await api.getRecentMessages()
    await api.getPopupMessages()
    await api.getForcedMessages()
    await api.getDevices()
    await api.getOperationLog(2)
    await api.getTranslationSettings()
    await api.lookupIp('203.0.113.1')

    const documented = [...readFileSync(new URL('../../../接口文档.md', import.meta.url), 'utf8').matchAll(/^### `(GET|POST) ([^`]+)`/gm)]
      .map(([, method, path]) => `${method} ${path}`).sort()
    assert.deepEqual(calls.map(call => `${call.method} ${call.path}`).sort(), documented)
    assert.deepEqual(calls.find(call => call.path.endsWith('/index/commodity')).params, { categoryId: 56 })
    assert.deepEqual(calls.find(call => call.path.endsWith('/index/stock')).form, { contact: '', num: '2', item_id: '5', race: '' })
    assert.deepEqual(calls.find(call => call.path.endsWith('/authentication/login')).form, { username: 'person', password: 'password', remember: '1', captcha_challenge: 'challenge', captcha_offset: '72', captcha_elapsed: '450', captcha_proof: 'proof' })
    assert.deepEqual(calls.find(call => call.path.endsWith('/message/data')).form, { page: '2', limit: '10', keyword: 'hello', 'equal-status': '1' })
    assert.equal(calls.find(call => call.path.endsWith('/purchaseRecord/data')).headers['X-CSRF-Token'], 'test-csrf')
    for (const suffix of ['/index/query', '/afterSale/context', '/translation/settings']) {
      assert.equal(calls.find(call => call.path.endsWith(suffix)).headers['X-CSRF-Token'], 'test-csrf')
    }
    assert.deepEqual(calls.find(call => call.path.endsWith('/ip-query')).params, { ip: '203.0.113.1' })
  } finally {
    api.client.defaults.adapter = originalSiteAdapter
    axios.defaults.adapter = originalExternalAdapter
    globalThis.document = originalDocument
    api.clearSessionToken()
  }
})

test('message lookup defaults to unread and accepts the empty response', async () => {
  const originalAdapter = api.client.defaults.adapter
  const originalDocument = globalThis.document
  globalThis.document = { querySelector: () => ({ content: 'test-csrf' }) }
  let form
  api.client.defaults.adapter = async config => {
    form = Object.fromEntries(new URLSearchParams(config.data))
    return { config, status: 200, statusText: 'OK', headers: {}, data: { code: 200, data: { list: [], total: 0, count: 0 } } }
  }
  try {
    assert.deepEqual(await api.getMessages(1, '1'), { list: [], total: 0, count: 0 })
    assert.deepEqual(form, { page: '1', limit: '10', keyword: '1', 'equal-status': '0' })
  } finally {
    api.client.defaults.adapter = originalAdapter
    globalThis.document = originalDocument
    api.clearSessionToken()
  }
})

test('login accepts a successful response even when data is null', async () => {
  const originalAdapter = api.client.defaults.adapter
  const originalDocument = globalThis.document
  globalThis.document = { querySelector: () => ({ content: 'test-csrf' }) }
  api.client.defaults.adapter = async config => ({ config, status: 200, statusText: 'OK', headers: {}, data: { code: 200, msg: '登录成功', data: null } })
  try {
    const answer = { action: 'login', captcha_challenge: 'challenge', captcha_offset: 72, captcha_elapsed: 450 }
    assert.deepEqual(await api.login('person', 'password', answer, 'proof', false), { emailRequired: false })
  } finally {
    api.client.defaults.adapter = originalAdapter
    globalThis.document = originalDocument
    api.clearSessionToken()
  }
})

test('login returns an email challenge and verifies the submitted code', async () => {
  const originalAdapter = api.client.defaults.adapter
  const originalDocument = globalThis.document
  const calls = []
  globalThis.document = { querySelector: () => ({ content: 'test-csrf' }) }
  api.client.defaults.adapter = async config => {
    calls.push({ url: config.url, form: Object.fromEntries(new URLSearchParams(config.data)) })
    const data = config.url.endsWith('/loginVerify') ? { code: 200, data: [] } : { code: 202, data: { emailRequired: true, challenge: 'email-challenge', email: 'z***@example.test' } }
    return { config, status: 200, statusText: 'OK', headers: {}, data }
  }
  try {
    const answer = { action: 'login', captcha_challenge: 'slider', captcha_offset: 72, captcha_elapsed: 450 }
    assert.deepEqual(await api.login('person', 'password', answer, 'proof', false), { emailRequired: true, challenge: 'email-challenge', email: 'z***@example.test' })
    await api.verifyLoginEmail('email-challenge', '123456')
    assert.deepEqual(calls[1], { url: '/user/api/authentication/loginVerify', form: { challenge: 'email-challenge', email_code: '123456' } })
  } finally {
    api.client.defaults.adapter = originalAdapter
    globalThis.document = originalDocument
    api.clearSessionToken()
  }
})

test('guest order lookup keeps the observed request without a CSRF header', async () => {
  const originalAdapter = api.client.defaults.adapter
  api.clearSessionToken()
  let headers
  api.client.defaults.adapter = async config => {
    headers = config.headers
    return { config, status: 200, statusText: 'OK', headers: {}, data: { code: 200, data: { list: [], total: 0 } } }
  }
  try {
    await api.queryOrders('no-such-order')
    assert.equal(headers['X-CSRF-Token'], undefined)
  } finally {
    api.client.defaults.adapter = originalAdapter
    api.clearSessionToken()
  }
})

test('order and activity responses discard sensitive fields before reaching page state', async () => {
  const originalAdapter = api.client.defaults.adapter
  const originalDocument = globalThis.document
  globalThis.document = { querySelector: () => ({ content: 'test-csrf' }) }
  api.client.defaults.adapter = async config => ({
    config, status: 200, statusText: 'OK', headers: {},
    data: { code: 200, data: config.url.endsWith('/operationLog/data')
      ? { total: 1, list: [{ id: 1, content: 'Viewed account', create_time: '2026-11-23', create_ip: '192.0.2.1', ua: 'private browser' }] }
      : config.url.endsWith('/message/data')
        ? { total: 1, count: 1, list: [{ private: 'message body' }] }
        : config.url.endsWith('/translation/settings')
          ? { enabled: true, languages: ['zh', 'en'], timeout: 45, cache_days: 30, cache_namespace: 'private namespace' }
      : config.url.endsWith('/afterSale/context')
        ? { trade_no: 'ORDER', notice: '', email_notice: '', is_guest_order: false, can_apply: true, reason: '', record: { private: 'value' } }
        : { total: 1, list: [{ trade_no: 'ORDER', amount: 35.75, create_time: '2026-11-23', status: 1, secret: 'private delivery', contact: 'private contact', commodity: { name: 'Product', password: 'private password' } }] } },
  })
  try {
    assert.deepEqual((await api.queryOrders('ORDER')).list[0], { trade_no: 'ORDER', amount: 35.75, create_time: '2026-11-23', status: 1, commodity: { name: 'Product' } })
    assert.deepEqual((await api.getPurchaseRecords()).list[0], { trade_no: 'ORDER', amount: 35.75, create_time: '2026-11-23', status: 1, commodity: { name: 'Product' } })
    assert.deepEqual((await api.getOperationLog()).list[0], { id: 1, content: 'Viewed account', create_time: '2026-11-23' })
    assert.equal('record' in await api.getAfterSale('ORDER'), false)
    assert.deepEqual(await api.getMessages(), { total: 1, count: 1, list: [null] })
    assert.deepEqual(await api.getTranslationSettings(), { enabled: true, languages: ['zh', 'en'], timeout: 45, cache_days: 30 })
  } finally {
    api.client.defaults.adapter = originalAdapter
    globalThis.document = originalDocument
    api.clearSessionToken()
  }
})

test('protected requests obtain the session CSRF token from the existing member page', async () => {
  const originalAdapter = api.client.defaults.adapter
  const originalDocument = globalThis.document
  const originalParser = globalThis.DOMParser
  const originalFetch = globalThis.fetch
  let fetchedPath = ''
  let sentToken = ''
  let fetchCount = 0
  let nextCode = 200
  api.clearSessionToken()
  globalThis.document = { querySelector: () => null }
  globalThis.fetch = async path => { fetchedPath = path; fetchCount++; return { ok: true, text: async () => '<meta name="csrf-token" content="from-page">' } }
  globalThis.DOMParser = class { parseFromString(html) { return { querySelector: () => ({ content: html.includes('from-page') ? 'from-page' : '' }) } } }
  api.client.defaults.adapter = async config => {
    sentToken = config.headers['X-CSRF-Token']
    const code = nextCode
    nextCode = 200
    return { config, status: 200, statusText: 'OK', headers: {}, data: { code, data: { list: [] } } }
  }
  try {
    await api.getDevices()
    assert.equal(fetchedPath, '/user/dashboard/index')
    assert.equal(sentToken, 'from-page')
    nextCode = 419
    await assert.rejects(api.getDevices(), /Request failed/)
    await api.getDevices()
    assert.equal(fetchCount, 2)
  } finally {
    api.client.defaults.adapter = originalAdapter
    globalThis.document = originalDocument
    globalThis.DOMParser = originalParser
    globalThis.fetch = originalFetch
    api.clearSessionToken()
  }
})
