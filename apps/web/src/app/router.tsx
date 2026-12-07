import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Home } from '../pages/Home'
import { Catalog } from '../pages/Catalog'
import { Product } from '../pages/Product'
import { SiteLayout } from '../layouts/SiteLayout'

const Admin = lazy(() => import('../admin/Admin'))
const Orders = lazy(() => import('../pages/Orders').then((module) => ({ default: module.Orders })))
const OrderDetails = lazy(() => import('../pages/Orders').then((module) => ({ default: module.OrderDetails })))
const Messages = lazy(() => import('../pages/Messages').then((module) => ({ default: module.Messages })))
const Account = lazy(() => import('../pages/Account').then((module) => ({ default: module.Account })))
const Auth = lazy(() => import('../pages/Auth').then((module) => ({ default: module.Auth })))
const Partners = lazy(() => import('../pages/Partners').then((module) => ({ default: module.Partners })))
const HelpCenter = lazy(() => import('../pages/HelpCenter').then((module) => ({ default: module.HelpCenter })))

export function AppRouter() {
    return (
        <BrowserRouter useTransitions={false}>
            <Routes>
                <Route
                    path="/admin/*"
                    element={
                        <Suspense fallback={null}>
                            <Admin />
                        </Suspense>
                    }
                />
                <Route element={<SiteLayout />}>
                    <Route path="/" element={<Home />} />
                    <Route path="/catalog" element={<Catalog />} />
                    <Route path="/product/:categoryId/:itemId" element={<Product />} />
                    <Route path="/auth" element={<Auth />} />
                    <Route path="/orders" element={<Orders />} />
                    <Route path="/orders/:orderId" element={<OrderDetails />} />
                    <Route path="/messages" element={<Messages />} />
                    <Route path="/account" element={<Account />} />
                    <Route path="/partners" element={<Partners />} />
                    <Route path="/help/:articleId?" element={<HelpCenter />} />
                    <Route path="*" element={<Home />} />
                </Route>
            </Routes>
        </BrowserRouter>
    )
}
