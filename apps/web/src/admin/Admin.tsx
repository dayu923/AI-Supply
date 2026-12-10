import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider, QueryErrorResetBoundary, useSuspenseQuery } from '@tanstack/react-query'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { LayoutDashboard, Package, ReceiptText, Users, X } from 'lucide-react'
import { Brand, LanguageSwitch } from '@dayu/ui'
import { App as AntApp, Button, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { useI18n } from '../i18n'
import { ApiError, request } from '../lib/api'
import { sessionQuery } from '../lib/session'
import { PageLoading } from '../components/PageLoading'
import './styles.css'

const pages = {
    dashboard: { Component: lazy(() => import('./Dashboard')), Icon: LayoutDashboard },
    products: { Component: lazy(() => import('./Products')), Icon: Package },
    orders: { Component: lazy(() => import('./Operations')), Icon: ReceiptText },
    agents: { Component: lazy(() => import('./Agents').then(module => ({ default: module.AgentAccounts }))), Icon: Users },
    'agent-prices': { Component: lazy(() => import('./Agents').then(module => ({ default: module.AgentPrices }))), Icon: Package }
}

type Access = {
    role: string
    defaultPath: string | null
    routes: { id: keyof typeof pages; path: string; permission: string; label: { zh: string; en: string } }[]
    permissions: string[]
    redirects: { path: string; section: string }[]
}

class SectionBoundary extends Component<{ children: ReactNode; reset: () => void; chinese: boolean }> {
    state: { failed: boolean; error?: unknown } = { failed: false }

    static getDerivedStateFromError(error: unknown) { return { failed: true, error } }

    render() {
        if (!this.state.failed) return this.props.children
        if (this.state.error instanceof ApiError && this.state.error.code === 401) throw this.state.error
        const { chinese, reset } = this.props
        return <section className="surface-card service-card" role="alert">
            <p>{chinese ? '此页面加载失败。' : 'Could not load this section.'}</p>
            <Button onClick={() => { reset(); this.setState({ failed: false, error: undefined }) }}>
                {chinese ? '重试' : 'Retry'}
            </Button>
        </section>
    }
}

function App({ access }: { access: Access }) {
    const { locale, setLocale, admin: t } = useI18n()
    const zh = locale === 'zh'
    const menu = access.routes.filter(route => Object.hasOwn(pages, route.id) && /^[a-z-]+$/.test(route.path) &&
        access.permissions.includes(route.permission))
    const defaultRoute = menu.find(route => route.path === access.defaultPath)
    const DefaultPage = defaultRoute && pages[defaultRoute.id].Component
    const dashboard = menu.find(route => route.id === 'dashboard')
    useEffect(() => {
        document.title = t.pageTitle
    }, [t])
    const location = useLocation()
    const path = location.pathname.replace(/\/+$/, '')
    const active = menu.find(route => path === '/admin/' + route.path) ?? (path === '/admin' ? defaultRoute : undefined)
    const title = active?.label[locale] ?? t.notFound
    const pageProps = { chinese: zh, permissions: access.permissions }
    return (
        <div className="admin-shell">
            <aside className="admin-sidebar">
                <Link className="sidebar-brand" to="/" aria-label={t.backHome}><Brand /></Link>
                <nav aria-label={t.adminNav}>
                    {menu.map(route => {
                        const { Icon } = pages[route.id]
                        const current = active === route
                        return <NavLink end key={route.id} to={'/admin/' + route.path}
                            className={current ? 'side-link active' : 'side-link'} aria-current={current ? 'page' : undefined}>
                            <Icon aria-hidden="true" />{route.label[locale]}
                        </NavLink>
                    })}
                </nav>
                <div className="sidebar-bottom"><Link to="/">← {t.backToStore}</Link></div>
            </aside>
            <div className="admin-main">
                <header className="admin-topbar">
                    <div><span>DAYU.AI</span><b>/</b><h1>{title}</h1></div>
                    <div className="topbar-actions"><LanguageSwitch locale={locale} onChange={setLocale} /></div>
                </header>
                <main className="admin-content">
                    <div key={location.pathname} className="admin-page">
                        <QueryErrorResetBoundary>{({ reset }) => <SectionBoundary reset={reset} chinese={zh}>
                            <Suspense fallback={<PageLoading label={zh ? '正在加载页面…' : 'Loading section…'} />}>
                                <Routes>
                                    <Route index element={DefaultPage ? <DefaultPage {...pageProps} /> : <p>{t.notFoundDesc}</p>} />
                                    {menu.map(route => {
                                        const { Component: Page } = pages[route.id]
                                        return <Route key={route.id} path={route.path} element={<Page {...pageProps} />} />
                                    })}
                                    {dashboard && access.redirects.filter(route => /^[a-z-]+$/.test(route.path) && /^[a-z-]+$/.test(route.section))
                                        .map(route => <Route key={route.path} path={route.path} element={
                                            <Navigate replace to={'/admin/' + dashboard.path + '#' + route.section} />
                                        } />)}
                                    <Route path="*" element={<p>{t.notFoundDesc}</p>} />
                                </Routes>
                            </Suspense>
                        </SectionBoundary>}</QueryErrorResetBoundary>
                    </div>
                </main>
            </div>
        </div>
    )
}

function AdminPanel({ access }: { access: Access }) {
    const { locale } = useI18n()
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
    return (
        <QueryClientProvider client={queryClient}>
            <ConfigProvider
                locale={locale === 'zh' ? zhCN : undefined}
                button={{ shape: 'round' }}
                modal={{
                    closeIcon: <X size={18} aria-hidden="true" />,
                    classNames: { container: 'glass-dialog-panel', header: 'glass-dialog-header', mask: 'glass-dialog-mask', close: 'glass-dialog-close' }
                }}
                table={{ styles: { header: { cell: { borderBottom: 0 } } } }}
                theme={{
                    token: { colorPrimary: '#0a84ff', borderRadius: 11, controlHeight: 44 },
                    components: { Button: { controlHeightSM: 36 }, Table: { headerSplitColor: 'transparent' } }
                }}
            >
                <AntApp><App access={access} /></AntApp>
            </ConfigProvider>
        </QueryClientProvider>
    )
}

export default function Admin() {
    const session = useSuspenseQuery(sessionQuery)
    const access = useSuspenseQuery({
        queryKey: ['admin-access', session.data.id, session.data.role],
        queryFn: () => request<Access>('/admin/access'),
        retry: false
    })
    const { locale } = useI18n()
    const zh = locale === 'zh'
    if (session.error && !session.isFetching) throw session.error
    if (access.error && !access.isFetching) throw access.error
    if (access.data.routes.length === 0) return <main className="service-card">
        <p role="alert">{zh ? '当前账户没有后台管理权限。' : 'This account cannot access administration.'}</p>
        <Link to="/">{zh ? '返回商城' : 'Back to store'}</Link>
    </main>
    return <AdminPanel key={session.data.id + access.data.role} access={access.data} />
}
