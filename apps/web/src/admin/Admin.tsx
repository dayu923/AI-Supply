import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AgentAccounts, AgentPrices } from './Agents'
import { ApiError } from '../lib/api'
import { signInLink } from '../lib/checkout'
import { useSession } from '../lib/session'
import { Settlements } from './Settlements'
import { AnnouncementSettings } from './AnnouncementSettings'
import { Operations } from './Operations'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ArrowUpRight, Megaphone, Package, ReceiptText, Users, Wallet } from 'lucide-react'
import { Brand, LanguageSwitch } from '@dayu/ui'
import { ConfigProvider } from 'antd'
import { useI18n } from '../i18n'
import './styles.css'

const sections = [
    { path: 'products', title: 'products', Icon: Package },
    { path: 'orders', title: 'orders', Icon: ReceiptText },
    { path: 'settings', title: 'settings', Icon: Wallet }
] as const

function App({ agent }: { agent: boolean }) {
    const { locale, setLocale, admin: t } = useI18n()
    const zh = locale === 'zh'
    const products = zh ? '我的商品定价' : 'My product prices'
    const accounts = zh ? '代理管理' : 'Agents'
    const menu = [{ ...sections[0], label: agent ? products : t.products }, ...(agent ? [] : [
        ...sections.slice(1).map((section) => ({ ...section, label: t[section.title] })),
        { path: 'agents', label: accounts, Icon: Users },
        { path: 'settlements', label: zh ? '收益结算' : 'Settlements', Icon: Wallet },
        { path: 'announcement', label: zh ? '公告管理' : 'Announcement', Icon: Megaphone }
    ])]
    useEffect(() => {
        document.title = t.pageTitle
    }, [t])
    const location = useLocation()
    const path = location.pathname.replace(/\/+$/, '') || '/'
    const active = menu.find((section) => path === `/admin/${section.path}`) ?? (path === '/admin' ? menu[0] : undefined)
    const title = active?.label ?? t.notFound
    return (
        <div className="admin-shell">
            <aside className="admin-sidebar">
                <Link className="sidebar-brand" to="/" aria-label={t.backHome}>
                    <Brand />
                </Link>
                <div className="sidebar-label">{t.menu}</div>
                <nav aria-label={t.adminNav}>
                    {menu.map((section) => (
                        <NavLink end key={section.path} to={`/admin/${section.path}`} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}>
                            <section.Icon aria-hidden="true" />
                            {section.label}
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
                            <Route path="products" element={agent ? <AgentPrices chinese={zh} /> : <Operations page="products" chinese={zh} />} />
                            {!agent && <>
                                <Route path="orders" element={<Operations page="orders" chinese={zh} />} />
                                <Route path="settings" element={<Operations page="settings" chinese={zh} />} />
                                <Route path="settlements" element={<Settlements chinese={zh} />} />
                                <Route path="agents" element={<AgentAccounts chinese={zh} />} />
                                <Route path="announcement" element={<AnnouncementSettings chinese={zh} />} />
                            </>}
                            <Route path="*" element={<p>{t.notFoundDesc}</p>} />
                        </Routes>
                    </div>
                </main>
            </div>
        </div>
    )
}

function AdminPanel({ agent }: { agent: boolean }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
    return (
        <QueryClientProvider client={queryClient}>
            <ConfigProvider
                button={{ shape: 'round' }}
                theme={{ token: { colorPrimary: '#0a84ff', borderRadius: 11, controlHeight: 44 }, components: { Button: { controlHeightSM: 36 } } }}
            >
                <App agent={agent} />
            </ConfigProvider>
        </QueryClientProvider>
    )
}

export default function Admin() {
    const session = useSession()
    const { locale } = useI18n()
    const zh = locale === 'zh'
    const location = useLocation()
    if (session.isPending) return <p role="status">{zh ? '正在加载账户…' : 'Loading account…'}</p>
    if (session.error instanceof ApiError && session.error.code === 401) return <Navigate replace to={signInLink(location.pathname)} />
    if (session.isError) return <button className="secondary-button" onClick={() => void session.refetch()}>{zh ? '账户读取失败，重试' : 'Retry loading account'}</button>
    if (session.data?.role !== 'AGENT' && session.data?.role !== 'SUPER_ADMIN')
        return <main className="service-card"><p role="alert">{zh ? '当前账户没有后台管理权限。' : 'This account cannot access administration.'}</p><Link to="/">{zh ? '返回商城' : 'Back to store'}</Link></main>
    return <AdminPanel key={session.data.id + session.data.role} agent={session.data.role === 'AGENT'} />
}
