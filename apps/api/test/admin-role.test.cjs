const assert = require('node:assert/strict')
const { test } = require('node:test')
const { effectiveRole } = require('../dist/store')

test('only the verified direct account named in SUPER_ADMIN_EMAIL has admin access', () => {
    const account = { email: 'admin@example.test', role: 'CUSTOMER', emailVerifiedAt: new Date(), agentId: null }
    const oldAdmin = { ...account, email: 'old@example.test', role: 'SUPER_ADMIN' }
    const previous = process.env.SUPER_ADMIN_EMAIL
    try {
        delete process.env.SUPER_ADMIN_EMAIL
        assert.equal(effectiveRole(oldAdmin), 'CUSTOMER')
        process.env.SUPER_ADMIN_EMAIL = ' ADMIN@example.test '
        assert.equal(effectiveRole(account), 'SUPER_ADMIN')
        assert.equal(effectiveRole(oldAdmin), 'CUSTOMER')
        assert.equal(effectiveRole({ ...account, emailVerifiedAt: null }), 'CUSTOMER')
        assert.equal(effectiveRole({ ...account, agentId: 'agent' }), 'CUSTOMER')
        assert.equal(effectiveRole({ ...account, role: 'AGENT' }), 'AGENT')
        process.env.SUPER_ADMIN_EMAIL = oldAdmin.email
        assert.equal(effectiveRole(account), 'CUSTOMER')
        assert.equal(effectiveRole(oldAdmin), 'SUPER_ADMIN')
    } finally {
        if (previous === undefined) delete process.env.SUPER_ADMIN_EMAIL
        else process.env.SUPER_ADMIN_EMAIL = previous
    }
})
