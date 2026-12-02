import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card } from '@dayu/ui'
import { ApiError, request, type Order } from '../lib/api'
import { coverUrl, getProduct } from '../lib/catalog'
import { useSession } from '../lib/session'
import { checkoutQuantity, signInLink } from '../lib/checkout'
import { Heading, Result, useServiceText } from '../components/ServicePieces'

type Quote = { quoteId: string; total: string; currency: string; expiresAt: string }

export function Product() {
    const { t, locale } = useServiceText()
    const zh = locale === 'zh'
    const params = useParams()
    const navigate = useNavigate()
    const cache = useQueryClient()
    const session = useSession()
    const categoryId = Number(params.categoryId)
    const itemId = Number(params.itemId)
    const valid = Number.isSafeInteger(categoryId) && categoryId > 0 && Number.isSafeInteger(itemId) && itemId > 0
    const details = useQuery({ queryKey: ['product', itemId], queryFn: () => getProduct(itemId), enabled: valid })
    const product = details.data?.category_id === categoryId ? details.data : null
    const image = coverUrl(product?.cover)
    const [search] = useSearchParams()
    const [quantity, setQuantity] = useState(() => checkoutQuantity(search.get('quantity')))
    const [expired, setExpired] = useState(false)
    const loginUrl = signInLink(`/product/${categoryId}/${itemId}?quantity=${quantity}`)
    const quote = useMutation({ mutationFn: () => request<Quote>('/quotes', { productId: itemId, quantity }) })
    const order = useMutation({
        mutationFn: (value: Quote) => request<Order>('/orders', { quoteId: value.quoteId }, value.quoteId),
        onSuccess: (created) => {
            cache.setQueryData(['shop-orders', session.data?.id, 'detail', created.id], created)
            void cache.invalidateQueries({ queryKey: ['shop-orders', session.data?.id, 'list'] })
            navigate('/orders?id=' + encodeURIComponent(created.id))
        }
    })
    const expiration = quote.data?.expiresAt
    useEffect(() => {
        if (!expiration) return
        const timeout = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(expiration) - Date.now()))
        return () => window.clearTimeout(timeout)
    }, [expiration])
    const issue = order.error ?? quote.error
    const needsLogin = issue instanceof ApiError && issue.code === 401
    const quoteRejected = issue instanceof ApiError && [404, 409].includes(issue.code)
    const submissionUncertain = order.isError && !needsLogin && !quoteRejected
    function submit(event: FormEvent) {
        event.preventDefault()
        if (!session.data || order.isPending || quote.isPending || submissionUncertain) return
        setExpired(false)
        order.reset()
        quote.mutate()
    }
    return (
        <>
            <Heading title={t.productTitle} />
            <Link className="back-link" to="/#catalog">
                {t.productBack}
            </Link>
            <Result
                loading={details.isPending && valid}
                error={details.error}
                retry={() => void details.refetch()}
                empty={!valid || (details.isSuccess && !product)}
                emptyText={t.productMissing}
            >
                {product && (
                    <Card className="service-card product-detail">
                        {image && (
                            <div className="detail-cover">
                                <img
                                    src={image}
                                    alt=""
                                    onError={(event) => {
                                        event.currentTarget.hidden = true
                                    }}
                                />
                            </div>
                        )}
                        <h2>{product.name}</h2>
                        <p>
                            {zh ? '单价' : 'Unit price'} {product.currency} {product.price}
                        </p>
                        {Boolean(product.tags?.length) && <p>{product.tags?.join(' · ')}</p>}
                        {product.stock != null && (
                            <p>
                                {zh ? '库存' : 'Stock'} {product.stock}
                            </p>
                        )}
                        {product.deliveryWay != null && (
                            <p>{product.deliveryWay === 0 ? (zh ? '自动发货' : 'Automatic delivery') : zh ? '人工发货' : 'Manual delivery'}</p>
                        )}
                        {product.description && <p style={{ whiteSpace: 'pre-line' }}>{product.description}</p>}
                        <form className="service-form" onSubmit={submit}>
                            <label>
                                {t.productQuantity}
                                <input
                                    type="number"
                                    min="1"
                                    max="99"
                                    step="1"
                                    required
                                    disabled={quote.isPending || order.isPending || submissionUncertain}
                                    value={quantity}
                                    onChange={(event) => {
                                        setQuantity(Number(event.target.value))
                                        quote.reset()
                                        order.reset()
                                    }}
                                />
                            </label>
                            {session.isSuccess && !needsLogin ? (
                                <button className="secondary-button" disabled={quote.isPending || order.isPending || submissionUncertain}>
                                    {zh ? '获取报价' : 'Get quote'}
                                </button>
                            ) : (
                                (session.isError || needsLogin) && <Link to={loginUrl}>{zh ? '登录后下单' : 'Sign in to order'}</Link>
                            )}
                            {quote.data && (
                                <>
                                    <p>
                                        {quote.data.currency} {quote.data.total}
                                    </p>
                                    <p>
                                        {zh ? '报价有效期至' : 'Quote expires'} {new Date(quote.data.expiresAt).toLocaleTimeString()}
                                    </p>
                                    <button
                                        type="button"
                                        className="button-primary"
                                        disabled={quote.isPending || order.isPending || needsLogin || quoteRejected || (expired && !order.isError)}
                                        onClick={() => {
                                            if (quote.data) order.mutate(quote.data)
                                        }}
                                    >
                                        {order.isError && !quoteRejected ? (zh ? '重试提交' : 'Retry order') : zh ? '确认下单' : 'Place order'}
                                    </button>
                                </>
                            )}
                            {((expired && !submissionUncertain) || quoteRejected) && (
                                <p role="status">{zh ? '报价已失效，请重新获取报价。' : 'Quote expired. Request a new quote.'}</p>
                            )}
                            {issue && !needsLogin && !quoteRejected && (
                                <p role="alert">
                                    {submissionUncertain
                                        ? zh
                                            ? '提交结果未确认，请重试原订单。'
                                            : 'Order submission is unconfirmed. Retry the same order.'
                                        : t.error}
                                </p>
                            )}
                        </form>
                    </Card>
                )}
            </Result>
        </>
    )
}
