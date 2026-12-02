import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { request, type Order } from '../lib/api'
import { useSession } from '../lib/session'
import { signInLink } from '../lib/checkout'
import { Heading, Result, useServiceText } from '../components/ServicePieces'

function OrderCard({ order, zh, refresh }: { order: Order; zh: boolean; refresh: () => void }) {
    const payment = useMutation({ mutationFn: () => request(`/orders/${order.id}/payments`, {}, order.id), onSuccess: refresh })
    const delivery = useMutation({ mutationFn: () => request<{ content: string }>(`/orders/${order.id}/delivery`) })
    const states = zh
        ? { AWAITING_PAYMENT: '待付款', PAID: '已付款', RECONCILING: '采购核对中', DELIVERED: '已交付', REVIEW: '待人工处理' }
        : { AWAITING_PAYMENT: 'Awaiting payment', PAID: 'Paid', RECONCILING: 'Checking fulfillment', DELIVERED: 'Delivered', REVIEW: 'Under review' }
    const expired = order.status === 'AWAITING_PAYMENT' && Date.parse(order.expiresAt) <= Date.now()
    return (
        <article className="surface-card service-card">
            <h2>
                <Link to={'/orders?id=' + encodeURIComponent(order.id)}>{order.name}</Link>
            </h2>
            <p>
                {zh ? '订单号' : 'Order ID'} {order.id}
            </p>
            <p>
                {zh ? '数量' : 'Quantity'} {order.quantity}
            </p>
            <p>
                {order.currency} {order.total} · {expired ? (zh ? '付款已过期' : 'Payment expired') : states[order.status]}
            </p>
            {order.status === 'AWAITING_PAYMENT' &&
                !expired &&
                (order.paymentId ? (
                    <p>
                        {zh ? '沙箱支付单号' : 'Sandbox payment ID'} {order.paymentId}
                    </p>
                ) : order.checkoutAvailable ? (
                    <button className="button-primary" disabled={payment.isPending} onClick={() => payment.mutate()}>
                        {zh ? '创建支付单' : 'Create payment'}
                    </button>
                ) : (
                    <p>{zh ? '在线支付暂未开通。' : 'Online payment is currently unavailable.'}</p>
                ))}
            {order.status === 'DELIVERED' && (
                <button className="secondary-button" disabled={delivery.isPending} onClick={() => delivery.mutate()}>
                    {zh ? '查看交付内容' : 'View delivery'}
                </button>
            )}
            {delivery.data && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{delivery.data.content}</pre>}
            {(payment.isError || delivery.isError) && <p role="alert">{zh ? '请求失败，请重试。' : 'Request failed. Try again.'}</p>}
        </article>
    )
}

export function Orders() {
    const { locale, t } = useServiceText()
    const zh = locale === 'zh'
    const session = useSession()
    const [search] = useSearchParams()
    const orderId = search.get('id')
    const detail = useQuery({
        queryKey: ['shop-orders', session.data?.id, 'detail', orderId],
        enabled: Boolean(session.data && orderId) && !session.isError,
        queryFn: () => request<Order>('/orders/' + encodeURIComponent(orderId ?? '')),
        refetchInterval: 10_000
    })
    const orders = useInfiniteQuery({
        queryKey: ['shop-orders', session.data?.id, 'list'],
        enabled: Boolean(session.data) && !orderId && !session.isError,
        initialPageParam: '',
        queryFn: ({ pageParam }) =>
            request<{ items: Order[]; nextCursor: string | null }>(`/orders${pageParam ? '?cursor=' + encodeURIComponent(pageParam) : ''}`),
        getNextPageParam: (page) => page.nextCursor ?? undefined,
        refetchInterval: 10_000
    })
    const items = orders.data?.pages.flatMap((page) => page.items)
    return (
        <>
            <Heading title={orderId ? (zh ? '订单详情' : 'Order details') : zh ? '我的订单' : 'My orders'} />
            {session.isError ? (
                <Link to={signInLink(orderId ? '/orders?id=' + encodeURIComponent(orderId) : '/orders')}>{zh ? '登录查看订单' : 'Sign in to view orders'}</Link>
            ) : orderId ? (
                <>
                    <Link className="back-link" to="/orders">
                        {zh ? '返回我的订单' : 'Back to my orders'}
                    </Link>
                    <Result loading={detail.isPending} error={detail.error} retry={() => void detail.refetch()}>
                        {detail.data && <OrderCard key={detail.data.id} order={detail.data} zh={zh} refresh={() => void detail.refetch()} />}
                    </Result>
                </>
            ) : (
                <Result loading={orders.isPending} error={orders.error} retry={() => void orders.refetch()} empty={items?.length === 0} emptyText={t.empty}>
                    <div className="service-grid">
                        {items?.map((order) => (
                            <OrderCard key={order.id} order={order} zh={zh} refresh={() => void orders.refetch()} />
                        ))}
                    </div>
                    {orders.hasNextPage && (
                        <button className="secondary-button" disabled={orders.isFetchingNextPage} onClick={() => void orders.fetchNextPage()}>
                            {zh ? '加载更多' : 'Load more'}
                        </button>
                    )}
                </Result>
            )}
        </>
    )
}
