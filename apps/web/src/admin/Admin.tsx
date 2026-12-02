import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Operations } from './Operations'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ArrowUpRight, Package, ReceiptText, Wallet } from 'lucide-react'
import { Brand, LanguageSwitch } from '@dayu/ui'
import { ConfigProvider } from 'antd'
import { useI18n } from '../i18n'
import './styles.css'

const sections = [
    { path: 'products', title: 'products', Icon: Package },
    { path: 'orders', title: 'orders', Icon: ReceiptText },
    { path: 'settings', title: 'settings', Icon: Wallet }
] as const

function App() {
    const { locale, setLocale, admin: t } = useI18n()
    const [accessKey, setAccessKey] = useState('')
    useEffect(() => {
        document.title = t.pageTitle
    }, [t])
    const location = useLocation()
    const path = location.pathname.replace(/\/+$/, '') || '/'
    const active = sections.find((section) => path === `/admin/${section.path}`) ?? (path === '/admin' ? sections[0] : undefined)
    const title = active ? t[active.title] : t.notFound
    return (
        <div className="admin-shell">
            <aside className="admin-sidebar">
                <Link className="sidebar-brand" to="/" aria-label={t.backHome}>
                    <Brand />
                </Link>
                <div className="sidebar-label">{t.menu}</div>
                <nav aria-label={t.adminNav}>
                    {sections.map((section) => (
                        <NavLink end key={section.path} to={`/admin/${section.path}`} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}>
                            <section.Icon aria-hidden="true" />
                            {t[section.title]}
                            <ArrowUpRight aria-hidden="true" className="side-link-arrow" />
                        </NavLink>
                    ))}
                </nav>
                <div className="sidebar-bottom">
                    <Link to="/">← {t.backToStore}</Link>
                </div>
            </aside>
            <div className="admin-main">
                <header className="admin-topbar">
                    <div>
                        <span>DAYU.AI</span>
                        <b>/</b>
                        <h1>{title}</h1>
                    </div>
                    <div className="topbar-actions">
                        <LanguageSwitch locale={locale} onChange={setLocale} />
                    </div>
                </header>
                <main className="admin-content">
                    <div key={location.pathname} className="admin-page">
                        <Routes>
                            <Route index element={<Navigate replace to="/admin/products" />} />
                            <Route
                                path="products"
                                element={<Operations page="products" chinese={locale === 'zh'} accessKey={accessKey} setAccessKey={setAccessKey} />}
                            />
                            <Route
                                path="orders"
                                element={<Operations page="orders" chinese={locale === 'zh'} accessKey={accessKey} setAccessKey={setAccessKey} />}
                            />
                            <Route
                                path="settings"
                                element={<Operations page="settings" chinese={locale === 'zh'} accessKey={accessKey} setAccessKey={setAccessKey} />}
                            />
                            <Route path="*" element={<p>{t.notFoundDesc}</p>} />
                        </Routes>
                    </div>
                </main>
            </div>
        </div>
    )
}

export default function Admin() {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
    return (
        <QueryClientProvider client={queryClient}>
            <ConfigProvider theme={{ token: { colorPrimary: '#0a84ff', borderRadius: 11 } }}>
                <App />
            </ConfigProvider>
        </QueryClientProvider>
    )
}
