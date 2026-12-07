import { useEffect, useId, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { Bell, LogOut, ReceiptText, Settings, UserRound } from 'lucide-react'
import { useI18n } from '../i18n'
import { useSignOut, type SessionUser } from '../lib/session'

export function AccountMenu({ user, onOpen }: { user: SessionUser; onOpen: () => void }) {
    const { site: t } = useI18n()
    const [mode, setMode] = useState<'hover' | 'pinned' | null>(null)
    const container = useRef<HTMLDivElement>(null)
    const trigger = useRef<HTMLButtonElement>(null)
    const panelId = useId()
    const logout = useSignOut()
    const open = mode !== null

    useEffect(() => {
        if (!open) return
        function dismissOutside(event: PointerEvent) {
            if (event.target instanceof Node && !container.current?.contains(event.target)) setMode(null)
        }
        function dismissOnEscape(event: KeyboardEvent) {
            if (event.key !== 'Escape') return
            if (container.current?.contains(document.activeElement)) trigger.current?.focus()
            setMode(null)
        }
        document.addEventListener('pointerdown', dismissOutside)
        document.addEventListener('keydown', dismissOnEscape)
        return () => {
            document.removeEventListener('pointerdown', dismissOutside)
            document.removeEventListener('keydown', dismissOnEscape)
        }
    }, [open])

    return (
        <div
            className="header-account"
            ref={container}
            onPointerEnter={(event) => {
                if (event.pointerType !== 'mouse' || mode) return
                onOpen()
                setMode('hover')
            }}
            onPointerLeave={(event) => {
                const focused = document.activeElement
                if (event.pointerType === 'mouse' && mode === 'hover' && (focused === trigger.current || !container.current?.contains(focused))) setMode(null)
            }}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setMode(null)
            }}
        >
            <button
                type="button"
                className="header-avatar"
                ref={trigger}
                aria-label={t.accountMenu}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => {
                    if (mode !== 'pinned') onOpen()
                    setMode(mode === 'pinned' ? null : 'pinned')
                }}
            >
                <UserRound aria-hidden="true" />
            </button>
            <div className="header-account-popover" id={panelId} hidden={!open}>
                <div className="header-account-panel">
                    <p className="header-account-email" title={user.email}>{user.email}</p>
                    <nav aria-label={t.accountMenu}>
                        <NavLink to="/account"><UserRound aria-hidden="true" /> {t.account}</NavLink>
                        <NavLink to="/orders"><ReceiptText aria-hidden="true" /> {t.myOrders}</NavLink>
                        {user.role === 'AGENT' && <NavLink to="/messages"><Bell aria-hidden="true" /> {t.messages}</NavLink>}
                        {(user.role === 'AGENT' || user.role === 'SUPER_ADMIN') && (
                            <NavLink to="/admin"><Settings aria-hidden="true" /> {t.administration}</NavLink>
                        )}
                    </nav>
                    <button type="button" className="header-account-logout" disabled={logout.isPending} onClick={() => logout.mutate()}>
                        <LogOut aria-hidden="true" /> {t.signOut}
                    </button>
                    {logout.isError && <p className="header-account-error" role="alert">{t.signOutFailed}</p>}
                </div>
            </div>
        </div>
    )
}
