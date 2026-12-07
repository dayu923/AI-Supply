const assert = require('node:assert/strict')
const test = require('node:test')
const { amount, procurementBudget } = require('../dist/store')

test('large retail totals preserve cents and reject unsafe or over-precise inputs', () => {
    assert.equal(amount('9999999999999999.99', 2, 16).toFixed(2), '9999999999999999.99')
    assert.throws(() => amount(Number('9999999999999999'), 2, 16), /Invalid amount/)
    assert.throws(() => amount('1.001'), /Invalid amount/)
    assert.equal(amount('1.000001', 6).toFixed(6), '1.000001')
})

test('the procurement budget reserves agent commission but treats promotions as a separate expense', () => {
    const quote = { total: amount('240.00'), rewardAmount: amount('40.00') }
    assert.equal(procurementBudget({ ...quote, rewardKind: 'AGENT' }).toFixed(2), '200.00')
    assert.equal(procurementBudget({ ...quote, rewardKind: 'PROMO' }).toFixed(2), '240.00')
})
