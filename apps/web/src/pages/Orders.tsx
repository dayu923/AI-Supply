import { useEffect, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, QrCode } from 'lucide-react'
import { ApiError, request, type Order } from '../lib/api'
import { useSession } from '../lib/session'
import { checkoutReturn, orderPath, signInLink } from '../lib/checkout'
import { Result, useServiceText } from '../components/ServicePieces'
import './orders.css'

function awaitingPayment(order: Order) {
    return order.status === 'AWAITING_PAYMENT' && !order.paymentClosed && Date.parse(order.expiresAt) > Date.now()
}

function usePaymentExpiry(orders: Order[]) {
    const [, redraw] = useState(0)
    const deadline = orders.reduce((next, order) => awaitingPayment(order) ? Math.min(next, Date.parse(order.expiresAt)) : next, Infinity)
    useEffect(() => {
        if (!Number.isFinite(deadline)) return
        const timer = window.setTimeout(() => redraw(value => value + 1), Math.max(0, deadline - Date.now()))
        return () => window.clearTimeout(timer)
    }, [deadline])
}

function Status({ order, zh }: { order: Order; zh: boolean }) {
    const labels = zh
        ? { AWAITING_PAYMENT: '待付款', PAID: '已付款', RECONCILING: '采购核对中', DELIVERED: '已交付', REVIEW: '待人工处理', REFUNDED: '已退款' }
        : { AWAITING_PAYMENT: 'Awaiting payment', PAID: 'Paid', RECONCILING: 'Checking fulfillment', DELIVERED: 'Delivered', REVIEW: 'Under review', REFUNDED: 'Refunded' }
    const expired = order.status === 'AWAITING_PAYMENT' && !awaitingPayment(order)
    return <span className="order-status" data-state={expired ? 'EXPIRED' : order.status}>
        {expired ? (order.paymentClosed ? (zh ? '支付已关闭' : 'Payment closed') : (zh ? '付款已过期' : 'Payment expired')) : labels[order.status]}
    </span>
}

function Total({ order }: { order: Order }) {
    return <strong className="money"><small className="money-currency">{order.currency}</small>{order.total}</strong>
}

function PaymentDetails({ order, zh, refresh }: { order: Order; zh: boolean; refresh: () => void }) {
    usePaymentExpiry([order])
    const payment = useMutation({
        mutationFn: () => request<{ checkoutUrl?: string }>(orderPath(order.id) + '/payments', {}, order.id),
        onSuccess: ({ checkoutUrl }) => {
            if (checkoutUrl) window.location.assign(checkoutUrl)
            else refresh()
        }
    })
    const delivery = useMutation({ mutationFn: () => request<{ content: string }>(orderPath(order.id) + '/delivery') })
    const payable = awaitingPayment(order)
    return <div className="order-details-grid">
        <section className="surface-card order-panel">
            <header><h2>{zh ? '订单信息' : 'Order information'}</h2><Status order={order} zh={zh} /></header>
            <h3>{order.name}</h3>
            {order.race && <p>{order.race}</p>}
            <dl>
                <div><dt>{zh ? '订单号' : 'Order ID'}</dt><dd>{order.id}</dd></div>
                <div><dt>{zh ? '数量' : 'Quantity'}</dt><dd>{order.quantity}</dd></div>
                {payable && <div><dt>{zh ? '付款截止' : 'Pay by'}</dt><dd><time dateTime={order.expiresAt}>
                    {new Date(order.expiresAt).toLocaleString(zh ? 'zh-CN' : 'en')}
                </time></dd></div>}
            </dl>
            {order.status === 'DELIVERED' && <>
                <button className="secondary-button" disabled={delivery.isPending} onClick={() => delivery.mutate()}>
                    {zh ? '查看交付内容' : 'View delivery'}
                </button>
                {delivery.data && <pre className="order-delivery">{delivery.data.content}</pre>}
                {delivery.isError && <p role="alert">{zh ? '交付内容加载失败，请重试。' : 'Could not load delivery. Try again.'}</p>}
            </>}
        </section>
        <section className="surface-card order-panel order-payment">
            <h2>{payable ? (zh ? '应付金额' : 'Total due') : (zh ? '订单金额' : 'Order total')}</h2>
            <Total order={order} />
            {!!order.refundedQuantity && <p>
                {zh ? '已退款' : 'Refunded'} <strong className="money">{order.currency} {order.refundedAmount}</strong> · {order.refundedQuantity} {zh ? '件' : 'units'}
            </p>}
            {payable && <div className="order-payment-area">
                {order.checkoutAvailable && order.paymentProvider === 'alipay' ? <>
                    <QrCode size={26} aria-hidden="true" />
                    <h3>{zh ? '支付宝支付' : 'Pay with Alipay'}</h3>
                    <button className="button-primary" disabled={payment.isPending} onClick={() => payment.mutate()}>
                        {zh ? '前往支付宝收银台' : 'Continue to Alipay'}
                    </button>
                    {order.paymentId && <p>{zh ? '完成付款后，订单状态将自动更新。' : 'The order status will update after payment is confirmed.'}</p>}
                </> : order.checkoutAvailable && order.paymentId ? <><h3>{zh ? '沙箱支付单已创建' : 'Sandbox payment created'}</h3><p>{order.paymentId}</p></>
                    : order.checkoutAvailable ? <>
                        <h3>{zh ? '沙箱支付' : 'Sandbox payment'}</h3>
                        <button className="button-primary" disabled={payment.isPending} onClick={() => payment.mutate()}>
                            {zh ? '创建沙箱支付单' : 'Create sandbox payment'}
                        </button>
                    </> : <>
                        <p>{zh ? '此订单当前无法在线付款。' : 'Online payment is unavailable for this order.'}</p>
                    </>}
                {payment.isError && <p role="alert">{zh ? '创建支付单失败，请重试。' : 'Could not create payment. Try again.'}</p>}
            </div>}
            {!payable && order.status === 'AWAITING_PAYMENT' && <div className="order-payment-area">
                <p>{order.paymentClosed ? (zh ? '此订单的支付单已关闭。' : 'The payment for this order has closed.')
                    : (zh ? '此订单已超过付款期限。' : 'The payment deadline for this order has passed.')}</p>
                <Link className="secondary-button" to="/catalog">{zh ? '返回商品目录' : 'Back to catalog'}</Link>
            </div>}
        </section>
    </div>
}

function OrdersSignIn({ returnTo, zh }: { returnTo: string; zh: boolean }) {
    return <Link className="secondary-button" to={signInLink(returnTo)}>{zh ? '登录查看订单' : 'Sign in to view orders'}</Link>
}

function shouldPoll(order: Order) {
    return (order.status === 'AWAITING_PAYMENT' && !order.paymentClosed && Date.parse(order.expiresAt) > Date.now()) ||
        order.status === 'PAID' || order.status === 'RECONCILING' || order.status === 'REVIEW'
}

export function OrderDetails() {
    const { locale, t } = useServiceText()
    const zh = locale === 'zh'
    const session = useSession()
    const { orderId = '' } = useParams()
    const path = orderPath(orderId)
    const [search, setSearch] = useSearchParams()
    useEffect(() => {
        if (search.has('out_trade_no') || search.has('sign')) setSearch({}, { replace: true })
    }, [search, setSearch])
    const detail = useQuery({
        queryKey: ['shop-orders', session.data?.id, 'detail', orderId],
        enabled: session.isSuccess && Boolean(orderId), queryFn: () => request<Order>(path),
        refetchOnMount: 'always', refetchInterval: query => query.state.data && shouldPoll(query.state.data) ? 10_000 : false
    })
    const needsLogin = [session.error, detail.error].some(error => error instanceof ApiError && error.code === 401)
    return <div className="orders-page">
        <Link className="back-link" to="/orders"><ArrowLeft aria-hidden="true" /> {zh ? '返回我的订单' : 'Back to my orders'}</Link>
        <h1>{zh ? '订单详情' : 'Order details'}</h1>
        {needsLogin ? <OrdersSignIn returnTo={path} zh={zh} /> : (
            <Result loading={session.isPending || (session.isSuccess && detail.isPending)} error={session.error ?? detail.error}
                retry={() => void (session.isError ? session.refetch() : detail.refetch())} list empty={detail.data == null} emptyText={t.empty}>
                {detail.data && <PaymentDetails key={orderId} order={detail.data} zh={zh} refresh={() => void detail.refetch()} />}
            </Result>
        )}
    </div>
}

export function Orders() {
    const { locale } = useServiceText()
    const zh = locale === 'zh'
    const session = useSession()
    const [search] = useSearchParams()
    const oldId = search.get('id')
    const orders = useInfiniteQuery({
        queryKey: ['shop-orders', session.data?.id, 'list'],
        enabled: session.isSuccess && !oldId,
        initialPageParam: '',
        queryFn: ({ pageParam }) => request<{ items: Order[]; nextCursor: string | null }>('/orders' + (pageParam ? '?' + new URLSearchParams({ cursor: pageParam }) : '')),
        getNextPageParam: page => page.nextCursor ?? undefined,
        refetchOnMount: 'always',
        refetchInterval: query => query.state.data?.pages.some(page => page.items.some(shouldPoll)) ? 10_000 : false
    })
    const items = orders.data?.pages.flatMap(page => page.items)
    usePaymentExpiry(items ?? [])
    if (oldId) return <Navigate replace to={checkoutReturn('/orders?' + new URLSearchParams({ id: oldId }))} />
    const title = zh ? '我的订单' : 'My orders'
    const columns = zh ? ['商品', '数量', '金额', '状态', '操作'] : ['Product', 'Quantity', 'Total', 'Status', 'Actions']
    const needsLogin = [session.error, orders.error].some(error => error instanceof ApiError && error.code === 401)
    return <div className="orders-page">
        <h1>{title}</h1>
        {needsLogin ? <OrdersSignIn returnTo="/orders" zh={zh} /> : (
            <Result loading={session.isPending || (session.isSuccess && orders.isPending)} error={session.error ?? orders.error}
                retry={() => void (session.isError ? session.refetch() : orders.refetch())} list empty={items?.length === 0}
                emptyText={zh ? '暂无订单' : 'No orders yet'}>
                <div className="surface-card orders-list">
                    <table role="table" aria-label={title}>
                        <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
                        <tbody>{items?.map(order => <tr key={order.id} role="row">
                            <td role="cell"><Link className="order-product" to={orderPath(order.id)}>{order.name}</Link>{order.race && <small>{order.race}</small>}<small title={order.id}>{order.id}</small></td>
                            <td role="cell" data-label={columns[1]}>{order.quantity}</td>
                            <td role="cell" data-label={columns[2]}><Total order={order} /></td>
                            <td role="cell" data-label={columns[3]}><Status order={order} zh={zh} /></td>
                            <td role="cell" className="order-actions">{order.checkoutAvailable && awaitingPayment(order)
                                ? <Link className="button-primary" to={orderPath(order.id)}>{zh ? '去付款' : 'Pay now'}</Link>
                                : <Link className="secondary-button" to={orderPath(order.id)}>{zh ? '查看详情' : 'View details'}</Link>}
                            </td>
                        </tr>)}</tbody>
                    </table>
                </div>
                {orders.hasNextPage && <button className="secondary-button" disabled={orders.isFetchingNextPage} onClick={() => void orders.fetchNextPage()}>
                    {zh ? '加载更多' : 'Load more'}
                </button>}
            </Result>
        )}
    </div>
}
