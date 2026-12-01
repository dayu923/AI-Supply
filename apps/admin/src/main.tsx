import React, { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Operations } from './Operations'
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
  return <div className="admin-cards operations-overview">
    {sections.slice(1).map(section => <NavLink key={section.path} to={'/' + section.path}>
      <Card className="admin-card"><span className="admin-card-icon" aria-hidden="true">{section.icon}</span>
        <h2>{t[section.title]}</h2><p>{t[section.description]}</p>
      </Card>
    </NavLink>)}
  </div>
}

function App() {
  const [locale, setLocale] = useLocale()
  const [accessKey, setAccessKey] = useState('')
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
        <a href="/">← {t.backToStore}</a>
      </div>
    </aside>
    <div className="admin-main">
      <header className="admin-topbar">
        <div><span>DAYU.AI</span><b>/</b><strong>{title}</strong></div>
        <div className="topbar-actions"><LanguageSwitch locale={locale} onChange={setLocale} /></div>
      </header>
      <main className="admin-content"><div key={location.pathname} className="admin-page">
        <div className="page-heading"><span>{t.center} / {title}</span><h1>{title}</h1><p>{description}</p></div>
        <Routes>
          <Route index element={<Dashboard t={t} />} />
          <Route path="products" element={<Operations page="products" chinese={locale === 'zh'} accessKey={accessKey} setAccessKey={setAccessKey} />} />
          <Route path="orders" element={<Operations page="orders" chinese={locale === 'zh'} accessKey={accessKey} setAccessKey={setAccessKey} />} />
          <Route path="settings" element={<Operations page="settings" chinese={locale === 'zh'} accessKey={accessKey} setAccessKey={setAccessKey} />} />
          <Route path="*" element={<p>{t.notFoundDesc}</p>} />
        </Routes>
      </div></main>
    </div>
  </div>
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

createRoot(document.getElementById('root')!).render(<React.StrictMode><QueryClientProvider client={queryClient}><BrowserRouter basename="/admin"><App /></BrowserRouter></QueryClientProvider></React.StrictMode>)
