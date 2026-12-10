import { Fragment, useState, useTransition } from 'react'
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { ApiError, request } from '../lib/api'
import { Card } from '@dayu/ui'
import { Button, Checkbox, DatePicker, Input, Modal, Select, Table, Tag } from 'antd'

type Order = {
    id: string
    status: string
    requestNo: string
    tradeNo: string | null
    procurementAmount: string | null
    procurementDispatchedAt: string | null
    procurementNeedsReview: boolean
    reviewReason: string | null
    alipayRefundRequestId?: string | null
    createdAt: string
    quote: { name: string; race?: string | null; cost: string; total: string; currency: string; quantity: number; agentId: string | null; agentPricing: boolean }
    refunds: { reference: string; amount: string; quantity: number }[]
    payment: { id: string; provider: string; reference: string | null; paidAt: string | null; reportedAmount: string | null; reportedRefundAmount: string | null; closedAt: string | null } | null
}
function OrderReview({ order, chinese, close }: { order: Order; chinese: boolean; close: () => void }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const client = useQueryClient()
    const [action, setAction] = useState('')
    const refundQuantity = order.refunds.reduce((total, entry) => total + entry.quantity, 0)
    const unresolved = order.status === 'REVIEW'
    const refundHold = ['REFUND_PENDING', 'CHANNEL_REFUND'].includes(order.reviewReason ?? '')
    const remaining = order.quote.quantity - refundQuantity
    const refundAmount = order.payment?.reportedAmount
    const options = [
        ...(order.payment?.provider !== 'SANDBOX' && !refundHold && ['PAID', 'RECONCILING', 'REVIEW', 'DELIVERED'].includes(order.status)
            ? [{ value: 'HOLD_REFUND', label: tr('暂停履约，准备退款', 'Pause fulfillment for refund') }] : []),
        ...(unresolved && order.reviewReason === 'REFUND_PENDING' && !order.payment?.closedAt && refundAmount && !refundQuantity &&
            !Number(order.payment?.reportedRefundAmount ?? 0)
            ? [{ value: 'REQUEST_ALIPAY_REFUND', label: order.alipayRefundRequestId
                ? tr('重试同一笔支付宝退款', 'Retry the same Alipay refund')
                : tr('发起支付宝整单退款', 'Request a full Alipay refund') }] : []),
        ...(unresolved && order.reviewReason === 'REFUND_PENDING' && !order.payment?.closedAt && !order.alipayRefundRequestId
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
        mutationFn: (body: { action: string }) => body.action === 'REQUEST_ALIPAY_REFUND'
            ? request<{ requestId: string; amount: string }>('/admin/settlements/orders/' + order.id + '/alipay-refund', body)
            : request<null>('/admin/settlements/orders/' + order.id + '/review', body).then(() => null),
        onSettled: () => client.invalidateQueries({ queryKey: ['orders'] }),
        onSuccess: result => { if (!result) close() }
    })
    return <Modal open title={tr('处理订单异常', 'Resolve order exception')} footer={null}
        closable={{ disabled: save.isPending }} keyboard={!save.isPending} onCancel={() => { if (!save.isPending) close() }}>
        <p>{order.id}</p>
        <form className="service-form" onSubmit={event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            if (action && !save.isPending) {
                const body = { ...Object.fromEntries(fields), action, confirmed: fields.has('refundConfirmed'),
                    quantity: action === 'CONFIRM_DELIVERY' ? remaining : undefined, refundChecked: fields.has('refundChecked') }
                save.mutate(body)
            }
        }}>
            <label>{tr('处理方式', 'Resolution')}
                <Select aria-label={tr('处理方式', 'Resolution')} placeholder={tr('请选择', 'Select an action')}
                    value={action || undefined} options={options} disabled={save.isPending}
                    onChange={value => { setAction(value); save.reset() }} />
            </label>
            {action === 'CONFIRM_COST' && <label>{tr('已核对的实际扣款金额', 'Reconciled debit amount')}
                <Input name="amount" required inputMode="decimal" defaultValue={order.procurementAmount ?? ''} />
            </label>}
            {action === 'CONFIRM_DELIVERY' && <label>{tr('交付给客户的内容', 'Content delivered to the customer')}
                <Input.TextArea name="delivery" required maxLength={10000} />
            </label>}
            {action === 'RESUME_AFTER_REFUND' && <Checkbox key="refundChecked" name="refundChecked" required>
                {tr('我已在支付宝确认没有在途退款或未登记的成功退款。', 'I verified in Alipay that no refund is pending or missing from the order records.')}
            </Checkbox>}
            {action === 'REQUEST_ALIPAY_REFUND' && <Checkbox key="refundConfirmed" name="refundConfirmed" required>
                {tr('确认将此订单实付金额原路退回', 'Confirm an original-route refund of the full payment')} · {order.quote.currency} {Number(refundAmount).toFixed(2)}
            </Checkbox>}
            <label>{tr('核对依据或处理原因', 'Reconciliation evidence or reason')}
                <Input.TextArea name="note" required maxLength={action === 'REQUEST_ALIPAY_REFUND' ? 256 : 500} />
            </label>
            {(save.data?.requestId || order.alipayRefundRequestId) && <p role="status">
                {save.data && <>{tr('支付宝已受理。确认退款后，请到收益结算登记。', 'Alipay accepted the request. Record it in Settlements once confirmed.')}<br /></>}
                {tr('退款请求号', 'Refund request ID')} · {save.data?.requestId ?? order.alipayRefundRequestId}
            </p>}
            {save.isError && <p role="alert">{action === 'REQUEST_ALIPAY_REFUND'
                ? save.error.message === 'Wait before retrying this Alipay refund'
                    ? tr('请至少等待 3 秒再重试。', 'Wait at least 3 seconds before retrying.')
                    : tr('本次退款未确认，请核对支付宝结果或重试同一笔退款。', 'The refund is unconfirmed. Check Alipay or retry the same refund.')
                : tr('处理失败，请核对当前订单。', 'Update failed. Check the current order.')}</p>}
            <Button htmlType="submit" type="primary" disabled={!action || Boolean(save.data)} loading={save.isPending}>
                {action === 'REQUEST_ALIPAY_REFUND' ? tr('提交退款请求', 'Submit refund request') : tr('提交处理', 'Submit resolution')}
            </Button>
        </form>
    </Modal>
}

function OrderReferences({ order, chinese, close }: { order: Order; chinese: boolean; close: () => void }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const client = useQueryClient()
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
    const payment = order.payment
    const money = (value?: string | null) => value == null ? '—' : order.quote.currency + ' ' + Number(value).toFixed(2)
    const date = (value?: string | null) => value ? new Date(value).toLocaleString(chinese ? 'zh-CN' : 'en') : '—'
    const error = paymentQuery.error
    const errorMessage = error instanceof ApiError && error.code === 404
        ? tr('查询接口或这笔支付单不可用，请检查 API 版本与支付宝环境。', 'The query endpoint or payment is unavailable. Check the API version and Alipay environment.')
        : error instanceof ApiError && error.code === 503
            ? tr('支付宝交易校验暂不可用，请稍后重试。', 'Alipay trade verification is unavailable. Try again shortly.')
            : tr('支付宝查单失败', 'Alipay query failed') + (error ? ' · ' + error.message : '')
    return <Modal open title={tr('订单流水详情', 'Order transaction details')} width={680}
        onCancel={close} footer={<Button onClick={close}>{tr('关闭', 'Close')}</Button>}>
        <div className="order-reference-body">
            <section>
                <h3>{tr('订单与付款', 'Order and payment')}</h3>
                <dl className="admin-references">
                    <dt>{tr('商品', 'Product')}</dt><dd>{order.quote.name}{order.quote.race && ' · ' + order.quote.race} × {order.quote.quantity}</dd>
                    <dt>{tr('商城订单号', 'Store order ID')}</dt><dd>{order.id}</dd>
                    <dt>{tr('订单金额', 'Order total')}</dt><dd>{money(order.quote.total)}</dd>
                    <dt>{tr('渠道', 'Payment channel')}</dt><dd>{payment ? {
                        ALIPAY: tr('支付宝', 'Alipay'), ALIPAY_SANDBOX: tr('支付宝沙箱', 'Alipay sandbox'), SANDBOX: tr('本地模拟支付', 'Local payment simulator')
                    }[payment.provider] ?? payment.provider : '—'}</dd>
                    <dt>{tr('支付单号', 'Payment ID')}</dt><dd>{payment?.id ?? '—'}</dd>
                    <dt>{tr('渠道交易号', 'Provider trade number')}</dt><dd>{payment?.reference ?? '—'}</dd>
                    <dt>{tr('渠道交易金额', 'Provider-reported total')}</dt><dd>{money(payment?.reportedAmount)}</dd>
                    <dt>{tr('到账时间', 'Paid at')}</dt><dd>{date(payment?.paidAt)}</dd>
                    {payment?.closedAt && <><dt>{tr('关闭时间', 'Closed at')}</dt><dd>{date(payment.closedAt)}</dd></>}
                </dl>
                {payment && payment.provider !== 'SANDBOX' && <div className="order-query-actions">
                    <Button type="primary" loading={paymentQuery.isPending} onClick={() => paymentQuery.mutate(order.id)}>
                        {tr('支付宝查单', 'Query Alipay')}
                    </Button>
                    {paymentQuery.isSuccess && <span role="status">{tradeStatuses[paymentQuery.data.tradeStatus] ?? paymentQuery.data.tradeStatus}</span>}
                    {error && <span className="admin-editor-error" role="alert">{errorMessage}</span>}
                </div>}
            </section>
            <section>
                <h3>{tr('采购流水', 'Supplier transaction')}</h3>
                <dl className="admin-references">
                    <dt>{tr('采购请求号', 'Supplier request ID')}</dt><dd>{order.requestNo}</dd>
                    <dt>{tr('上游单号', 'Supplier trade number')}</dt><dd>{order.tradeNo ?? '—'}</dd>
                    <dt>{tr('采购报价', 'Supplier quote')}</dt><dd>{money(order.quote.cost)}</dd>
                    <dt>{tr('采购实扣', 'Supplier debit')}</dt><dd>{money(order.procurementAmount)}</dd>
                </dl>
            </section>
            <section>
                <h3>{tr('退款流水', 'Refund transactions')}</h3>
                {order.alipayRefundRequestId && <p>{tr('支付宝退款请求号', 'Alipay refund request ID')} · {order.alipayRefundRequestId}</p>}
                {payment?.reportedRefundAmount && <p>{tr('支付宝累计退款', 'Alipay cumulative refund')} · {money(payment.reportedRefundAmount)}</p>}
                {order.refunds.length ? <dl className="admin-references">
                    {order.refunds.map(refund => <Fragment key={refund.reference}>
                        <dt>{tr('退款请求号', 'Refund request ID')}</dt><dd>{refund.reference}</dd>
                        <dt>{tr('退款金额与件数', 'Refund amount and units')}</dt><dd>{money(refund.amount)} · {refund.quantity} {tr('件', 'units')}</dd>
                    </Fragment>)}
                </dl> : <p>{tr('暂无退款登记', 'No recorded refunds')}</p>}
            </section>
        </div>
    </Modal>
}

export default function Orders({ chinese }: { chinese: boolean }) {
    const [changingFilters, startTransition] = useTransition()
    const [filters, setFilters] = useState({ reference: '', status: '', from: '', until: '' })
    const [cursors, setCursors] = useState<string[]>([''])
    const [referenceId, setReferenceId] = useState<string>()
    const [reviewing, setReviewing] = useState<Order>()
    const [orderStatus, setOrderStatus] = useState('')
    const [from, setFrom] = useState('')
    const [until, setUntil] = useState('')
    const tr = (zh: string, en: string) => chinese ? zh : en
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
    const orders = useSuspenseQuery({
        queryKey: ['orders', filters, cursors.at(-1)],
        queryFn: () => request<{ rows: Order[]; next: string | null }>('/admin/orders?' +
            new URLSearchParams({ ...filters, page: '1', after: cursors.at(-1) ?? '' }))
    })
    const referenceOrder = orders.data?.rows.find(order => order.id === referenceId)
    return (
        <Card className="operations">
            <div className="operations-toolbar">
                    <form className="order-filters"
                        onSubmit={(event) => {
                            event.preventDefault()
                            const form = new FormData(event.currentTarget)
                            const next = { reference: String(form.get('reference')).trim(), status: orderStatus, from, until }
                            if (cursors.length === 1 && JSON.stringify(next) === JSON.stringify(filters)) void orders.refetch()
                            else startTransition(() => {
                                setCursors([''])
                                setFilters(next)
                            })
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
                        <label>{tr('开始日期', 'From')} <DatePicker aria-label={tr('开始日期', 'From')} placeholder="YYYY-MM-DD"
                            onChange={value => setFrom(value?.startOf('day').toISOString() ?? '')} /></label>
                        <label>{tr('结束日期', 'To')} <DatePicker aria-label={tr('结束日期', 'To')} placeholder="YYYY-MM-DD"
                            onChange={value => setUntil(value?.startOf('day').add(1, 'day').toISOString() ?? '')} /></label>
                        <div className="button-pair">
                            <Button type="primary" htmlType="submit">{tr('查询', 'Search')}</Button>
                            <Button loading={orders.isFetching || changingFilters} onClick={() => void orders.refetch()}>{tr('刷新', 'Refresh')}</Button>
                        </div>
                    </form>
            </div>
            {orders.error && <p role="alert">{orders.error.message}</p>}
            {referenceOrder && <OrderReferences key={referenceOrder.id} order={referenceOrder} chinese={chinese} close={() => setReferenceId(undefined)} />}
            {reviewing && <OrderReview key={reviewing.id} order={orders.data?.rows.find(order => order.id === reviewing.id) ?? reviewing} chinese={chinese} close={() => setReviewing(undefined)} />}
            {orders.data && <>
                <Table<Order> rowKey="id" dataSource={orders.data.rows} pagination={false} loading={orders.isFetching || changingFilters}
                    locale={{ emptyText: tr('没有匹配的订单。', 'No matching orders.') }}
                    scroll={{ x: 1120, y: 'max(210px, calc(100dvh - 320px))' }}
                    columns={[
                        { title: tr('订单', 'Order'), width: 290, render: (_, order) => <div className="admin-product-name">
                            <strong>{order.quote.name}</strong>
                            {order.quote.race && <small>{order.quote.race}</small>}
                            <small>{order.id}</small>
                            {order.quote.agentId && <small>{tr('客户归属代理', 'Customer agent')} {order.quote.agentId} · {order.quote.agentPricing ? tr('代理渠道', 'Agent price channel') : tr('主站渠道', 'Main store price channel')}</small>}
                        </div> },
                        { title: tr('状态', 'Status'), align: 'center', render: (_, order) => <div className="admin-product-name">
                            <Tag color={order.status === 'DELIVERED' ? 'success' : order.status === 'REVIEW' ? 'warning' : 'processing'}>{states[order.status] ?? order.status}</Tag>
                            {order.reviewReason && <small>{reasons[order.reviewReason] ?? order.reviewReason}</small>}
                            {order.reviewReason === 'PAYMENT_AMOUNT_MISMATCH' && <small>{tr('请核对支付宝商户流水。', 'Reconcile this transaction in the Alipay merchant console.')}</small>}
                        </div> },
                        { title: tr('下单时间', 'Ordered at'), render: (_, order) =>
                            <time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleString(chinese ? 'zh-CN' : 'en')}</time> },
                        { title: tr('零售金额', 'Retail total'), align: 'right', render: (_, order) =>
                            <span className="money">{order.quote.currency} {Number(order.quote.total).toFixed(2)}</span> },
                        { title: tr('采购报价 / 实扣', 'Quoted / actual cost'), align: 'right', render: (_, order) => <div className="admin-product-name">
                            <span className="money">{order.quote.cost}</span> / <span className="money">{order.procurementAmount ?? '—'}</span>
                            {order.procurementNeedsReview && <small>{order.procurementAmount ? tr('采购实扣超额', 'Supplier debit over budget') : tr('采购实扣待核对', 'Supplier debit unconfirmed')}</small>}
                        </div> },
                        { title: tr('操作', 'Actions'), width: 220, render: (_, order) => <div className="admin-row-actions admin-end-actions">
                            <Button size="small" onClick={() => setReferenceId(order.id)}>{tr('查看流水', 'View references')}</Button>
                            {(order.payment?.paidAt || order.payment?.reportedAmount) && (order.status === 'REVIEW' ||
                                (order.payment.provider !== 'SANDBOX' && ['PAID', 'RECONCILING', 'DELIVERED'].includes(order.status)) ||
                                (order.procurementNeedsReview && ['DELIVERED', 'REFUNDED'].includes(order.status))) &&
                                <Button size="small" type="primary" onClick={() => setReviewing(order)}>{tr('处理订单', 'Manage order')}</Button>}
                        </div> }
                    ]} />
                <div className="operations-toolbar">
                    <Button disabled={cursors.length < 2 || orders.isFetching || changingFilters} onClick={() => startTransition(() => setCursors(old => old.slice(0, -1)))}>{tr('上一页', 'Previous')}</Button>
                    <span aria-live="polite">{tr('第', 'Page')} {cursors.length} {chinese && '页'}</span>
                    <Button disabled={!orders.data.next || orders.isFetching || changingFilters} onClick={() => {
                        const next = orders.data?.next
                        if (next) startTransition(() => setCursors(old => [...old, next]))
                    }}>{tr('下一页', 'Next')}</Button>
                </div>
            </>}
        </Card>
    )
}
