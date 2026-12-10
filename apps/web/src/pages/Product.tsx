import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, ArrowUpRight, Minus, Package, Plus, Zap } from 'lucide-react'
import { Button, Input, InputNumber, Radio } from 'antd'
import { Card } from '@dayu/ui'
import { ProductDescription } from '../components/ProductDescription'
import { DialogClose } from '../components/DialogClose'
import { ApiError, request, type Order } from '../lib/api'
import { coverUrl, getProduct, type Product as CatalogProduct } from '../lib/catalog'
import { categoryCover } from '../lib/productCover'
import { useSession } from '../lib/session'
import { useInvitation } from '../lib/invitation'
import { checkoutQuantity, orderPath, purchaseAcknowledgement, signInLink } from '../lib/checkout'
import { Result, useServiceText } from '../components/ServicePieces'
import './product.css'

type Quote = { quoteId: string; race?: string; idempotencyKey?: string; unitPrice: string; total: string; currency: string; expiresAt: string }
type PendingOrder = Quote & { quantity: number; acknowledgement?: string }

export function Product() {
    const session = useSession()
    const location = useLocation()
    const state = location.state as { product?: CatalogProduct } | null
    return <ProductDetails key={location.key + (session.data?.id ?? '')} session={session} preview={state?.product} />
}

function ProductDetails({ session, preview }: { session: ReturnType<typeof useSession>; preview?: CatalogProduct }) {
    const { t, locale } = useServiceText()
    const zh = locale === 'zh'
    const params = useParams()
    const navigate = useNavigate()
    const cache = useQueryClient()
    const view = useId()
    const categoryId = Number(params.categoryId)
    const itemId = Number(params.itemId)
    const invite = useInvitation()
    const ref = session.data ? '' : invite.get('ref') || ''
    const valid = Number.isSafeInteger(categoryId) && categoryId > 0 && Number.isSafeInteger(itemId) && itemId > 0
    const details = useQuery({
        queryKey: ['product', session.data?.id, ref, itemId], queryFn: () => getProduct(itemId, ref),
        enabled: valid && !session.isPending, refetchOnMount: 'always', refetchOnWindowFocus: false
    })
    const loading = valid && details.isPending
    const product = details.data?.category_id === categoryId ? details.data : null
    const checkoutAvailable = product?.checkoutAvailable === true
    const loadingPreview = loading && preview?.id === itemId && preview.category_id === categoryId ? preview : null
    const summary = product ?? loadingPreview
    const artwork = summary && categoryCover(summary.categoryName ?? '', summary.name)
    const image = artwork || coverUrl(summary?.cover)
    const title = summary?.name.match(/^(.+?)\s*(【[^】]+】)$/u)
    const hasDescription = Boolean(product?.description || product?.descriptionMarkup)

    const previousKey = 'dayu.selected-price.' + itemId
    const [previous] = useState(() => {
        try { return sessionStorage.getItem(previousKey) } catch { return null }
    })
    useEffect(() => {
        if (session.data) { try { sessionStorage.removeItem(previousKey) } catch { /* storage unavailable */ } }
    }, [session.data, previousKey])
    const [search] = useSearchParams()
    const submissionKey = session.data && `dayu.pending-order.${session.data.id}.${itemId}`
    const [submission, setSubmission] = useState<PendingOrder | null>(() => {
        try { return submissionKey ? JSON.parse(sessionStorage.getItem(submissionKey) ?? 'null') as PendingOrder | null : null } catch { return null }
    })
    const [race, setRace] = useState(() => submission?.race ?? search.get('race') ?? '')
    const options = product?.options ?? []
    const selectedOption = options.find(option => option.race === race && option.available !== false)
    const [quantity, setQuantity] = useState(() => submission?.quantity ?? checkoutQuantity(search.get('quantity')))
    const [quoteQuantity, setQuoteQuantity] = useState(quantity)
    const [quoteVersion, setQuoteVersion] = useState(0)
    const [priorQuote, setPriorQuote] = useState<Quote | null>(null)
    const dialog = useRef<HTMLDialogElement>(null)
    const [review, setReview] = useState<{ quoteId: string; text: string } | null>(null)
    const validQuantity = Number.isInteger(quantity) && quantity >= 1 && quantity <= 99

    useEffect(() => {
        const timeout = window.setTimeout(() => setQuoteQuantity(quantity), 250)
        return () => window.clearTimeout(timeout)
    }, [quantity])

    function saveSubmission(value: PendingOrder | null) {
        setSubmission(value)
        if (!submissionKey) return
        try {
            if (value) sessionStorage.setItem(submissionKey, JSON.stringify(value))
            else sessionStorage.removeItem(submissionKey)
        } catch { /* storage unavailable */ }
    }
    function refreshQuote(previousQuote: Quote) {
        setPriorQuote(previousQuote)
        setQuoteVersion(version => version + 1)
    }

    const order = useMutation({
        mutationFn: (value: PendingOrder) =>
            request<Order>('/orders', { quoteId: value.quoteId, acknowledgement: value.acknowledgement }, value.idempotencyKey ?? value.quoteId),
        onSuccess: (created) => {
            saveSubmission(null)
            cache.setQueryData(['shop-orders', session.data?.id, 'detail', created.id], created)
            void cache.invalidateQueries({ queryKey: ['shop-orders', session.data?.id, 'list'] })
            navigate(orderPath(created.id))
        },
        onError: (failure, value) => {
            if (failure instanceof ApiError && ([404, 409].includes(failure.code) || (failure.code === 400 && !value.acknowledgement) ||
                (failure.code === 503 && failure.message === 'Payment provider is not configured'))) {
                saveSubmission(null)
                refreshQuote(value)
                void details.refetch()
            }
        }
    })
    const matchedQuantity = validQuantity && quoteQuantity === quantity
    const canQuote = matchedQuantity && (!options.length || Boolean(selectedOption))
    const quote = useQuery({
        queryKey: ['product-quote', view, itemId, quoteQuantity, selectedOption?.race, quoteVersion],
        queryFn: () => request<Quote>('/quotes', { productId: itemId, quantity: quoteQuantity, race: selectedOption?.race }),
        enabled: checkoutAvailable && !details.isFetching && session.isSuccess && canQuote && !submission && !order.isSuccess,
        retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, staleTime: Infinity, gcTime: 0
    })
    const latestQuote = canQuote ? quote.data : undefined
    useEffect(() => {
        if (!latestQuote || submission || order.isPending) return
        const expiry = Date.parse(latestQuote.expiresAt)
        if (!Number.isFinite(expiry)) return
        const timeout = window.setTimeout(() => {
            setPriorQuote(latestQuote)
            setQuoteVersion(version => version + 1)
        }, Math.max(0, expiry - Date.now()))
        return () => window.clearTimeout(timeout)
    }, [latestQuote, submission, order.isPending])

    const activeQuote = latestQuote && !quote.isFetching && Date.parse(latestQuote.expiresAt) > Date.now() ? latestQuote : undefined
    const displayedQuote = submission ?? activeQuote
    const quoteError = canQuote && !submission ? quote.error : null
    const needsLogin = [order.error, quoteError].some(error => error instanceof ApiError && error.code === 401)
    const returnParams = new URLSearchParams({ quantity: String(quantity) })
    if (selectedOption) returnParams.set('race', selectedOption.race)
    const loginUrl = signInLink(`/product/${categoryId}/${itemId}?${returnParams}`)
    const submissionUncertain = Boolean(submission) && !order.isPending && !order.isSuccess && !needsLogin
    const locked = Boolean(submission) || order.isPending || order.isSuccess
    const canSubmit = Boolean(activeQuote && review?.quoteId === activeQuote.quoteId && review.text === purchaseAcknowledgement)
    function closeReview() {
        setReview(null)
        dialog.current?.close()
    }
    useEffect(() => {
        if (review && review.quoteId !== activeQuote?.quoteId) closeReview()
    }, [activeQuote?.quoteId, review])

    function submit(event: FormEvent) {
        event.preventDefault()
        if (!session.isSuccess || needsLogin || order.isPending || order.isSuccess || !displayedQuote) return
        if (submission) {
            order.mutate(submission)
            return
        }
        if (Date.parse(displayedQuote.expiresAt) <= Date.now()) {
            refreshQuote(displayedQuote)
            return
        }
        setReview({ quoteId: displayedQuote.quoteId, text: '' })
        dialog.current?.showModal()
    }
    function placeOrder(event: FormEvent) {
        event.preventDefault()
        if (!canSubmit || !activeQuote || !review || locked || !session.isSuccess) return
        if (Date.parse(activeQuote.expiresAt) <= Date.now()) {
            refreshQuote(activeQuote)
            return
        }
        const pending = { ...activeQuote, quantity, acknowledgement: review.text }
        closeReview()
        saveSubmission(pending)
        order.mutate(pending)
    }
    function updateQuantity(value: number) {
        if (value === quantity) return
        setQuantity(value)
        setPriorQuote(null)
        setQuoteVersion(version => version + 1)
        order.reset()
    }

    const optionPrice = selectedOption?.price ?? product?.price
    const currentPrice = displayedQuote?.unitPrice ?? optionPrice
    const currentCurrency = displayedQuote?.currency ?? product?.currency
    const previousPrice = (session.data && previous) || optionPrice
    const priceChange = !submission && product && (priorQuote && activeQuote
        ? (priorQuote.total !== activeQuote.total || priorQuote.currency !== activeQuote.currency)
            && `${priorQuote.currency} ${priorQuote.total} → ${activeQuote.currency} ${activeQuote.total}`
        : previousPrice && (previousPrice !== currentPrice || product.currency !== currentCurrency)
            && `${product.currency} ${previousPrice} → ${currentCurrency} ${currentPrice}`)

    const confirm = needsLogin ? <Link className="button-primary" to={loginUrl}>{zh ? '重新登录' : 'Sign in again'}</Link> :
        <button type="submit" className="button-primary" disabled={!displayedQuote || order.isPending || order.isSuccess}>
            {order.isPending || order.isSuccess ? (zh ? '正在提交…' : 'Submitting…')
                : submission ? (zh ? '重试原订单' : 'Retry the same order') : (zh ? '确认下单' : 'Place order')}
            <ArrowUpRight aria-hidden="true" />
        </button>
    const total = displayedQuote && <strong className="money">
        <small className="money-currency">{displayedQuote.currency}</small>{displayedQuote.total}
    </strong>
    const submissionMessage = submissionUncertain && <p className="product-order-message" role="alert">
        {zh ? '提交结果未确认，请重试原订单。' : 'Order submission is unconfirmed. Retry the same order.'}
    </p>

    return <div className="product-page">
        <Link className="back-link product-back" to="/catalog"><ArrowLeft aria-hidden="true" /> {t.productBack}</Link>
        {!product && submission && <form className="product-quote" onSubmit={submit}>
            <div><span>{zh ? '应付总额' : 'Order total'}</span>{total}{submissionMessage}</div>
            {confirm}
        </form>}
        {loading || product ? <Card className="product-hero">
            {loading && !image ? <div className="product-art product-art-placeholder skeleton-line" aria-hidden="true" /> :
            <div className={artwork ? 'product-art product-art-cover' : 'product-art'} aria-hidden="true">
                <Package className="product-art-fallback" strokeWidth={1.25} />
                {image && <img src={image} alt="" onError={event => { event.currentTarget.hidden = true }} />}
            </div>}
            <div className="product-summary">
                {summary && <header>
                    <h1>{title ? <>{title[1]} <span>{title[2]}</span></> : summary.name}</h1>
                    {(summary.deliveryWay != null || product?.stock != null || Boolean(summary.tags?.length)) && (
                        <div className="product-facts">
                            {summary.deliveryWay != null && <span>{summary.deliveryWay === 0 ? <Zap aria-hidden="true" /> : <Package aria-hidden="true" />}
                                {summary.deliveryWay === 0 ? (zh ? '自动发货' : 'Automatic delivery') : (zh ? '人工发货' : 'Manual delivery')}
                            </span>}
                            {product?.stock != null && <span>{zh ? '库存' : 'Stock'} {product.stock}</span>}
                            {summary.tags?.map(tag => <span key={tag}>{tag}</span>)}
                        </div>
                    )}
                </header>}
                {loading ? <div className="product-loading list-skeleton" role="status" aria-label={t.loading}>
                    {!summary && <span className="skeleton-line skeleton-heading" />}
                    <span className="skeleton-line product-loading-price" />
                    <span className="skeleton-line product-loading-action" />
                </div> : product && <>
                    {options.length > 0 && <fieldset className="product-option" disabled={locked}>
                        <legend>{zh ? '购买渠道' : 'Purchase option'}</legend>
                        <Radio.Group className="product-option-choices" name={view + '-race'}
                            value={selectedOption?.race ?? ''} disabled={locked} onChange={event => {
                                setRace(event.target.value)
                                setPriorQuote(null)
                                setQuoteVersion(version => version + 1)
                                order.reset()
                            }}>
                            {options.map(option => <Radio className="product-option-choice" key={option.race}
                                value={option.race} disabled={option.available === false}>
                                <span>
                                    <strong>{option.race}</strong>
                                    <small>{`${product.currency} ${option.price}`}{option.available === false && (zh ? ' · 暂停售卖' : ' · Unavailable')}</small>
                                </span>
                            </Radio>)}
                        </Radio.Group>
                    </fieldset>}
                    <div className="product-price" aria-live="polite">
                        <span>{displayedQuote ? (zh ? '应付总额' : 'Order total') : (zh ? '单价' : 'Unit price')}</span>
                        {total || (options.length && !selectedOption
                            ? <small>{zh ? '选择渠道后查看售价' : 'Select an option to see its price'}</small>
                            : <strong className="money"><small className="money-currency">{currentCurrency}</small>{currentPrice}</strong>)}
                        {displayedQuote?.race && <small className="product-price-note">{displayedQuote.race}</small>}
                        {displayedQuote && quantity > 1 && <small className="product-price-note">
                            {zh ? '单价' : 'Unit price'} {currentCurrency} {currentPrice} × {quantity}
                        </small>}
                        {checkoutAvailable && (!options.length || selectedOption) && session.isSuccess && !needsLogin && !displayedQuote && <div className="product-price-state">
                            <small>{options.length > 0 && quoteError instanceof ApiError && quoteError.message === 'Product is unavailable'
                                ? (zh ? '该渠道暂不可购买，请选择其他渠道。' : 'This option is unavailable. Select another option.')
                                : quoteError ? t.error : validQuantity
                                ? (zh ? '正在核对金额…' : 'Checking total…') : (zh ? '请输入有效数量' : 'Enter a valid quantity')}</small>
                            {quoteError && <button type="button" className="secondary-button" onClick={() => void quote.refetch()}>{t.retry}</button>}
                        </div>}
                        {priceChange && <p role="status">{zh ? '价格已更新' : 'Price updated'} · {priceChange}</p>}
                    </div>
                    <form className="product-order" onSubmit={submit}>
                        {(checkoutAvailable || submission) ? <div className="product-purchase-actions">
                            <div className="product-quantity">
                                <label htmlFor="product-quantity">{t.productQuantity}</label>
                                <div className="product-stepper">
                                    <Button type="text" icon={<Minus aria-hidden="true" />} aria-label={zh ? '减少数量' : 'Decrease quantity'}
                                        disabled={locked || quantity <= 1} onClick={() => updateQuantity(Math.max(1, quantity - 1))} />
                                    <InputNumber id="product-quantity" variant="borderless" controls={false} inputMode="numeric"
                                        min={1} max={99} step={1} precision={0} required disabled={locked} value={quantity || null}
                                        onChange={value => updateQuantity(value ?? 0)} />
                                    <Button type="text" icon={<Plus aria-hidden="true" />} aria-label={zh ? '增加数量' : 'Increase quantity'}
                                        disabled={locked || quantity >= 99} onClick={() => updateQuantity(Math.min(99, quantity + 1))} />
                                </div>
                            </div>
                            {session.isSuccess ? confirm : <Link to={loginUrl} className="button-primary" onClick={() => {
                                try { sessionStorage.setItem(previousKey, optionPrice ?? product.price) } catch { /* storage unavailable */ }
                            }}>
                                {zh ? '登录后下单' : 'Sign in to order'} <ArrowUpRight aria-hidden="true" />
                            </Link>}
                        </div> : <p>{product.checkoutNotice === 'UNSUPPORTED_OPTIONS'
                            ? (zh ? '此商品需要额外的上游规格或信息，暂不可下单。' : 'This product requires additional supplier options or information and cannot be ordered yet.')
                            : product.checkoutNotice === 'SUPPLIER_UNAVAILABLE'
                              ? (zh ? '暂时无法核对上游价格或库存，请稍后再试。' : 'Supplier price or stock could not be verified. Try again later.')
                              : product.checkoutNotice === 'OPTIONS_UNAVAILABLE'
                                ? (zh ? '暂无可售渠道。' : 'No options are available.')
                                : (zh ? '在线购买暂未开放' : 'Online purchasing is currently unavailable')}</p>}
                        {submissionMessage}
                        {product.sellerName && <p>{zh ? '销售主体' : 'Seller'} · {product.sellerName}</p>}
                        {product.salesTerms && <details><summary>{zh ? '购买条件' : 'Purchase terms'}</summary><p>{product.salesTerms}</p></details>}
                        {product.refundTerms && <details><summary>{zh ? '退款规则' : 'Refund terms'}</summary><p>{product.refundTerms}</p></details>}
                    </form>
                    {hasDescription && <button type="button" className="product-description-link"
                        onClick={() => document.getElementById('product-description')?.scrollIntoView({ block: 'start' })}>
                        {zh ? '查看商品说明' : 'Read product details'} <ArrowDown aria-hidden="true" />
                    </button>}
                </>}
            </div>
        </Card> : <Result loading={false} error={details.error} retry={() => void details.refetch()} empty emptyText={t.productMissing}>{null}</Result>}
        {hasDescription && product && <section className="surface-card product-description" id="product-description" aria-labelledby="product-description-title">
            <h2 id="product-description-title">{zh ? '商品说明' : 'Product details'}</h2>
            <ProductDescription markup={product.descriptionMarkup} text={product.description} tableLabel={zh ? '商品说明表格' : 'Product details table'} />
        </section>}
        <dialog ref={dialog} className="checkout-dialog purchase-dialog glass-dialog-panel" aria-labelledby="purchase-review-title" onCancel={event => {
            event.preventDefault()
            closeReview()
        }}>
            <div className="checkout-dialog-content">
                <div className="dialog-heading">
                    <h2 id="purchase-review-title">{zh ? '购买前请阅读' : 'Before you buy'}</h2>
                    <DialogClose label={zh ? '关闭' : 'Close'} onClose={closeReview} />
                </div>
                <p>{zh ? '请先阅读商品说明、购买条件和退款规则，并核对购买数量及应付金额。' : 'Review the product description, purchase terms and refund policy. Check the quantity and total before submitting.'}</p>
                {hasDescription && <button type="button" className="secondary-button" onClick={() => {
                    closeReview()
                    document.getElementById('product-description')?.scrollIntoView({ block: 'start' })
                }}>{zh ? '查看商品说明' : 'Read product details'} <ArrowDown aria-hidden="true" /></button>}
                {product?.salesTerms && <details><summary>{zh ? '购买条件' : 'Purchase terms'}</summary><p>{product.salesTerms}</p></details>}
                {product?.refundTerms && <details><summary>{zh ? '退款规则' : 'Refund policy'}</summary><p>{product.refundTerms}</p></details>}
                {product && <div className="purchase-review-total">
                    <span>{product.name}{activeQuote?.race && ' · ' + activeQuote.race} × {quantity}</span><strong className="money">{activeQuote?.currency} {activeQuote?.total}</strong>
                </div>}
                <form className="service-form" onSubmit={placeOrder}>
                    <label htmlFor="purchase-review-acknowledgement">{zh ? '请完整输入下方确认语' : 'Enter the exact confirmation phrase below'}</label>
                    <strong id="purchase-review-phrase">{purchaseAcknowledgement}</strong>
                    <Input id="purchase-review-acknowledgement" autoComplete="off" aria-describedby="purchase-review-phrase" required
                        value={review?.text ?? ''} onChange={event => {
                            const text = event.target.value
                            setReview(current => current && { ...current, text })
                        }} />
                    <div className="purchase-review-actions button-pair">
                        <button type="button" className="secondary-button" onClick={closeReview}>{zh ? '取消' : 'Cancel'}</button>
                        <button type="submit" className="button-primary" disabled={!canSubmit}>{zh ? '提交订单' : 'Submit order'}</button>
                    </div>
                </form>
            </div>
        </dialog>
    </div>
}
