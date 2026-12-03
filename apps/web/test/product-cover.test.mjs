import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { categoryCover } from '../src/lib/productCover.ts'

test('catalog category names select local artwork before product title fallback', () => {
    for (const [name, asset] of [
        ['GPT（pro额度全体翻倍）', 'gpt'],
        ['谷歌', 'google'],
        ['Claude', 'claude'],
        ['GROK-推特X-cursor', 'grok'],
        ['设计类AI', 'design'],
        ['muse AI', 'muse'],
        ['CapCut', 'capcut'],
        ['youtube-油管', 'youtube'],
        ['Microsoft', 'microsoft'],
        ['heygen', 'heygen'],
        ['可灵', 'kling']
    ]) {
        const path = categoryCover(name, '示例商品')
        assert.equal(path, '/product-covers/' + asset + '.jpg')
        assert.ok(existsSync(new URL('../public' + path, import.meta.url)), 'Missing cover for ' + name)
    }
    assert.equal(categoryCover('谷歌', '包含 GPT 的描述'), '/product-covers/google.jpg')
    assert.equal(categoryCover('其他', 'ChatGPT Plus'), '/product-covers/gpt.jpg')
    assert.equal(categoryCover('其他', '其他商品'), undefined)
})
