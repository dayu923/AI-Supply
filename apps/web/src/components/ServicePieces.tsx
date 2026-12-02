import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { Card } from '@dayu/ui'
import { ApiError, type Page } from '../lib/api'
import { useI18n } from '../i18n'
import { ListSkeleton } from './Skeleton'

export function useServiceText() {
    const { locale, service: t } = useI18n()
    return { locale, t }
}

export function Heading({ title, intro }: { title: string; intro?: string }) {
    const { t } = useServiceText()
    return (
        <div className="service-heading">
            <span className="section-kicker">{t.sectionKicker}</span>
            <h1>{title}</h1>
            {intro && <p>{intro}</p>}
        </div>
    )
}

export function Tabs<T extends string>({ items, active, onChange }: { items: { key: T; label: string }[]; active: T; onChange: (key: T) => void }) {
    const { t } = useServiceText()
    return (
        <div className="service-tabs" role="group" aria-label={t.sections}>
            {items.map((item) => (
                <motion.button type="button" key={item.key} aria-pressed={active === item.key} onClick={() => onChange(item.key)} whileTap={{ scale: 0.95 }}>
                    {active === item.key && (
                        <motion.span className="tab-indicator" layoutId="service-tab" transition={{ type: 'spring', stiffness: 430, damping: 40 }} />
                    )}
                    {item.label}
                </motion.button>
            ))}
        </div>
    )
}

export function Result({
    loading,
    error,
    retry,
    children,
    empty = false,
    emptyText,
    list = false
}: {
    loading: boolean
    error: unknown
    retry: () => void
    children: ReactNode
    empty?: boolean
    emptyText?: string
    list?: boolean
}) {
    const { locale, t } = useServiceText()
    if (loading && list) return <ListSkeleton label={t.loading} />
    if (loading)
        return (
            <Card className="result-state">
                <p role="status">{t.loading}</p>
            </Card>
        )
    if (error)
        return (
            <Card className="result-state">
                <p role="alert">{locale === 'zh' && error instanceof ApiError ? error.message : t.error}</p>
                <button className="button-primary" onClick={retry}>
                    {t.retry}
                </button>
                {error instanceof ApiError && (error.code === 401 || /登录|会话过期|sign in|session/i.test(error.message)) && (
                    <Link to="/auth">{t.signIn}</Link>
                )}
            </Card>
        )
    if (empty)
        return (
            <Card className="result-state">
                <p>{emptyText ?? t.empty}</p>
            </Card>
        )
    return <>{children}</>
}

export function PagedList<T>({
    id,
    load,
    renderItem,
    note
}: {
    id: string
    load: (page: number) => Promise<Page<T>>
    renderItem?: (item: T, index: number) => ReactNode
    note?: string
}) {
    const { t } = useServiceText()
    const [page, setPage] = useState(1)
    const query = useQuery({ queryKey: [id, page], queryFn: () => load(page), retry: false, gcTime: 0 })
    return (
        <Result list loading={query.isPending} error={query.error} retry={() => void query.refetch()} empty={page === 1 && query.data?.list.length === 0}>
            <Card className="service-card">
                <div className="result-count">{t.total(query.data?.total ?? 0)}</div>
                {renderItem ? <div className="result-list">{query.data?.list.map(renderItem)}</div> : <p className="muted-note">{note ?? t.readOnlyList}</p>}
                <div className="pagination">
                    <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
                        {t.previous}
                    </button>
                    <span>{page}</span>
                    <button type="button" disabled={page * 10 >= (query.data?.total ?? 0)} onClick={() => setPage(page + 1)}>
                        {t.next}
                    </button>
                </div>
            </Card>
        </Result>
    )
}

export function CountCard({ count, note }: { count: number; note: string }) {
    const { t } = useServiceText()
    return (
        <Card className="service-card count-card">
            <strong className="result-count">{t.total(count)}</strong>
            <p className="muted-note">{note}</p>
        </Card>
    )
}
