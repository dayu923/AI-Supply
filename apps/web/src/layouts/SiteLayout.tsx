import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Handshake, Menu, MessageCircle, X } from 'lucide-react'
import { Brand, LanguageSwitch } from '@dayu/ui'
import { useSession } from '../lib/session'
import { useI18n } from '../i18n'
import { PageLoading } from '../components/PageLoading'
import { AccountMenu } from './AccountMenu'
import { Announcement } from '../components/Announcement'

function scrollToAnchor(hash: string) {
    document.getElementById(hash.slice(1))?.scrollIntoView()
}

export function SiteHeader() {
    const { locale, setLocale, site: t } = useI18n()
    const location = useLocation()
    const [open, setOpen] = useState(false)
    const menuButton = useRef<HTMLButtonElement>(null)
    const reduceMotion = useReducedMotion()
    const session = useSession()
    const links = [
        { to: '/', label: t.home, end: true },
        { to: '/catalog', label: t.explore, end: true },
        { to: '/partners', label: t.partners },
        { to: '/help', label: t.helpCenter }
    ]
    useEffect(() => {
        if (!open) return
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpen(false)
                menuButton.current?.focus()
            }
        }
        document.addEventListener('keydown', closeOnEscape)
        return () => document.removeEventListener('keydown', closeOnEscape)
    }, [open])
    useEffect(() => {
        setOpen(false)
    }, [location.key])

    return (
        <header className="site-header">
            <Link className="brand-link" to="/" aria-label={`DAYU.AI ${t.home}`}>
                <Brand />
            </Link>
            <nav aria-label={t.nav} className="top-nav">
                <NavLink to="/" end className="nav-link">
                    {t.home}
                </NavLink>
                <NavLink to="/catalog" end className="nav-link">
                    {t.explore}
                </NavLink>
                <NavLink to="/partners" className="nav-link nav-feature nav-feature-gold">
                    <Handshake aria-hidden="true" />
                    {t.partners}
                </NavLink>
                <NavLink to="/help" className="nav-link">
                    {t.helpCenter}
                </NavLink>
            </nav>
            <div className="header-actions">
                {session.isSuccess ? (
                    <AccountMenu key={location.key + session.data.id} user={session.data} onOpen={() => setOpen(false)} />
                ) : (
                    <Link className="header-text-link header-cta" to="/auth">{t.signIn}</Link>
                )}
                <LanguageSwitch locale={locale} onChange={setLocale} />
                <button
                    ref={menuButton}
                    className="mobile-menu-button"
                    type="button"
                    aria-label={open ? t.closeMenu : t.menu}
                    aria-controls="mobile-site-nav"
                    aria-expanded={open}
                    onClick={() => setOpen((value) => !value)}
                >
                    {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
                </button>
            </div>
            <AnimatePresence>
                {open && (
                    <motion.nav
                        id="mobile-site-nav"
                        className="mobile-menu"
                        aria-label={t.nav}
                        initial={reduceMotion ? false : { opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }}
                    >
                        {links.map((link) => (
                            <NavLink key={link.to} to={link.to} end={link.end} onClick={() => setOpen(false)}>
                                {link.label}
                            </NavLink>
                        ))}
                        {!session.isSuccess && (
                            <Link to="/auth" onClick={() => setOpen(false)}>
                                {t.signIn}
                            </Link>
                        )}
                    </motion.nav>
                )}
            </AnimatePresence>
        </header>
    )
}

export function SiteLayout() {
    const { site: t, service } = useI18n()
    const location = useLocation()
    const outlet = useOutlet()
    const reduceMotion = useReducedMotion()
    const path = location.pathname.replace(/\/+$/, '') || '/'
    const isAuth = path === '/auth'
    const help = path === '/help' || path.startsWith('/help/')
    const catalog = path === '/catalog'
    const orders = path === '/orders' || path.startsWith('/orders/')
    const home = !catalog && !help && !orders && !['/messages', '/account', '/auth', '/partners'].includes(path) && !path.startsWith('/product/')

    useEffect(() => {
        document.title = home
            ? t.pageTitle
            : `DAYU.AI · ${catalog ? t.catalogFirst : help ? t.helpCenter : orders ? t.myOrders : path === '/messages' ? t.messages : path === '/account' ? t.account : path === '/partners' ? t.partners : path === '/auth' ? t.signIn : service.productTitle}`
        document.querySelector('meta[name="description"]')?.setAttribute('content', t.description)
    }, [home, help, catalog, orders, path, service, t])

    useLayoutEffect(() => {
        if (location.hash) scrollToAnchor(location.hash)
        else window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    }, [location.key, location.hash])

    return (
        <div className={`site-shell${isAuth ? ' auth-shell' : ''}`}>
            <SiteHeader />
            <Announcement />
            <main id={home ? 'top' : undefined}>
                <motion.div
                    key={location.pathname}
                    className={`page-motion ${home || catalog ? 'home-main' : path === '/partners' ? 'partner-main' : 'service-main'}`}
                    initial={reduceMotion ? false : { opacity: 0.7, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }}
                    onAnimationComplete={() => { if (location.hash) scrollToAnchor(location.hash) }}
                >
                    <Suspense fallback={<PageLoading label={service.loading} />}>{outlet}</Suspense>
                </motion.div>
            </main>
            <footer id="footer">
                <div className="footer-top">
                    <div className="footer-brand">
                        <Brand />
                        <p>{t.footerText}</p>
                    </div>
                    <div className="footer-links">
                        <strong>{t.quickLinks}</strong>
                        <Link to="/">{t.home}</Link>
                        <Link to="/catalog">{t.explore}</Link>
                        <Link to="/partners">{t.partners}</Link>
                        <Link to="/help">{t.helpCenter}</Link>
                    </div>
                    <div className="footer-contact">
                        <strong>{t.contactUs}</strong>
                        <span>
                            <MessageCircle aria-hidden="true" />
                            {t.contactLink}
                        </span>
                    </div>
                </div>
                <div className="footer-bottom">
                    <span>© {new Date().getFullYear()} DAYU.AI</span>
                    <span>{t.footerTag}</span>
                </div>
            </footer>
        </div>
    )
}
