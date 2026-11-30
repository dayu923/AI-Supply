import React, { lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'framer-motion'
import { Home } from './pages/Home'
import { SiteLayout } from './SiteLayout'
import './styles.css'
import './service.css'

const Orders = lazy(() => import('./pages/Orders').then(module => ({ default: module.Orders })))
const Messages = lazy(() => import('./pages/Messages').then(module => ({ default: module.Messages })))
const Account = lazy(() => import('./pages/Account').then(module => ({ default: module.Account })))
const Product = lazy(() => import('./pages/Product').then(module => ({ default: module.Product })))
const Auth = lazy(() => import('./pages/Auth').then(module => ({ default: module.Auth })))
const Partners = lazy(() => import('./pages/Partners').then(module => ({ default: module.Partners })))
const HelpCenter = lazy(() => import('./pages/HelpCenter').then(module => ({ default: module.HelpCenter })))

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1 } } })

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <Routes>
            <Route element={<SiteLayout />}>
              <Route path="/" element={<Home />} />
              <Route path="/product/:categoryId/:itemId" element={<Product />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/orders" element={<Orders />} />
              <Route path="/messages" element={<Messages />} />
              <Route path="/account" element={<Account />} />
              <Route path="/partners" element={<Partners />} />
              <Route path="/help/:articleId?" element={<HelpCenter />} />
              <Route path="*" element={<Home />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </MotionConfig>
    </QueryClientProvider>
  </React.StrictMode>,
)
