import assert from 'node:assert/strict'
import test from 'node:test'

test('Vercel rewrites API requests to the configured origin before the SPA fallback', async () => {
    const previous = process.env.API_ORIGIN
    process.env.API_ORIGIN = 'https://api.example.test/'
    try {
        const { config } = await import('../vercel.ts')
        assert.deepEqual(config.rewrites, [
            { source: '/api/v1/:path*', destination: 'https://api.example.test/api/v1/:path*' },
            { source: '/(.*)', destination: '/index.html' }
        ])
    } finally {
        if (previous === undefined) delete process.env.API_ORIGIN
        else process.env.API_ORIGIN = previous
    }
})
