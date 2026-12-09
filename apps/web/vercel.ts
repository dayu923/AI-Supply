import { routes, type VercelConfig } from '@vercel/config/v1'

const apiOrigin = process.env.API_ORIGIN?.trim().replace(/\/$/, '')

if (!apiOrigin || !/^https?:\/\/[^/?#@\\\s]+$/.test(apiOrigin) || !URL.canParse(apiOrigin)) {
    throw new Error('Set API_ORIGIN to the backend origin, e.g. https://api.example.com')
}

export const config: VercelConfig = {
    rewrites: [
        routes.rewrite('/api/v1/:path*', `${apiOrigin}/api/v1/:path*`),
        routes.rewrite('/(.*)', '/index.html')
    ]
}
