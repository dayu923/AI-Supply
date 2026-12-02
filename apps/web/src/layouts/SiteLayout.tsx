import { Suspense, useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Handshake, Menu, MessageCircle, X } from 'lucide-react'
import { Brand, LanguageSwitch } from '@dayu/ui'
import { useSession } from '../lib/session'
import { useI18n } from '../i18n'
import { ListSkeleton } from '../components/Skeleton'

function scrollToLocation(hash: string) {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
    else window.scrollTo(0, 0)
}

export function SiteHeader() {
    const { locale, setLocale, site: t } = useI18n()
    const location = useLocation()
    const [open, setOpen] = useState(false)
    const session = useSession()
    const links = [
        { to: '/', label: t.home, end: true },
        { to: '/#catalog', label: t.explore, end: true },
        { to: '/partners', label: t.partners },
        { to: '/help', label: t.helpCenter },
        { to: '/account', label: t.account },
        ...(session.isSuccess && !session.isError ? [{ to: '/orders', label: t.orders }] : [])
    ]
    useEffect(() => {
        if (!open) return
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false)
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
                <Link to="/#catalog" className="nav-link">
                    {t.explore}
                </Link>
                <NavLink to="/partners" className="nav-link nav-feature nav-feature-gold">
                    <Handshake aria-hidden="true" />
                    {t.partners}
                </NavLink>
                <NavLink to="/help" className="nav-link">
                    {t.helpCenter}
                </NavLink>
            </nav>
            <div className="header-actions">
                {session.isSuccess && !session.isError && (
                    <NavLink to="/orders" className="header-text-link">
                        {t.orders}
                    </NavLink>
                )}
                <Link className="header-text-link header-cta" to={session.isSuccess ? '/account' : '/auth'}>
                    {session.isSuccess ? t.account : t.signIn}
                </Link>
                <LanguageSwitch locale={locale} onChange={setLocale} />
                <button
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
                        initial={{ opacity: 0, y: -10, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -8, scale: 0.98 }}
                        transition={{ duration: 0.18 }}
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
    const path = location.pathname.replace(/\/+$/, '') || '/'
    const isAuth = path === '/auth'
    const help = path === '/help' || path.startsWith('/help/')
    const home = !help && !['/orders', '/messages', '/account', '/auth', '/partners'].includes(path) && !path.startsWith('/product/')

    useEffect(() => {
        document.title = home
            ? t.pageTitle
            : `DAYU.AI · ${help ? t.helpCenter : path === '/orders' ? t.orders : path === '/messages' ? t.messages : path === '/account' ? t.account : path === '/partners' ? t.partners : path === '/auth' ? t.signIn : service.productTitle}`
        document.querySelector('meta[name="description"]')?.setAttribute('content', t.description)
    }, [home, help, path, service, t])

    useEffect(() => {
        scrollToLocation(location.hash)
    }, [location.key, location.hash])

    function afterEnter(phase: string) {
        if (phase === 'visible') scrollToLocation(location.hash)
    }

    return (
        <div className={`site-shell${isAuth ? ' auth-shell' : ''}`}>
            <SiteHeader />
            <main id={home ? 'top' : undefined}>
                <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                        key={location.pathname}
                        className={`page-motion ${home ? 'home-main' : path === '/partners' ? 'partner-main' : 'service-main'}`}
                        variants={{ hidden: { opacity: 0, y: 14 }, visible: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 } }}
                        initial="hidden"
                        animate="visible"
                        exit="exit"
                        transition={{ duration: 0.22, ease: 'easeOut' }}
                        onAnimationComplete={afterEnter}
                    >
                        <Suspense fallback={<ListSkeleton label={service.loading} />}>{outlet}</Suspense>
                    </motion.div>
                </AnimatePresence>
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
                        <Link to="/#catalog">{t.explore}</Link>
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
