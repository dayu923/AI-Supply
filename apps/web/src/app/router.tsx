import { Component, lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { PageLoading } from '../components/PageLoading'
import { useI18n } from '../i18n'
import { ApiError } from '../lib/api'
import { signInLink } from '../lib/checkout'

function AdminLoading() {
    const { locale } = useI18n()
    return <PageLoading screen label={locale === 'zh' ? '正在打开后台管理' : 'Opening administration'} />
}

function StoreLoading() {
    const { locale } = useI18n()
    return <PageLoading screen label={locale === 'zh' ? '正在打开商城' : 'Opening store'} />
}

function AdminLoadError({ error }: { error: unknown }) {
    const { locale } = useI18n()
    const location = useLocation()
    const zh = locale === 'zh'
    if (error instanceof ApiError && error.code === 401) return <Navigate replace to={signInLink(location.pathname)} />
    return <main className="admin-start"><section className="surface-card service-card" role="alert">
        <p>{zh ? '后台加载失败，请刷新后重试。' : 'Administration could not load. Reload to try again.'}</p>
        <div className="button-pair">
            <button type="button" className="button-primary" onClick={() => window.location.reload()}>{zh ? '刷新后台' : 'Reload'}</button>
            <Link className="secondary-button" to="/">{zh ? '返回商城' : 'Back to store'}</Link>
        </div>
    </section></main>
}

class AdminBoundary extends Component<{ children: ReactNode }> {
    state: { failed: boolean; error?: unknown } = { failed: false }
    static getDerivedStateFromError(error: unknown) { return { failed: true, error } }
    render() { return this.state.failed ? <AdminLoadError error={this.state.error} /> : this.props.children }
}

const SiteLayout = lazy(() => import('../layouts/SiteLayout').then(module => ({ default: module.SiteLayout })))
const Home = lazy(() => import('../pages/Home').then(module => ({ default: module.Home })))
const Catalog = lazy(() => import('../pages/Catalog').then(module => ({ default: module.Catalog })))
const Product = lazy(() => import('../pages/Product').then(module => ({ default: module.Product })))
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
                        <AdminBoundary><Suspense fallback={<AdminLoading />}>
                            <Admin />
                        </Suspense></AdminBoundary>
                    }
                />
                <Route element={<Suspense fallback={<StoreLoading />}><SiteLayout /></Suspense>}>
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
