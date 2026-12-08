import { Fragment, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from '../lib/api'
import { Card } from '@dayu/ui'
import { Button, Input, InputNumber, Modal, Select, Switch, Tag } from 'antd'

type Product = {
    id: number
    name: string
    upstreamCode: string
    price: string
    upstreamCost: string | null
    published: boolean
    revision: number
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
    procurementDispatchedAt: string | null
    procurementNeedsReview: boolean
    reviewReason: string | null
    createdAt: string
    quote: { name: string; cost: string; total: string; currency: string; quantity: number; agentId: string | null; agentPricing: boolean }
    refunds: { reference: string; amount: string; quantity: number }[]
    payment: { id: string; provider: string; reference: string | null; paidAt: string | null; reportedAmount: string | null; reportedRefundAmount: string | null; closedAt: string | null } | null
}
type Audit = { id: string; operator: string; action: string; details: { id?: number; price?: string; published?: boolean; count?: number }; createdAt: string }

function productCost(product: Product) {
    return {
        queryKey: ['product-cost', product.id, product.upstreamCode],
        queryFn: () => request<LiveCost>('/admin/products/' + product.id + '/cost')
    }
}

function ProductRow({ product, chinese, edit }: { product: Product; chinese: boolean; edit: () => void }) {
    const live = useQuery({ ...productCost(product), enabled: false })
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    return (
        <tr>
            <th scope="row">
                <strong>{product.name}</strong>
                <small>
                    {product.categoryName} · {product.upstreamCode}
                </small>
            </th>
            <td className="admin-amount money">{live.data?.cost ?? product.upstreamCost ?? '—'}</td>
            <td className="admin-amount money">{product.price}</td>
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

function ProductEditor({ product, chinese, close }: { product: Product; chinese: boolean; close: () => void }) {
    const client = useQueryClient()
    const [price, setPrice] = useState<string | null>(product.price)
    const [published, setPublished] = useState(product.published)
    const live = useQuery({ ...productCost(product), staleTime: 0, refetchOnMount: 'always', retry: false })
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    const priceValid = price !== null && /^\d{1,12}(\.\d{1,2})?$/.test(price) && Number(price) > 0
    const belowCost = live.data != null && price !== null && Number(price) < Number(live.data.minimumPrice)
    const save = useMutation({
        mutationFn: (body: { published: boolean; price?: string; revision?: number }) => request('/admin/products/' + product.id, body),
        onSuccess: async () => {
            await Promise.all([client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })])
            close()
        },
        onError: (error) => {
            if (error.message === 'Retail price is below the current upstream cost') void live.refetch()
        }
    })
    const canSave = !save.isPending && (!published || (priceValid && !belowCost && live.isSuccess && !live.isFetching))
    return (
        <Modal
            open
            centered
            title={tr('编辑商品', 'Edit product')}
            okText={published ? tr('保存', 'Save') : tr('确认下架', 'Confirm unpublish')}
            cancelText={tr('取消', 'Cancel')}
            onOk={() => {
                if (canSave) save.mutate(published && price !== null ? { published, price, revision: product.revision } : { published: false })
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
                              ? <>{tr('实时成本', 'Live cost')} <span className="money">{live.data.cost}</span> · {tr('库存', 'Stock')} {live.data.stock ?? '—'}</>
                              : tr('实时成本暂不可用', 'Live cost unavailable')}
                    </span>
                    <Button size="small" loading={live.isFetching} onClick={() => void live.refetch()}>
                        {tr('刷新', 'Refresh')}
                    </Button>
                </div>
                <label htmlFor="admin-product-price">{tr('零售价', 'Retail price')}</label>
                <InputNumber
                    id="admin-product-price"
                    className="money-input"
                    stringMode
                    controls={false}
                    value={price}
                    onChange={setPrice}
                    disabled={!published}
                    status={belowCost ? 'error' : undefined}
                    style={{ width: '100%' }}
                />
                {published && belowCost && (
                    <span role="alert" className="admin-editor-error">
                        {tr('零售价低于最新采购成本，最低零售价为', 'Retail price is below cost. Minimum price:')} <span className="money">{live.data?.minimumPrice}</span>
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
                {published && live.isError && (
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

function OrderReview({ order, chinese, close }: { order: Order; chinese: boolean; close: () => void }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const client = useQueryClient()
    const [action, setAction] = useState('')
    const refundQuantity = order.refunds.reduce((total, entry) => total + entry.quantity, 0)
    const unresolved = order.status === 'REVIEW'
    const refundHold = ['REFUND_PENDING', 'CHANNEL_REFUND'].includes(order.reviewReason ?? '')
    const remaining = order.quote.quantity - refundQuantity
    const options = [
        ...(order.payment?.provider !== 'SANDBOX' && !refundHold && ['PAID', 'RECONCILING', 'REVIEW', 'DELIVERED'].includes(order.status)
            ? [{ value: 'HOLD_REFUND', label: tr('暂停履约，准备退款', 'Pause fulfillment for refund') }] : []),
        ...(unresolved && order.reviewReason === 'REFUND_PENDING' && !order.payment?.closedAt
            ? [{ value: 'RESUME_AFTER_REFUND', label: tr('取消退款暂停，恢复原订单状态', 'Cancel refund hold and restore previous order status') }] : []),
        ...(unresolved && !refundQuantity && ['PRODUCT_CHANGED', 'COST_LIMIT'].includes(order.reviewReason ?? '')
            ? [{ value: 'RETRY', label: tr('重新检查并采购', 'Recheck and retry purchase') }] : []),
        ...(unresolved && !refundHold && !order.payment?.closedAt && !refundQuantity && (order.procurementDispatchedAt || order.reviewReason === 'LEGACY_REVIEW')
            ? [{ value: 'RECONCILE', label: tr('恢复按原请求号查单', 'Resume lookup with original reference') }] : []),
        ...(unresolved && !remaining ? [{ value: 'CLOSE_REFUNDED', label: tr('确认上游已核对，结案为已退款', 'Confirm reconciliation and close as refunded') }] : []),
        ...(unresolved && !refundHold && !order.payment?.closedAt && order.payment?.paidAt && remaining > 0
            ? [{ value: 'CONFIRM_DELIVERY', label: tr(`登记剩余 ${remaining} 件的交付`, `Record delivery of the remaining ${remaining} units`) }] : []),
        ...(order.procurementNeedsReview && ['REVIEW', 'DELIVERED', 'REFUNDED'].includes(order.status)
            ? [{ value: 'CONFIRM_COST', label: tr('核对并确认采购实扣', 'Confirm reconciled supplier debit') }] : [])
    ]
    const save = useMutation({
        mutationFn: (body: object) => request('/admin/settlements/orders/' + order.id + '/review', body),
        onSuccess: async () => { await client.invalidateQueries({ queryKey: ['orders'] }); close() }
    })
    return <Modal open title={tr('处理订单异常', 'Resolve order exception')} footer={null} onCancel={() => { if (!save.isPending) close() }}>
        <p>{order.id}</p>
        <form className="service-form" onSubmit={event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            if (action && !save.isPending) save.mutate({ ...Object.fromEntries(fields), action,
                quantity: action === 'CONFIRM_DELIVERY' ? remaining : undefined, refundChecked: fields.has('refundChecked') })
        }}>
            <label>{tr('处理方式', 'Resolution')}
                <select required value={action} onChange={event => setAction(event.target.value)}>
                    <option value="">{tr('请选择', 'Select an action')}</option>
                    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
            </label>
            {action === 'CONFIRM_COST' && <label>{tr('已核对的实际扣款金额', 'Reconciled debit amount')}
                <input name="amount" required inputMode="decimal" defaultValue={order.procurementAmount ?? ''} />
            </label>}
            {action === 'CONFIRM_DELIVERY' && <label>{tr('交付给客户的内容', 'Content delivered to the customer')}
                <textarea name="delivery" required maxLength={10000} />
            </label>}
            {action === 'RESUME_AFTER_REFUND' && <label>
                <input type="checkbox" name="refundChecked" required />
                {tr('我已在支付宝确认没有在途退款或未登记的成功退款。', 'I verified in Alipay that no refund is pending or missing from the order records.')}
            </label>}
            <label>{tr('核对依据或处理原因', 'Reconciliation evidence or reason')}
                <textarea name="note" required maxLength={500} />
            </label>
            {save.isError && <p role="alert">{tr('处理失败，请核对当前订单。', 'Update failed. Check the current order.')}</p>}
            <Button htmlType="submit" type="primary" disabled={!action} loading={save.isPending}>{tr('提交处理', 'Submit resolution')}</Button>
        </form>
    </Modal>
}

export function Operations({ page, chinese }: { page: 'products' | 'orders' | 'settings'; chinese: boolean }) {
    const [filters, setFilters] = useState({ reference: '', status: '' })
    const [showAudit, setShowAudit] = useState(false)
    const [category, setCategory] = useState<number>()
    const [editing, setEditing] = useState<Product>()
    const [reviewing, setReviewing] = useState<Order>()
    const [orderStatus, setOrderStatus] = useState('')
    const client = useQueryClient()
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    const states: Record<string, string> = {
        AWAITING_PAYMENT: tr('待付款', 'Awaiting payment'),
        PAID: tr('已付款', 'Paid'),
        RECONCILING: tr('采购核对中', 'Reconciling'),
        REFUNDED: tr('已退款', 'Refunded'),
        DELIVERED: tr('已交付', 'Delivered'),
        REVIEW: tr('待人工处理', 'Under review')
    }
    const reasons: Record<string, string> = {
        PRODUCT_CHANGED: tr('商品或货源已变更', 'Product or supplier changed'),
        COST_LIMIT: tr('采购报价超过允许成本', 'Supplier quote exceeds approved cost'),
        TRADE_MISMATCH: tr('上游订单号不一致', 'Supplier references do not match'),
        UPSTREAM_REFUND: tr('上游退款或关闭交付', 'Supplier refunded or cancelled delivery'),
        LATE_PAYMENT: tr('付款已超过截止时间', 'Payment arrived after the deadline'),
        PAYMENT_AMOUNT_MISMATCH: tr('支付宝实付金额与订单不一致', 'Alipay payment amount differs from the order'),
        PAYMENT_TIME_UNKNOWN: tr('支付宝付款时间待核对', 'Alipay payment time unconfirmed'),
        REFUND_PENDING: tr('退款处理中，履约暂停', 'Refund pending, fulfillment paused'),
        CHANNEL_REFUND: tr('支付宝退款待核对', 'Alipay refund to reconcile'),
        PARTIAL_REFUND: tr('已部分退款，剩余待履约', 'Partially refunded, fulfillment pending'),
        PARTIAL_REFUND_AFTER_DISPATCH: tr('采购已发起，部分退款待核对', 'Purchase started, partial refund to reconcile'),
        REFUND_AFTER_DISPATCH: tr('已整单退款，采购结果待核对', 'Fully refunded, purchase to reconcile'),
        LEGACY_REVIEW: tr('历史人工核对订单', 'Legacy order under review')
    }
    const catalog = useQuery({ queryKey: ['products'], enabled: page === 'products', queryFn: () => request<Product[]>('/admin/products') })
    const orders = useQuery({
        queryKey: ['orders', filters],
        enabled: page === 'orders',
        queryFn: () => request<Order[]>('/admin/orders?' + new URLSearchParams(filters))
    })
    const balance = useQuery({
        queryKey: ['balance'],
        enabled: page === 'settings',
        queryFn: () => request<{ shopName: string; balance: string }>('/admin/upstream/balance')
    })
    const audit = useQuery({ queryKey: ['audit'], enabled: page === 'products' && showAudit, queryFn: () => request<Audit[]>('/admin/audit') })
    const action = useMutation({
        mutationFn: () => request('/admin/catalog/sync', {}),
        onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })])
    })
    const paymentQuery = useMutation({
        mutationFn: (orderId: string) => request<{ tradeStatus: string }>('/admin/orders/' + orderId + '/payment-query', {}),
        onSuccess: () => client.invalidateQueries({ queryKey: ['orders'] })
    })
    const tradeStatuses: Record<string, string> = {
        NOT_FOUND: tr('支付宝还未创建这笔交易', 'Alipay has no matching trade'),
        WAIT_BUYER_PAY: tr('支付宝待付款', 'Alipay is awaiting payment'),
        TRADE_SUCCESS: tr('支付宝付款成功', 'Alipay payment succeeded'),
        TRADE_FINISHED: tr('支付宝交易完成', 'Alipay trade finished'),
        TRADE_CLOSED: tr('支付宝交易已关闭', 'Alipay trade closed')
    }
    const result = { products: catalog, orders, settings: balance }[page]
    const categories = [...new Map(catalog.data?.map((product) => [product.categoryId, product.categoryName])).entries()]
    const products = catalog.data?.filter((product) => category === undefined || product.categoryId === category)

    return (
        <Card className="operations">
            <div className="operations-toolbar">
                <Button onClick={() => void result.refetch()}>{tr('刷新', 'Refresh')}</Button>
                {page === 'products' && (
                    <Button type="primary" disabled={action.isPending} onClick={() => action.mutate()}>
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
                                { value: 'EXCEPTIONS', label: tr('全部待核对异常', 'All outstanding exceptions') },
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
                                : <>
                                      {tr('更新商品', 'Updated product')} #{entry.details.id} · <span className="money">{entry.details.price}</span> ·{' '}
                                      {entry.details.published ? tr('上架', 'Published') : tr('下架', 'Unpublished')}
                                  </>}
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
                                <ProductRow key={product.id} product={product} chinese={chinese} edit={() => setEditing(product)} />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {page === 'products' && editing && (
                <ProductEditor key={editing.id} product={editing} chinese={chinese} close={() => setEditing(undefined)} />
            )}
            {page === 'products' && category !== undefined && products?.length === 0 && <p>{tr('该分类暂无商品。', 'No products in this category.')}</p>}
            {page === 'products' && category === undefined && catalog.data?.length === 0 && (
                <p>{tr('没有商品，请先同步上游。', 'Sync the upstream catalog to import products.')}</p>
            )}
            {page === 'orders' && orders.data?.length === 0 && <p>{tr('没有匹配的订单。', 'No matching orders.')}</p>}
            {page === 'orders' && reviewing && <OrderReview key={reviewing.id} order={reviewing} chinese={chinese} close={() => setReviewing(undefined)} />}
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
                                        {order.quote.agentId && <small>{tr('客户归属代理', 'Customer agent')} {order.quote.agentId} · {order.quote.agentPricing ? tr('代理渠道', 'Agent price channel') : tr('主站渠道', 'Main store price channel')}</small>}
                                    </th>
                                    <td>
                                        <Tag color={order.status === 'DELIVERED' ? 'success' : order.status === 'REVIEW' ? 'warning' : 'processing'}>
                                            {states[order.status] ?? order.status}
                                        </Tag>
                                        {order.reviewReason && <small>{reasons[order.reviewReason] ?? order.reviewReason}</small>}
                                        {order.reviewReason === 'PAYMENT_AMOUNT_MISMATCH' && <small>{tr('请核对支付宝商户流水。', 'Reconcile this transaction in the Alipay merchant console.')}</small>}
                                    </td>
                                    <td>
                                        <time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleString(chinese ? 'zh-CN' : 'en')}</time>
                                    </td>
                                    <td className="admin-amount money">
                                        {order.quote.currency} {order.quote.total}
                                    </td>
                                    <td className="admin-amount">
                                        <span className="money">{order.quote.cost}</span> / <span className="money">{order.procurementAmount ?? '—'}</span>
                                        {order.procurementNeedsReview && <small>{order.procurementAmount ? tr('采购实扣超额', 'Supplier debit over budget') : tr('采购实扣待核对', 'Supplier debit unconfirmed')}</small>}
                                    </td>
                                    <td>
                                        <details>
                                            <summary>{tr('查看', 'View')}</summary>
                                            <dl className="admin-references">
                                                <dt>{tr('支付单', 'Payment ID')}</dt>
                                                <dd>{order.payment?.id ?? '—'}</dd>
                                                <dt>{tr('支付流水', 'Payment reference')}</dt>
                                                <dd>{order.payment?.reference ?? '—'}</dd>
                                                {order.payment?.reportedAmount && <Fragment>
                                                    <dt>{tr('渠道交易金额', 'Provider-reported total')}</dt>
                                                    <dd>{order.quote.currency} {order.payment.reportedAmount}</dd>
                                                </Fragment>}
                                                {order.payment?.reportedRefundAmount && <Fragment>
                                                    <dt>{tr('支付宝累计退款', 'Alipay cumulative refund')}</dt>
                                                    <dd>{order.quote.currency} {order.payment.reportedRefundAmount}</dd>
                                                </Fragment>}
                                                <dt>{tr('采购请求', 'Procurement request')}</dt>
                                                <dd>{order.requestNo}</dd>
                                                <dt>{tr('上游单号', 'Upstream trade')}</dt>
                                                <dd>{order.tradeNo ?? '—'}</dd>
                                                {order.refunds.map(refund => <Fragment key={refund.reference}>
                                                    <dt>{tr('退款流水', 'Refund reference')} · {refund.reference}</dt>
                                                    <dd>{order.quote.currency} {refund.amount} · {refund.quantity} {tr('件', 'units')}</dd>
                                                </Fragment>)}
                                            </dl>
                                        </details>
                                        {order.payment && order.payment.provider !== 'SANDBOX' && <>
                                            <Button size="small" disabled={paymentQuery.isPending} onClick={() => paymentQuery.mutate(order.id)}>
                                                {tr('支付宝查单', 'Query Alipay')}
                                            </Button>
                                            {paymentQuery.variables === order.id && paymentQuery.isSuccess && <small role="status">
                                                {tradeStatuses[paymentQuery.data.tradeStatus]}
                                            </small>}
                                            {paymentQuery.variables === order.id && paymentQuery.isError && <small role="alert">
                                                {tr('支付宝查单失败，请重试。', 'Could not query Alipay. Try again.')}
                                            </small>}
                                        </>}
                                        {(order.payment?.paidAt || order.payment?.reportedAmount) && (order.status === 'REVIEW' ||
                                            (order.payment.provider !== 'SANDBOX' && ['PAID', 'RECONCILING', 'DELIVERED'].includes(order.status)) ||
                                            (order.procurementNeedsReview && ['DELIVERED', 'REFUNDED'].includes(order.status))) &&
                                            <Button size="small" onClick={() => setReviewing(order)}>{tr('处理异常', 'Resolve exception')}</Button>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {page === 'settings' && balance.data && (
                <p>
                    {balance.data.shopName} · {tr('上游余额', 'Upstream balance')} <strong className="money">{balance.data.balance}</strong>
                </p>
            )}
        </Card>
    )
}
