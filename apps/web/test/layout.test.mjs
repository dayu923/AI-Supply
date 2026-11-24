import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createServer } from 'vite'

test('home and service pages share one shell with an active route link', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const { SiteLayout } = await server.ssrLoadModule('/src/SiteLayout.tsx')
    const { Home } = await server.ssrLoadModule('/src/pages/Home.tsx')
    const { Orders } = await server.ssrLoadModule('/src/pages/Orders.tsx')
    const { Auth } = await server.ssrLoadModule('/src/pages/Auth.tsx')
    const { Partners } = await server.ssrLoadModule('/src/pages/Partners.tsx')
    const render = (url, path, page, client = new QueryClient()) => renderToString(
      React.createElement(QueryClientProvider, { client },
        React.createElement(MemoryRouter, { initialEntries: [url] },
          React.createElement(Routes, null,
            React.createElement(Route, { element: React.createElement(SiteLayout) },
              React.createElement(Route, { path, element: React.createElement(page) }))))))

    const home = render('/', '/', Home)
    const signedIn = new QueryClient()
    signedIn.setQueryData(['message-access'], { list: [], total: 0, count: 0 })
    const orders = render('/orders', '/orders', Orders, signedIn)
    const ordersWithSlash = render('/orders/', '/orders', Orders, signedIn)
    const guestOrders = render('/orders', '/orders', Orders)
    const auth = render('/auth', '/auth', Auth)
    const partners = render('/partners', '/partners', Partners)
    const signedInHome = render('/', '/', Home, signedIn)
    for (const html of [home, orders, auth]) {
      assert.equal((html.match(/class="site-header"/g) ?? []).length, 1)
      assert.equal((html.match(/<footer/g) ?? []).length, 1)
    }
    assert.match(home, /商品目录/)
    assert.doesNotMatch(home, /href="\/messages"/)
    assert.match(signedInHome, /aria-label="消息"[^>]*href="\/messages"/)
    assert.doesNotMatch(home, /class="benefits"|class="how-section"|class="closing-banner"/)
    const orderLink = orders.match(/<a[^>]*href="\/orders"[^>]*>/)?.[0]
    assert.ok(orderLink)
    assert.match(orderLink, /aria-current="page"/)
    assert.doesNotMatch(guestOrders, /class="service-form inline-form"/)
    assert.match(ordersWithSlash, /class="page-motion service-main"/)
    assert.match(auth, /class="site-shell auth-shell"/)
    assert.match(auth, /class="surface-card auth-card"/)
    assert.match(auth, /点击完成安全验证/)
    assert.doesNotMatch(auth, /class="captcha-form"/)
    assert.match(auth, /联系我们/)
    assert.match(partners, /选一种合作方式/)
    assert.match(partners, /购买接口即将开放/)
    assert.match(partners, /代理和合伙人有什么不同/)
    assert.match(auth, /<form id="auth-form"/)
    assert.ok(auth.indexOf('auth-verify') < auth.indexOf('auth-submit-button'))
  } finally {
    await server.close()
  }
})
