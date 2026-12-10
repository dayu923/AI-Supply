import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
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
        const { Catalog } = await server.ssrLoadModule('/src/pages/Catalog.tsx')
        const { Product } = await server.ssrLoadModule('/src/pages/Product.tsx')
        const { Orders, OrderDetails } = await server.ssrLoadModule('/src/pages/Orders.tsx')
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
        const catalog = render('/catalog', '/catalog', Catalog)
        const signedIn = new QueryClient()
        signedIn.setQueryData(['shop-session'], { id: 'user', email: 'user@example.test', role: 'CUSTOMER' })
        const activeOrder = { id: '6127394d-5f1d-49d8-bd92-d44ae18acdcc', name: '待支付商品', total: '129.99', currency: 'CNY', quantity: 1,
            status: 'AWAITING_PAYMENT', expiresAt: new Date(Date.now() + 60_000).toISOString(), checkoutAvailable: false }
        const expiredOrder = { ...activeOrder, id: '8957394d-5f1d-49d8-bd92-d44ae18acdcc', expiresAt: new Date(0).toISOString() }
        const payableOrder = { ...activeOrder, id: 'f127394d-5f1d-49d8-bd92-d44ae18acdcc', checkoutAvailable: true, paymentProvider: 'alipay', paymentId: 'alipay-payment' }
        signedIn.setQueryData(['shop-orders', 'user', 'list'], { pages: [{ items: [activeOrder, expiredOrder, payableOrder], nextCursor: null }], pageParams: [''] })
        signedIn.setQueryData(['shop-orders', 'user', 'detail', activeOrder.id], activeOrder)
        signedIn.setQueryData(['shop-orders', 'user', 'detail', payableOrder.id], payableOrder)
        const openingProduct = render({ pathname: '/product/1/35', state: { product: { id: 35, category_id: 1, name: '订阅商品', currency: 'CNY', price: '35.75' } } }, '/product/:categoryId/:itemId', Product, signedIn)
        signedIn.setQueryData(['product', 'user', '', 84], {
            id: 84, category_id: 1, name: '渠道商品', currency: 'CNY', price: '100.00', checkoutAvailable: true,
            options: [{ race: 'plus（质保全程）', price: '92.00' }, { race: 'plus（质保首登）', price: '81.00' }]
        })
        const wasOnline = onlineManager.isOnline()
        onlineManager.setOnline(false)
        let optionProduct
        try {
            optionProduct = render('/product/1/84', '/product/:categoryId/:itemId', Product, signedIn)
        } finally {
            onlineManager.setOnline(wasOnline)
        }
        const orders = render('/orders', '/orders', Orders, signedIn)
        const orderDetails = render('/orders/' + activeOrder.id, '/orders/:orderId', OrderDetails, signedIn)
        const alipayDetails = render('/orders/' + payableOrder.id, '/orders/:orderId', OrderDetails, signedIn)
        const ordersWithSlash = render('/orders/', '/orders', Orders, signedIn)
        const guestOrders = render('/orders', '/orders', Orders)
        const auth = render('/auth', '/auth', Auth)
        const partners = render('/partners', '/partners', Partners)
        const renderAdmin = (role) => {
            const client = new QueryClient()
            client.setQueryData(['shop-session'], { id: 'user', email: 'user@example.test', role })
            const managed = [
                { id: 'dashboard', path: 'dashboard', permission: 'dashboard:read', label: { zh: '仪表盘', en: 'Dashboard' } },
                { id: 'products', path: 'products', permission: 'products:manage', label: { zh: '商品管理', en: 'Products' } },
                { id: 'orders', path: 'orders', permission: 'orders:manage', label: { zh: '订单管理', en: 'Orders' } },
                { id: 'agents', path: 'agents', permission: 'agents:manage', label: { zh: '代理管理', en: 'Agents' } }
            ]
            const routes = role === 'SUPER_ADMIN' ? managed : role === 'AGENT' ? [
                { id: 'agent-prices', path: 'products', permission: 'agent-prices:manage', label: { zh: '我的商品定价', en: 'My product prices' } }
            ] : []
            client.setQueryData(['admin-access', 'user', role], {
                role, routes, permissions: routes.map(route => route.permission), defaultPath: routes[0]?.path ?? null, redirects: []
            })
            return renderToString(
                React.createElement(QueryClientProvider, { client },
                    React.createElement(
                        MemoryRouter,
                        { initialEntries: ['/admin/products'] },
                        React.createElement(Routes, null, React.createElement(Route, { path: '/admin/*', element: React.createElement(Admin) }))
                    )
                )
            )
        }
        const admin = renderAdmin('SUPER_ADMIN')
        const agent = renderAdmin('AGENT')
        assert.match(admin, /page-loader-typewriter/)
        assert.doesNotMatch(admin, /list-skeleton|side-link-arrow|管理菜单/)
        assert.match(admin, /class="admin-shell"/)
        assert.doesNotMatch(admin, /class="page-heading"|工作台|name="key"|class="site-header"/)
        assert.match(admin, /<a[^>]*aria-current="page"[^>]*href="\/admin\/products"/)
        assert.match(admin, /href="\/admin\/agents"/)
        assert.match(admin, /href="\/admin\/dashboard"/)
        assert.doesNotMatch(admin, /href="\/admin\/(?:settings|settlements|announcement)"/)
        assert.match(agent, /我的商品定价/)
        assert.doesNotMatch(agent, /href="\/admin\/(?:dashboard|agents|orders|settings|settlements|announcement)"/)
        assert.match(renderAdmin('CUSTOMER'), /当前账户没有后台管理权限/)
        await i18n.changeLanguage('en')
        const englishAdmin = renderAdmin('SUPER_ADMIN')
        const englishHome = render('/', '/', Home)
        await i18n.changeLanguage('zh')
        assert.match(englishAdmin, /<h1>Products<\/h1>/)
        assert.match(englishAdmin, /href="\/admin\/orders"/)
        assert.doesNotMatch(englishAdmin, /href="\/(?:en|zh)(?:\/|")/)
        assert.match(englishHome, /href="\/catalog"/)
        assert.match(englishHome, /Browse products/)
        for (const html of [home, orders, auth]) {
            assert.equal((html.match(/class="site-header"/g) ?? []).length, 1)
            assert.equal((html.match(/<footer/g) ?? []).length, 1)
        }
        assert.match(home, /商品目录/)
        assert.match(home, /今日推荐/)
        assert.equal(home.match(/product-card product-skeleton/g)?.length, 4)
        assert.doesNotMatch(home, /page-loader-typewriter/)
        assert.doesNotMatch(home, /type="search"/)
        assert.match(catalog, /<h1 class="sr-only" id="catalog-title">商品目录<\/h1>/)
        assert.match(catalog, /<a[^>]*aria-current="page"[^>]*href="\/catalog"/)
        assert.match(catalog, /type="search"/)
        assert.match(openingProduct, /<h1>订阅商品<\/h1>/)
        assert.match(openingProduct, /class="product-loading list-skeleton"/)
        assert.match(optionProduct, /<legend>购买渠道<\/legend>/)
        assert.equal(optionProduct.match(/type="radio"/g)?.length, 2)
        assert.match(optionProduct, /plus（质保全程）<\/strong><small>CNY 92\.00/)
        assert.match(optionProduct, /plus（质保首登）<\/strong><small>CNY 81\.00/)
        assert.doesNotMatch(openingProduct, />商品信息<|35\.75|获取报价/)
        assert.doesNotMatch(home, /href="\/messages"/)
        assert.doesNotMatch(home, /class="header-avatar"/)
        assert.match(orders, /class="header-avatar"[^>]*aria-label="账户菜单"[^>]*aria-expanded="false"/)
        assert.match(orders, /我的订单/)
        assert.match(orders, /<table role="table" aria-label="我的订单">/)
        assert.equal((orders.match(/>去付款<\/a>/g) ?? []).length, 1)
        assert.match(orders, new RegExp('href="/orders/' + payableOrder.id + '"[^>]*>去付款<'))
        assert.match(orders, new RegExp('href="/orders/' + activeOrder.id + '"[^>]*>查看详情<'))
        assert.match(orders, /付款已过期/)
        assert.match(orderDetails, /此订单当前无法在线付款/)
        assert.match(alipayDetails, /前往支付宝收银台/)
        assert.doesNotMatch(orderDetails, /<table/)
        assert.match(orders, /退出登录/)
        assert.doesNotMatch(orders, /href="\/admin(?:\/|")/)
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
