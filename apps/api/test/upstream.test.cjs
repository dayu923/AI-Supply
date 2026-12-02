const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { encodeSigned, endpoints } = require('../dist/upstream')

test('signing preserves nested order and zero, and decodes PHP form values', () => {
    const body = encodeSigned({ sku: { 时长: '月付', 类型: 'A+B %' }, empty: '', sign: 'old', num: 0 }, '42', 'key+%26')
    const source = 'app_id=42&num=0&sku[时长]=月付&sku[类型]=A+B %&key=key &'
    assert.equal(body.get('sign'), createHash('md5').update(source).digest('hex'))
    assert.deepEqual([...body.keys()], ['app_id', 'num', 'sku[时长]', 'sku[类型]', 'sign'])
    assert.equal(body.get('sku[类型]'), 'A+B %')
})

test('upstream uses only the 12 documented shared paths', () => {
    const contract = readFileSync(join(__dirname, '../../../接口文档.md'), 'utf8')
    const paths = [...contract.matchAll(/\| `(\/shared\/[^\s`]+)` \|/g)].map((match) => match[1])
    assert.deepEqual(
        Object.values(endpoints)
            .map((path) => '/shared/' + path)
            .sort(),
        paths.sort()
    )
})
