import test from 'node:test'
import assert from 'node:assert/strict'
import { coverUrl, filterProducts, parseCategories, parseProducts } from '../src/catalog.ts'

test('catalog response parsing preserves live API fields and rejects business errors', () => {
  assert.deepEqual(parseCategories({ code: 200, data: [
    { id: 1, name: '推荐', commodity_count: 2, hide: 0 },
    { id: 2, name: '合集', commodity_count: 0, children: [{ id: 3, name: '子分类', commodity_count: 1, hide: 0 }] },
    { id: 4, name: '隐藏', commodity_count: 1, hide: 1 },
  ] }).map(category => category.id), [1, 3])
  assert.deepEqual(parseProducts({ code: 200, data: [{ id: 5, name: '产品', price: '35.75', category_id: 1, cover: '/media/5.png' }] })[0].cover, '/media/5.png')
  assert.deepEqual(parseProducts({ code: 200, data: [] }), [])
  assert.throws(() => parseProducts({ code: 403, msg: '未授权', data: [] }), /未授权/)
  assert.throws(() => parseCategories({ code: 200, data: null }), /Invalid server response/)
})

test('catalog cards use safe covers and search only loaded products', () => {
  assert.equal(coverUrl('/media/5.png'), 'https://dayuai.shop/media/5.png')
  assert.equal(coverUrl('https://img.example.test/5.png'), 'https://img.example.test/5.png')
  assert.equal(coverUrl('javascript:alert(1)'), undefined)
  assert.equal(coverUrl(null), undefined)
  const products = [{ id: 1, name: 'ChatGPT Plus', price: '112', category_id: 1 }, { id: 2, name: 'Claude', price: '120', category_id: 1 }]
  assert.deepEqual(filterProducts(products, '  plus  ').map(item => item.id), [1])
  assert.deepEqual(filterProducts(products, ''), products)
})
