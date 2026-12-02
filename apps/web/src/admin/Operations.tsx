import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card } from '@dayu/ui'
import { Button, Input, InputNumber, Modal, Select, Switch, Tag } from 'antd'

type Product = {
    id: number
    name: string
    upstreamCode: string
    price: string
    upstreamCost: string | null
    published: boolean
    categoryId: number
    categoryName: string
    stock: number | null
}
type LiveCost = { cost: string; minimumPrice: string; stock: number | null }
type Order = {
    id: string
    status: string
    requestNo: string
    tradeNo: string | null
    procurementAmount: string | null
    createdAt: string
    quote: { name: string; cost: string; total: string; currency: string }
    payment: { id: string; reference: string | null } | null
}
type Audit = { id: string; operator: string; action: string; details: { id?: number; price?: string; published?: boolean; count?: number }; createdAt: string }

async function request<T>(key: string, path: string, method = 'GET', body?: object): Promise<T> {
    const response = await fetch('/api/v1/admin/' + path, {
        method,
        headers: { 'X-Admin-Key': key, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body)
    })
    if (!response.ok) {
        const error = await response.json().catch(() => null)
        throw new Error(typeof error?.message === 'string' ? error.message : String(response.status))
    }
    return response.json() as Promise<T>
}

function productCost(key: string, product: Product) {
    return {
        queryKey: ['product-cost', product.id, product.upstreamCode],
        queryFn: () => request<LiveCost>(key, 'products/' + product.id + '/cost')
    }
}

function ProductRow({ product, accessKey, chinese, edit }: { product: Product; accessKey: string; chinese: boolean; edit: () => void }) {
    const live = useQuery({ ...productCost(accessKey, product), enabled: false })
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    return (
        <tr>
            <th scope="row">
                <strong>{product.name}</strong>
                <small>
                    {product.categoryName} · {product.upstreamCode}
                </small>
            </th>
            <td className="admin-amount">{live.data?.cost ?? product.upstreamCost ?? '—'}</td>
            <td className="admin-amount">{product.price}</td>
            <td className="admin-amount">{(live.data ? live.data.stock : product.stock) ?? '—'}</td>
            <td>
                <Tag color={product.published ? 'success' : undefined}>{product.published ? tr('已上架', 'Published') : tr('已下架', 'Unpublished')}</Tag>
            </td>
            <td>
                <div className="admin-row-actions">
                    <Button size="small" loading={live.isFetching} onClick={() => void live.refetch()}>
                        {tr('刷新', 'Refresh')}
                    </Button>
                    <Button size="small" type="primary" onClick={edit}>
                        {tr('编辑', 'Edit')}
                    </Button>
                </div>
                {live.isError && <small role="alert">{tr('刷新失败', 'Refresh failed')}</small>}
            </td>
        </tr>
    )
}

function ProductEditor({ product, accessKey, chinese, close }: { product: Product; accessKey: string; chinese: boolean; close: () => void }) {
    const client = useQueryClient()
    const [price, setPrice] = useState<string | null>(product.price)
    const [published, setPublished] = useState(product.published)
    const live = useQuery({ ...productCost(accessKey, product), staleTime: 0, refetchOnMount: 'always', retry: false })
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    const priceValid = price !== null && /^\d{1,12}(\.\d{1,2})?$/.test(price) && Number(price) > 0
    const belowCost = live.data != null && price !== null && Number(price) < Number(live.data.minimumPrice)
    const save = useMutation({
        mutationFn: (value: string) => request(accessKey, 'products/' + product.id, 'PATCH', { price: value, published }),
        onSuccess: async () => {
            await Promise.all([client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })])
            close()
        },
        onError: (error) => {
            if (error.message === 'Retail price is below the current upstream cost') void live.refetch()
        }
    })
    const canSave = priceValid && !belowCost && live.isSuccess && !live.isFetching && !save.isPending
    return (
        <Modal
            open
            centered
            title={tr('编辑商品', 'Edit product')}
            okText={tr('保存', 'Save')}
            cancelText={tr('取消', 'Cancel')}
            onOk={() => {
                if (canSave && price !== null) save.mutate(price)
            }}
            onCancel={() => {
                if (!save.isPending) close()
            }}
            okButtonProps={{ disabled: !canSave }}
            cancelButtonProps={{ disabled: save.isPending }}
            confirmLoading={save.isPending}
            styles={{ container: { padding: 16 } }}
        >
            <div className="admin-product-editor">
                <strong>{product.name}</strong>
                <div className="admin-row-actions">
                    <span>
                        {live.isFetching
                            ? tr('正在查询实时成本和库存…', 'Checking cost and stock…')
                            : live.data
                              ? tr('实时成本', 'Live cost') + ' ' + live.data.cost + ' · ' + tr('库存', 'Stock') + ' ' + (live.data.stock ?? '—')
                              : tr('实时成本暂不可用', 'Live cost unavailable')}
                    </span>
                    <Button size="small" loading={live.isFetching} onClick={() => void live.refetch()}>
                        {tr('刷新', 'Refresh')}
                    </Button>
                </div>
                <label htmlFor="admin-product-price">{tr('零售价', 'Retail price')}</label>
                <InputNumber
                    id="admin-product-price"
                    stringMode
                    controls={false}
                    value={price}
                    onChange={setPrice}
                    status={belowCost ? 'error' : undefined}
                    style={{ width: '100%' }}
                />
                {belowCost && (
                    <span role="alert" className="admin-editor-error">
                        {tr('零售价低于最新采购成本，最低零售价为', 'Retail price is below cost. Minimum price:')} {live.data?.minimumPrice}
                    </span>
                )}
                <div className="admin-row-actions">
                    <label htmlFor="admin-product-published">{tr('上架状态', 'Publication')}</label>
                    <Switch
                        id="admin-product-published"
                        checked={published}
                        onChange={setPublished}
                        checkedChildren={tr('上架', 'On')}
                        unCheckedChildren={tr('下架', 'Off')}
                    />
                </div>
                {live.isError && (
                    <span role="alert" className="admin-editor-error">
                        {tr('获取成本失败，请刷新后再保存。', 'Refresh the cost before saving.')}
                    </span>
                )}
                {save.error && (
                    <span role="alert" className="admin-editor-error">
                        {save.error.message === 'Retail price is below the current upstream cost'
                            ? tr('上游成本已变化，请按最新成本调整零售价。', 'The cost changed. Adjust the price using the latest quote.')
                            : save.error.message}
                    </span>
                )}
            </div>
        </Modal>
    )
}

export function Operations({
    page,
    chinese,
    accessKey: key,
    setAccessKey: setKey
}: {
    page: 'products' | 'orders' | 'settings'
    chinese: boolean
    accessKey: string
    setAccessKey: (key: string) => void
}) {
    const [filters, setFilters] = useState({ reference: '', status: '' })
    const [showAudit, setShowAudit] = useState(false)
    const [category, setCategory] = useState<number>()
    const [editing, setEditing] = useState<Product>()
    const [orderStatus, setOrderStatus] = useState('')
    const client = useQueryClient()
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    const states: Record<string, string> = {
        AWAITING_PAYMENT: tr('待付款', 'Awaiting payment'),
        PAID: tr('已付款', 'Paid'),
        RECONCILING: tr('采购核对中', 'Reconciling'),
        DELIVERED: tr('已交付', 'Delivered'),
        REVIEW: tr('待人工处理', 'Under review')
    }
    const catalog = useQuery({ queryKey: ['products'], enabled: !!key && page === 'products', queryFn: () => request<Product[]>(key, 'products') })
    const orders = useQuery({
        queryKey: ['orders', filters],
        enabled: !!key && page === 'orders',
        queryFn: () => request<Order[]>(key, 'orders?' + new URLSearchParams(filters))
    })
    const balance = useQuery({
        queryKey: ['balance'],
        enabled: !!key && page === 'settings',
        queryFn: () => request<{ shopName: string; balance: string }>(key, 'upstream/balance')
    })
    const audit = useQuery({ queryKey: ['audit'], enabled: !!key && page === 'products' && showAudit, queryFn: () => request<Audit[]>(key, 'audit') })
    const action = useMutation({
        mutationFn: ({ path, method, body }: { path: string; method: string; body?: object }) => request(key, path, method, body),
        onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })])
    })
    const result = { products: catalog, orders, settings: balance }[page]
    function unlock(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const value = String(new FormData(event.currentTarget).get('key')).trim()
        if (!value) return
        client.clear()
        setKey(value)
    }
    const categories = [...new Map(catalog.data?.map((product) => [product.categoryId, product.categoryName])).entries()]
    const products = catalog.data?.filter((product) => category === undefined || product.categoryId === category)

    if (!key)
        return (
            <Card className="operations">
                <form onSubmit={unlock}>
                    <label>
                        {tr('后台访问密钥', 'Admin access key')} <Input.Password name="key" autoComplete="off" required />
                    </label>
                    <Button type="primary" htmlType="submit">
                        {tr('连接后台', 'Connect')}
                    </Button>
                </form>
            </Card>
        )

    return (
        <Card className="operations">
            <div className="operations-toolbar">
                <Button
                    onClick={() => {
                        setKey('')
                        setEditing(undefined)
                        client.clear()
                        action.reset()
                    }}
                >
                    {tr('锁定后台', 'Lock')}
                </Button>
                <Button onClick={() => void result.refetch()}>{tr('刷新', 'Refresh')}</Button>
                {page === 'products' && (
                    <Button type="primary" disabled={action.isPending} onClick={() => action.mutate({ path: 'catalog/sync', method: 'POST' })}>
                        {tr('同步上游商品', 'Sync upstream catalog')}
                    </Button>
                )}
                {page === 'products' && (
                    <Select
                        aria-label={tr('商品分类', 'Product category')}
                        value={category}
                        onChange={setCategory}
                        allowClear
                        placeholder={tr('全部分类', 'All categories')}
                        options={categories.map(([value, label]) => ({ value, label }))}
                    />
                )}
                {page === 'products' && (
                    <Button aria-expanded={showAudit} onClick={() => setShowAudit(!showAudit)}>
                        {tr('操作记录', 'Activity log')}
                    </Button>
                )}
                {page === 'orders' && (
                    <form
                        onSubmit={(event) => {
                            event.preventDefault()
                            const form = new FormData(event.currentTarget)
                            const next = { reference: String(form.get('reference')).trim(), status: orderStatus }
                            if (next.reference === filters.reference && next.status === filters.status) void orders.refetch()
                            else setFilters(next)
                        }}
                    >
                        <Input
                            name="reference"
                            aria-label={tr('订单或交易号', 'Order or transaction reference')}
                            placeholder={tr('订单或交易号', 'Order or transaction reference')}
                        />
                        <Select
                            aria-label={tr('订单状态', 'Order status')}
                            value={orderStatus}
                            onChange={setOrderStatus}
                            options={[
                                { value: '', label: tr('全部状态', 'All statuses') },
                                ...Object.entries(states).map(([value, label]) => ({ value, label }))
                            ]}
                        />
                        <Button htmlType="submit">{tr('查询', 'Search')}</Button>
                    </form>
                )}
            </div>
            {(result.isFetching || action.isPending) && <p role="status">{tr('处理中…', 'Working…')}</p>}
            {(result.error || action.error) && (
                <p role="alert">
                    {action.error?.message === 'Retail price is below the current upstream cost' ? (
                        tr('零售价低于最新采购成本，请重新查询并调整。', 'Retail price is below the latest cost. Refresh the quote and adjust the price.')
                    ) : (
                        <>
                            {tr('请求失败', 'Request failed')} ({(action.error ?? result.error)?.message})
                        </>
                    )}
                </p>
            )}
            {action.isSuccess && <p role="status">{tr('已保存', 'Saved')}</p>}
            {page === 'products' && showAudit && (
                <section>
                    {audit.isFetching && <p role="status">{tr('加载记录…', 'Loading activity…')}</p>}
                    {audit.error && (
                        <p role="alert">
                            {tr('操作记录加载失败', 'Could not load activity')} ({audit.error.message})
                        </p>
                    )}
                    {audit.data?.length === 0 && <p>{tr('暂无操作记录。', 'No activity yet.')}</p>}
                    {audit.data?.map((entry) => (
                        <p key={entry.id}>
                            <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString(chinese ? 'zh-CN' : 'en')}</time> · {entry.operator} ·{' '}
                            {entry.action === 'catalog.sync'
                                ? tr('同步商品', 'Synced products') + ' ' + entry.details.count
                                : tr('更新商品', 'Updated product') +
                                  ' #' +
                                  entry.details.id +
                                  ' · ' +
                                  entry.details.price +
                                  ' · ' +
                                  (entry.details.published ? tr('上架', 'Published') : tr('下架', 'Unpublished'))}
                        </p>
                    ))}
                </section>
            )}
            {page === 'products' && Boolean(products?.length) && (
                <div className="admin-table-scroll" role="region" aria-label={tr('商品表格', 'Product table')} tabIndex={0}>
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th scope="col">{tr('商品', 'Product')}</th>
                                <th scope="col">{tr('采购成本', 'Purchase cost')}</th>
                                <th scope="col">{tr('零售价', 'Retail price')}</th>
                                <th scope="col">{tr('库存', 'Stock')}</th>
                                <th scope="col">{tr('上架状态', 'Publication')}</th>
                                <th scope="col">{tr('操作', 'Actions')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {products?.map((product) => (
                                <ProductRow key={product.id} product={product} accessKey={key} chinese={chinese} edit={() => setEditing(product)} />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {page === 'products' && editing && (
                <ProductEditor key={editing.id} product={editing} accessKey={key} chinese={chinese} close={() => setEditing(undefined)} />
            )}
            {page === 'products' && category !== undefined && products?.length === 0 && <p>{tr('该分类暂无商品。', 'No products in this category.')}</p>}
            {page === 'products' && category === undefined && catalog.data?.length === 0 && (
                <p>{tr('没有商品，请先同步上游。', 'Sync the upstream catalog to import products.')}</p>
            )}
            {page === 'orders' && orders.data?.length === 0 && <p>{tr('没有匹配的订单。', 'No matching orders.')}</p>}
            {page === 'orders' && Boolean(orders.data?.length) && (
                <div className="admin-table-scroll" role="region" aria-label={tr('订单表格', 'Order table')} tabIndex={0}>
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th scope="col">{tr('订单', 'Order')}</th>
                                <th scope="col">{tr('状态', 'Status')}</th>
                                <th scope="col">{tr('下单时间', 'Ordered at')}</th>
                                <th scope="col">{tr('零售金额', 'Retail total')}</th>
                                <th scope="col">{tr('采购报价 / 实扣', 'Quoted / actual cost')}</th>
                                <th scope="col">{tr('流水', 'References')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {orders.data?.map((order) => (
                                <tr key={order.id}>
                                    <th scope="row">
                                        <strong>{order.quote.name}</strong>
                                        <small>{order.id}</small>
                                    </th>
                                    <td>
                                        <Tag color={order.status === 'DELIVERED' ? 'success' : order.status === 'REVIEW' ? 'warning' : 'processing'}>
                                            {states[order.status] ?? order.status}
                                        </Tag>
                                    </td>
                                    <td>
                                        <time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleString(chinese ? 'zh-CN' : 'en')}</time>
                                    </td>
                                    <td className="admin-amount">
                                        {order.quote.currency} {order.quote.total}
                                    </td>
                                    <td className="admin-amount">
                                        {order.quote.cost} / {order.procurementAmount ?? '—'}
                                    </td>
                                    <td>
                                        <details>
                                            <summary>{tr('查看', 'View')}</summary>
                                            <dl className="admin-references">
                                                <dt>{tr('支付单', 'Payment ID')}</dt>
                                                <dd>{order.payment?.id ?? '—'}</dd>
                                                <dt>{tr('支付流水', 'Payment reference')}</dt>
                                                <dd>{order.payment?.reference ?? '—'}</dd>
                                                <dt>{tr('采购请求', 'Procurement request')}</dt>
                                                <dd>{order.requestNo}</dd>
                                                <dt>{tr('上游单号', 'Upstream trade')}</dt>
                                                <dd>{order.tradeNo ?? '—'}</dd>
                                            </dl>
                                        </details>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {page === 'settings' && balance.data && (
                <p>
                    {balance.data.shopName} · {tr('上游余额', 'Upstream balance')} {balance.data.balance}
                </p>
            )}
        </Card>
    )
}
