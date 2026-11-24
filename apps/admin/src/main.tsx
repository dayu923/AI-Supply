import React, { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { Brand, Card, LanguageSwitch, useLocale } from '@dayu/ui'
import { en, zh } from './copy'
import './styles.css'

const sections = [
  { path: '', title: 'dashboard', icon: '◫', description: 'dashboardDesc' },
  { path: 'products', title: 'products', icon: '◇', description: 'productsDesc' },
  { path: 'orders', title: 'orders', icon: '▤', description: 'ordersDesc' },
  { path: 'settings', title: 'settings', icon: '⚙', description: 'settingsDesc' },
] as const

function Dashboard({ t }: { t: typeof zh }) {
  return <>
    <div className="admin-intro"><div><span className="admin-kicker">{t.welcome}</span><h2>{t.introTitle}</h2><p>{t.introBody}</p></div><span className="intro-illustration" aria-hidden="true">✦</span></div>
    <div className="admin-section-heading"><div><span>{t.plan}</span><h3>{t.next}</h3></div><span>{t.apiPending}</span></div>
    <div className="admin-cards"><Card className="admin-card"><span className="admin-card-icon">◇</span><h4>{t.cardProducts}</h4><p>{t.cardProductsBody}</p><span className="pending">{t.pending} <b>↗</b></span></Card><Card className="admin-card"><span className="admin-card-icon">▤</span><h4>{t.cardOrders}</h4><p>{t.cardOrdersBody}</p><span className="pending">{t.pending} <b>↗</b></span></Card><Card className="admin-card"><span className="admin-card-icon">⚙</span><h4>{t.cardSettings}</h4><p>{t.cardSettingsBody}</p><span className="pending">{t.pending} <b>↗</b></span></Card></div>
  </>
}

function PendingPage({ title, description, t }: { title: string; description: string; t: typeof zh }) {
  return <Card className="pending-page"><span className="pending-page-symbol">✧</span><h2>{title}</h2><p>{description}{t.pendingSuffix}</p><span className="pending-pill">{t.pendingPill}</span></Card>
}

function App() {
  const [locale, setLocale] = useLocale()
  const t = locale === 'zh' ? zh : en
  useEffect(() => { document.title = t.pageTitle }, [t])
  const location = useLocation()
  const path = location.pathname.replace(/\/+$/, '') || '/'
  const active = sections.find(section => section.path && path.endsWith(`/${section.path}`)) ?? (path === '/' || path === '/admin' ? sections[0] : undefined)
  const title = active ? t[active.title] : t.notFound
  const description = active ? t[active.description] : t.notFoundDesc
  return <div className="admin-shell">
    <aside className="admin-sidebar">
      <a className="sidebar-brand" href="/" aria-label={t.backHome}><Brand /></a>
      <div className="sidebar-label">{t.menu}</div>
      <nav aria-label={t.adminNav}>
        {sections.map(section => <NavLink end key={section.path} to={section.path ? `/${section.path}` : '/'} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}>
          <span aria-hidden="true">{section.icon}</span>{t[section.title]}<b>↗</b>
        </NavLink>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-note"><span>✦</span><strong>{t.building}</strong><small>{t.buildingDetail}</small></div>
        <a href="/">← {t.backToStore}</a>
      </div>
    </aside>
    <div className="admin-main">
      <header className="admin-topbar">
        <div><span>DAYU.AI</span><b>/</b><strong>{title}</strong></div>
        <div className="topbar-actions"><LanguageSwitch locale={locale} onChange={setLocale} /><span className="environment-badge"><i /> {t.preview}</span></div>
      </header>
      <main className="admin-content"><div key={location.pathname} className="admin-page">
        <div className="page-heading"><span>{t.center} / {title}</span><h1>{title}</h1><p>{description}</p></div>
        <div className="admin-alert" role="status"><span>ⓘ</span><p>{t.apiAlert}</p></div>
        <Routes>
          <Route index element={<Dashboard t={t} />} />
          <Route path="products" element={<PendingPage t={t} title={t.products} description={t.productsPending} />} />
          <Route path="orders" element={<PendingPage t={t} title={t.orders} description={t.ordersPending} />} />
          <Route path="settings" element={<PendingPage t={t} title={t.settings} description={t.settingsPending} />} />
          <Route path="*" element={<PendingPage t={t} title={t.notFound} description={t.notFoundDesc} />} />
        </Routes>
      </div></main>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter basename="/admin"><App /></BrowserRouter></React.StrictMode>)
