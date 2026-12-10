import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Checkbox } from 'antd'
import { Heading, useServiceText } from '../components/ServicePieces'
import { ApiError, request } from '../lib/api'
import { signInLink } from '../lib/checkout'
import { useSession } from '../lib/session'

type Notice = {
    id: string
    productId: number | null
    productName: string
    oldPrice: string
    newPrice: string
    currency: string
    createdAt: string
    readAt: string | null
}

export function Messages() {
    const session = useSession()
    const { locale } = useServiceText()
    const tr = (zh: string, en: string) => locale === 'zh' ? zh : en
    const [unread, setUnread] = useState(false)
    const [cursors, setCursors] = useState<string[]>([])
    const client = useQueryClient()
    const cursor = cursors.at(-1)
    const params = new URLSearchParams({ unread: unread ? '1' : '0', ...(cursor ? { cursor } : {}) })
    const notices = useQuery({
        queryKey: ['price-notifications', session.data?.id, unread, cursor],
        enabled: session.isSuccess && session.data.role === 'AGENT',
        queryFn: () => request<{ list: Notice[]; unreadCount: number; nextCursor: string | null }>('/agent/notifications?' + params),
        staleTime: 0
    })
    const read = useMutation({
        mutationFn: (id: string) => request('/agent/notifications/' + encodeURIComponent(id) + '/read', {}),
        onSuccess: () => Promise.all([
            client.invalidateQueries({ queryKey: ['price-notifications', session.data?.id] }),
            client.invalidateQueries({ queryKey: ['account-overview', session.data?.id] })
        ])
    })

    return <>
        <Heading title={tr('价格通知', 'Price notices')} />
        {session.isPending && <p role="status">{tr('正在加载账户…', 'Loading account…')}</p>}
        {session.isError && (session.error instanceof ApiError && session.error.code === 401
            ? <Link to={signInLink('/messages')}>{tr('登录查看通知', 'Sign in to view notices')}</Link>
            : <button className="secondary-button" onClick={() => void session.refetch()}>{tr('重新读取账户', 'Retry loading account')}</button>)}
        {session.isSuccess && session.data.role !== 'AGENT' && <p>{tr('价格通知面向已启用的代理。', 'Price notices are available to active agents.')}</p>}
        {session.isSuccess && session.data.role === 'AGENT' && <section className="surface-card service-card">
            <Link to="/admin/products">{tr('我的商品定价', 'My product prices')}</Link>
            <Checkbox checked={unread} onChange={event => { setUnread(event.target.checked); setCursors([]) }}>{tr('仅显示未读', 'Unread only')}</Checkbox>
            {notices.isPending && <p role="status">{tr('正在加载通知…', 'Loading notices…')}</p>}
            {notices.isError && <button className="secondary-button" onClick={() => void notices.refetch()}>{tr('通知读取失败，重试', 'Retry loading notices')}</button>}
            {read.isError && <p role="alert">{tr('标记失败，请重试。', 'Could not mark as read. Try again.')}</p>}
            {notices.data && <>
                <p>{tr('未读通知', 'Unread notices')} {notices.data.unreadCount}</p>
                {notices.data.list.length === 0 && <p>{tr('暂无通知。', 'No notices.')}</p>}
                {notices.data.list.map((notice) => <article key={notice.id} className="service-card">
                    <h2>{notice.productName}</h2>
                    <p>
                        {tr('主站售价', 'Main store price')}{' '}
                        <span className="money">{notice.currency} {notice.oldPrice}</span> → <strong className="money">{notice.newPrice}</strong>
                    </p>
                    <p>{Number(notice.newPrice) > Number(notice.oldPrice)
                        ? tr('代理最低售价已同步上调。', 'The minimum agent price has increased.')
                        : tr('已设置的代理售价保留，可手动调整。', 'Custom agent prices stay in effect and can be edited.')}</p>
                    <time dateTime={notice.createdAt}>{new Date(notice.createdAt).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')}</time>
                    {notice.productId !== null && <p><Link to={'/admin/products?product=' + notice.productId}>{tr('查看我的定价', 'View my price')}</Link></p>}
                    {notice.readAt ? <p>{tr('已读', 'Read')}</p> : <button className="secondary-button" disabled={read.isPending} onClick={() => read.mutate(notice.id)}>{tr('标为已读', 'Mark as read')}</button>}
                </article>)}
                {cursor && <button className="secondary-button" onClick={() => setCursors(cursors.slice(0, -1))}>{tr('上一页', 'Previous')}</button>}
                {notices.data.nextCursor && <button className="secondary-button" onClick={() => setCursors([...cursors, notices.data!.nextCursor!])}>{tr('下一页', 'Next')}</button>}
            </>}
        </section>}
    </>
}
