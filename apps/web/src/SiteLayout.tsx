import { Suspense, useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Bell, Handshake, Menu, MessageCircle, X } from 'lucide-react'
import { Brand, LanguageSwitch, useLocale, type Locale } from '@dayu/ui'
import { useSession } from './session'
import { en, zh } from './copy'
import { en as serviceEn, zh as serviceZh } from './serviceCopy'

export function SiteHeader({ locale, onChange }: { locale: Locale; onChange: (locale: Locale) => void }) {
  const t = locale === 'zh' ? zh : en
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const session = useSession()
  const links = [
    { to: '/', label: t.home, end: true },
    { to: '/#catalog', label: t.explore, end: true },
    { to: '/partners', label: t.partners },
    { to: '/account', label: t.account },
    ...(session.isSuccess && !session.isError ? [{ to: '/orders', label: t.orders }] : []),
  ]
  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [open])
  useEffect(() => { setOpen(false) }, [location.key])

  return <header className="site-header">
    <Link className="brand-link" to="/" aria-label={`DAYU.AI ${t.home}`}><Brand /></Link>
    <nav aria-label={t.nav} className="top-nav">
      <NavLink to="/" end className="nav-link">{t.home}</NavLink>
      <Link to="/#catalog" className="nav-link">{t.explore}</Link>
      <NavLink to="/partners" className="nav-link nav-feature nav-feature-gold"><Handshake aria-hidden="true" />{t.partners}</NavLink>
    </nav>
    <div className="header-actions">
      {session.isSuccess && !session.isError && <NavLink to="/orders" className="header-text-link">{t.orders}</NavLink>}
      <Link className="header-text-link header-cta" to="/auth">{t.signIn}</Link>
      {session.isSuccess && !session.isError && <NavLink to="/messages" className="header-icon-link" aria-label={t.messages} title={t.messages}><Bell aria-hidden="true" /></NavLink>}
      <LanguageSwitch locale={locale} onChange={onChange} />
      <button className="mobile-menu-button" type="button" aria-label={open ? t.closeMenu : t.menu} aria-controls="mobile-site-nav" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}</button>
    </div>
    <AnimatePresence>
      {open && <motion.nav id="mobile-site-nav" className="mobile-menu" aria-label={t.nav} initial={{ opacity: 0, y: -10, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: .98 }} transition={{ duration: .18 }}>
        {links.map(link => <NavLink key={link.to} to={link.to} end={link.end} onClick={() => setOpen(false)}>{link.label}</NavLink>)}
        <Link to="/auth" onClick={() => setOpen(false)}>{t.signIn}</Link>
      </motion.nav>}
    </AnimatePresence>
  </header>
}

export function SiteLayout() {
  const [locale, setLocale] = useLocale()
  const t = locale === 'zh' ? zh : en
  const location = useLocation()
  const outlet = useOutlet({ locale })
  const path = location.pathname.replace(/\/+$/, '') || '/'
  const isAuth = path === '/auth'
  const home = !['/orders', '/messages', '/account', '/auth', '/partners'].includes(path) && !path.startsWith('/product/')

  useEffect(() => {
    document.title = home ? t.pageTitle : `DAYU.AI · ${path === '/orders' ? t.orders : path === '/messages' ? t.messages : path === '/account' ? t.account : path === '/partners' ? t.partners : path === '/auth' ? t.signIn : (locale === 'zh' ? serviceZh : serviceEn).productTitle}`
    document.querySelector('meta[name="description"]')?.setAttribute('content', t.description)
  }, [home, path, locale, t])

  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [location.key, location.hash])

  function afterEnter(phase: string) {
    if (phase !== 'visible') return
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
    else window.scrollTo(0, 0)
  }

  return <div className={`site-shell${isAuth ? ' auth-shell' : ''}`}>
    <SiteHeader locale={locale} onChange={setLocale} />
    <main id={home ? 'top' : undefined}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={location.pathname} className={`page-motion ${home ? 'home-main' : path === '/partners' ? 'partner-main' : 'service-main'}`} variants={{ hidden: { opacity: 0, y: 14 }, visible: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 } }} initial="hidden" animate="visible" exit="exit" transition={{ duration: .22, ease: 'easeOut' }} onAnimationComplete={afterEnter}>
          <Suspense fallback={<div className="route-loading" role="status">{(locale === 'zh' ? serviceZh : serviceEn).loading}</div>}>{outlet}</Suspense>
        </motion.div>
      </AnimatePresence>
    </main>
    <footer id="footer"><div className="footer-top"><div className="footer-brand"><Brand /><p>{t.footerText}</p></div><div className="footer-links"><strong>{t.quickLinks}</strong><Link to="/">{t.home}</Link><Link to="/#catalog">{t.explore}</Link><Link to="/partners">{t.partners}</Link></div><div className="footer-contact"><strong>{t.contactUs}</strong><span><MessageCircle aria-hidden="true" />{t.contactLink}</span></div></div><div className="footer-bottom"><span>© {new Date().getFullYear()} DAYU.AI</span><span>{t.footerTag}</span></div></footer>
  </div>
}
