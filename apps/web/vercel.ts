import process from 'node:process'
import { URL } from 'node:url'

const apiOrigin = process.env.API_ORIGIN?.trim().replace(/\/$/, '')

if (!apiOrigin || !/^https?:\/\/[^/?#@\\\s]+$/.test(apiOrigin) || !URL.canParse(apiOrigin)) {
    throw new Error('Set API_ORIGIN to the backend origin, e.g. https://api.example.com')
}

export const config = {
    rewrites: [
        { source: '/api/v1/:path*', destination: `${apiOrigin}/api/v1/:path*` },
        { source: '/(.*)', destination: '/index.html' }
    ]
}
