import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createServer } from 'vite'

test('home and service pages share one shell with an active route link', async () => {
    const server = await createServer({
        server: { middlewareMode: true },
        optimizeDeps: { noDiscovery: true, include: [] },
        configLoader: 'runner',
        appType: 'custom',
        logLevel: 'silent'
    })
    try {
        const { SiteLayout } = await server.ssrLoadModule('/src/layouts/SiteLayout.tsx')
        const { Home } = await server.ssrLoadModule('/src/pages/Home.tsx')
        const { Orders } = await server.ssrLoadModule('/src/pages/Orders.tsx')
        const { Auth } = await server.ssrLoadModule('/src/pages/Auth.tsx')
        const { Partners } = await server.ssrLoadModule('/src/pages/Partners.tsx')
        const { default: Admin } = await server.ssrLoadModule('/src/admin/Admin.tsx')
        const { i18n } = await server.ssrLoadModule('/src/i18n/index.tsx')
        const render = (url, path, page, client = new QueryClient()) =>
            renderToString(
                React.createElement(
                    QueryClientProvider,
                    { client },
                    React.createElement(
                        MemoryRouter,
                        { initialEntries: [url] },
                        React.createElement(
                            Routes,
                            null,
                            React.createElement(
                                Route,
                                { element: React.createElement(SiteLayout) },
                                React.createElement(Route, { path, element: React.createElement(page) })
                            )
                        )
                    )
                )
            )

        const home = render('/', '/', Home)
        const signedIn = new QueryClient()
        signedIn.setQueryData(['shop-session'], { id: 'user', email: 'user@example.test' })
        const orders = render('/orders', '/orders', Orders, signedIn)
        const ordersWithSlash = render('/orders/', '/orders', Orders, signedIn)
        const guestOrders = render('/orders', '/orders', Orders)
        const auth = render('/auth', '/auth', Auth)
        const partners = render('/partners', '/partners', Partners)
        const admin = renderToString(
            React.createElement(
                MemoryRouter,
                { initialEntries: ['/admin/products'] },
                React.createElement(Routes, null, React.createElement(Route, { path: '/admin/*', element: React.createElement(Admin) }))
            )
        )
        assert.match(admin, /class="admin-shell"/)
        assert.doesNotMatch(admin, /class="page-heading"|工作台/)
        assert.match(admin, /<a[^>]*aria-current="page"[^>]*href="\/admin\/products"/)
        assert.match(admin, /<input(?=[^>]*name="key")(?=[^>]*type="password")/)
        assert.doesNotMatch(admin, /class="site-header"/)
        await i18n.changeLanguage('en')
        const englishAdmin = renderToString(
            React.createElement(
                MemoryRouter,
                { initialEntries: ['/admin/products'] },
                React.createElement(Routes, null, React.createElement(Route, { path: '/admin/*', element: React.createElement(Admin) }))
            )
        )
        const englishHome = render('/', '/', Home)
        await i18n.changeLanguage('zh')
        assert.match(englishAdmin, /<h1>Products<\/h1>/)
        assert.match(englishAdmin, /href="\/admin\/orders"/)
        assert.doesNotMatch(englishAdmin, /href="\/(?:en|zh)(?:\/|")/)
        assert.match(englishHome, /href="\/#catalog"/)
        assert.match(englishHome, /Browse products/)
        for (const html of [home, orders, auth]) {
            assert.equal((html.match(/class="site-header"/g) ?? []).length, 1)
            assert.equal((html.match(/<footer/g) ?? []).length, 1)
        }
        assert.match(home, /商品目录/)
        assert.doesNotMatch(home, /href="\/messages"/)
        assert.doesNotMatch(home, /class="benefits"|class="how-section"|class="closing-banner"/)
        const orderLink = orders.match(/<a[^>]*href="\/orders"[^>]*>/)?.[0]
        assert.ok(orderLink)
        assert.match(orderLink, /aria-current="page"/)
        assert.doesNotMatch(guestOrders, /class="service-form inline-form"/)
        assert.match(ordersWithSlash, /class="page-motion service-main"/)
        assert.match(auth, /class="site-shell auth-shell"/)
        assert.match(auth, /class="auth-page"/)
        assert.match(auth, /class="surface-card auth-card"/)
        assert.match(partners, /选一种合作方式/)
        assert.match(partners, /购买接口即将开放/)
        assert.match(partners, /代理和合伙人有什么不同/)
        assert.match(auth, /<form id="auth-form" class="auth-form"/)
        assert.match(auth, /class="button-primary auth-submit-button"/)
        assert.match(auth, /class="auth-switch auth-support"/)
        assert.match(auth, /忘记密码/)
        assert.doesNotMatch(auth, /重新发送验证邮件/)
    } finally {
        await server.close()
    }
})
