import { useState, useTransition, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Button, Card, Input, Popconfirm, Table } from 'antd'
import { ApiError, request } from '../lib/api'

type Account = { id: string; email: string; role: string; agentId: string | null; emailVerifiedAt: string | null }
type ListedAgent = Account & { customers: number }
type Price = { id: number; name: string; currency: string; mainPrice: string; customPrice: string | null; price: string; version: string }

export function AgentAccounts({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const [email, setEmail] = useState('')
    const [page, setPage] = useState(1)
    const [changingPage, startTransition] = useTransition()
    const client = useQueryClient()
    const agents = useSuspenseQuery({
        queryKey: ['admin-agents', page],
        queryFn: () => request<{ rows: ListedAgent[]; total: number }>('/admin/agents?' + new URLSearchParams({ page: String(page) }))
    })
    const lookup = useQuery({
        queryKey: ['agent-account', email],
        enabled: Boolean(email),
        queryFn: () => request<{ account: Account | null }>('/admin/accounts?' + new URLSearchParams({ email }))
    })
    const account = lookup.data?.account
    const action = useMutation({
        mutationFn: (target: Account) => request<Account>('/admin/accounts/' + target.id + '/agent', { enabled: target.role !== 'AGENT' }),
        onSuccess: async account => {
            client.setQueryData(['agent-account', account.email], { account })
            if (account.role === 'AGENT' || (agents.data.rows.length === 1 && page > 1 && agents.data.rows[0].id === account.id)) {
                startTransition(() => setPage(account.role === 'AGENT' ? 1 : page - 1))
            }
            await client.invalidateQueries({ queryKey: ['admin-agents'] })
        }
    })
    const eligible = Boolean(account?.emailVerifiedAt && !account.agentId && account.role !== 'SUPER_ADMIN')

    function search(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const next = String(new FormData(event.currentTarget).get('email')).trim().toLowerCase()
        action.reset()
        if (next === email) void lookup.refetch()
        else setEmail(next)
    }

    return <Card className="operations">
        <form className="operations-toolbar" onSubmit={search}>
            <label>{tr('账号邮箱', 'Account email')} <Input name="email" type="email" required /></label>
            <Button htmlType="submit" loading={lookup.isFetching}>{tr('查找账号', 'Find account')}</Button>
            <Button htmlType="button" loading={agents.isFetching || changingPage} onClick={() => void agents.refetch()}>{tr('刷新列表', 'Refresh agents')}</Button>
        </form>
        {lookup.isSuccess && !account && <p>{tr('未找到账号。', 'Account not found.')}</p>}
        {account && <>
            <p>{account.email} · {account.role === 'AGENT' ? tr('代理已启用', 'Active agent') : account.role === 'SUPER_ADMIN' ? tr('顶级管理员', 'Super administrator') : tr('普通账号', 'Customer account')}</p>
            <p>{account.agentId ? tr('已有代理归属', 'Assigned to an agent') : tr('归属平台', 'Direct account')}</p>
            {eligible ? <Button loading={action.isPending} onClick={() => action.mutate(account)}>
                {account.role === 'AGENT' ? tr('停用代理', 'Disable agent') : tr('启用代理', 'Enable agent')}
            </Button> : <p>{tr('此账号无法开通代理。', 'This account is ineligible.')}</p>}
        </>}
        {(lookup.error || action.error || agents.error) && <p role="alert">{tr('操作失败，请核对账号后重试。', 'Request failed. Check the account and try again.')}</p>}
        <Table<ListedAgent> rowKey="id" dataSource={agents.data.rows} loading={agents.isFetching || changingPage}
            locale={{ emptyText: tr('暂无已启用的代理。', 'No active agents.') }}
            pagination={{ current: page, pageSize: 20, total: agents.data.total, showSizeChanger: false, onChange: next => startTransition(() => setPage(next)) }}
            scroll={{ x: 560, y: 'max(220px, calc(100dvh - 280px))' }}
            columns={[
                { title: tr('代理邮箱', 'Agent email'), dataIndex: 'email' },
                { title: tr('关联客户', 'Assigned customers'), align: 'right', dataIndex: 'customers', width: 140 },
                { title: tr('操作', 'Actions'), width: 160, render: (_, agent) =>
                    <Popconfirm title={tr('停用该代理？', 'Disable this agent?')} onConfirm={() => action.mutateAsync(agent)}>
                        <Button danger size="small" loading={action.isPending && action.variables?.id === agent.id} disabled={action.isPending}>
                            {tr('停用代理', 'Disable agent')}
                        </Button>
                    </Popconfirm>
                }
            ]} />
    </Card>
}

function PriceEditor({ product, chinese }: { product: Price; chinese: boolean }) {
    const client = useQueryClient()
    const tr = (zh: string, en: string) => chinese ? zh : en
    const path = '/agent/products/' + product.id + '/price'
    const action = useMutation({
        mutationFn: (price: string | null) => request<Price>(price === null ? path + '/clear' : path, {
            version: product.version, ...(price === null ? {} : { price })
        }),
        onSuccess: (saved) => client.setQueryData<Price[]>(['agent-prices'], (rows) => rows?.map((row) => row.id === saved.id ? saved : row))
    })
    const stale = action.error instanceof ApiError && action.error.code === 409
    return <div id={'price-' + product.id}>
            <form className="operations-toolbar admin-end-actions" onSubmit={(event) => {
                event.preventDefault()
                action.mutate(String(new FormData(event.currentTarget).get('price')))
            }}>
                <Input className="money-input" name="price" aria-label={tr('专属售价', 'Custom price') + ' ' + product.name}
                    type="number" step="0.01" min={product.mainPrice} required defaultValue={product.customPrice ?? undefined} placeholder={product.mainPrice} />
                <Button htmlType="submit" loading={action.isPending}>{tr('保存', 'Save')}</Button>
                <Button disabled={!product.customPrice || action.isPending} onClick={() => action.mutate(null)}>{tr('恢复主站价', 'Use main store price')}</Button>
            </form>
            {action.isError && <p role="alert">{stale ? tr('商品或价格已变化，请刷新后重试。', 'Product or price changed. Refresh and try again.') : tr('保存失败，请确认售价不低于主站价。', 'Check that the price is at least the main store price.')}</p>}
    </div>
}

export function AgentPrices({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const [params] = useSearchParams()
    const selected = Number(params.get('product'))
    const catalog = useSuspenseQuery({ queryKey: ['agent-prices'], queryFn: () => request<Price[]>('/agent/products') })
    const agent = useQuery({ queryKey: ['agent-profile'], queryFn: () => request<{ invitation: string }>('/agent/me') })
    const notices = useQuery({ queryKey: ['agent-notifications'], queryFn: () => request<{ unreadCount: number }>('/agent/notifications') })
    const [copied, setCopied] = useState('')
    const invitation = agent.data && new URL(agent.data.invitation, window.location.origin).href
    const products = catalog.data && [...catalog.data].sort((left, right) => Number(right.id === selected) - Number(left.id === selected))
    return <Card className="operations">
        <div className="operations-toolbar">
            {invitation && <>
                <Input aria-label={tr('邀请链接', 'Invitation link')} value={invitation} readOnly />
                <Button onClick={async () => {
                    try {
                        await navigator.clipboard.writeText(invitation)
                        setCopied(tr('链接已复制', 'Link copied'))
                    } catch {
                        setCopied(tr('请选中链接后复制', 'Select the link to copy it'))
                    }
                }}>{tr('复制邀请链接', 'Copy invitation')}</Button>
                <span role="status">{copied}</span>
            </>}
            <Link to="/messages">{tr('价格通知', 'Price notices')}{notices.data?.unreadCount ? ' (' + notices.data.unreadCount + ')' : ''}</Link>
            <Button loading={catalog.isFetching || agent.isFetching || notices.isFetching} onClick={() => { void catalog.refetch(); void agent.refetch(); void notices.refetch() }}>{tr('刷新', 'Refresh')}</Button>
        </div>
        {(catalog.isError || agent.isError || notices.isError) && <p role="alert">{tr('读取失败，请刷新。', 'Could not load data. Try refreshing.')}</p>}
        {products && <Table<Price> rowKey="id" dataSource={products} loading={catalog.isFetching}
            locale={{ emptyText: tr('暂无上架商品。', 'No published products.') }} scroll={{ x: 870, y: 'max(230px, calc(100dvh - 280px))' }}
            pagination={{ pageSize: 20, showSizeChanger: false }}
            columns={[
                { title: tr('商品', 'Product'), dataIndex: 'name', width: 280 },
                { title: tr('主站价', 'Main store price'), align: 'right', render: (_, product) => <span className="money">{product.currency} {product.mainPrice}</span> },
                { title: tr('生效价', 'Effective price'), align: 'right', render: (_, product) => <span className="money">{product.currency} {product.price}</span> },
                { title: tr('专属价', 'Custom price'), width: 390, render: (_, product) => <PriceEditor key={product.version} product={product} chinese={chinese} /> }
            ]} />}
    </Card>
}
