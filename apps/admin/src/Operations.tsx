import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card } from '@dayu/ui'

type Product = { id: number; name: string; upstreamCode: string; price: string; published: boolean }
type Order = {
  id: string; status: string; requestNo: string; tradeNo: string | null; procurementAmount: string | null
  createdAt: string
  quote: { name: string; cost: string; total: string; currency: string }
  payment: { id: string; reference: string | null } | null
}
type Audit = { id: string; operator: string; action: string; details: { id?: number; price?: string; published?: boolean; count?: number }; createdAt: string }

async function request<T>(key: string, path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch('/api/v1/admin/' + path, {
    method,
    headers: { 'X-Admin-Key': key, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  })
  if (!response.ok) throw new Error(String(response.status))
  return response.json() as Promise<T>
}

export function Operations({ page, chinese, accessKey: key, setAccessKey: setKey }: {
  page: 'products' | 'orders' | 'settings'; chinese: boolean; accessKey: string; setAccessKey: (key: string) => void
}) {
  const [filters, setFilters] = useState({ reference: '', status: '' })
  const [showAudit, setShowAudit] = useState(false)
  const client = useQueryClient()
  const tr = (zh: string, en: string) => chinese ? zh : en
  const states: Record<string, string> = {
    AWAITING_PAYMENT: tr('待付款', 'Awaiting payment'),
    PAID: tr('已付款', 'Paid'),
    RECONCILING: tr('采购核对中', 'Reconciling'),
    DELIVERED: tr('已交付', 'Delivered'),
    REVIEW: tr('待人工处理', 'Under review'),
  }
  const catalog = useQuery({ queryKey: ['products'], enabled: !!key && page === 'products', queryFn: () => request<Product[]>(key, 'products') })
  const orders = useQuery({ queryKey: ['orders', filters], enabled: !!key && page === 'orders', queryFn: () => request<Order[]>(key, 'orders?' + new URLSearchParams(filters)) })
  const balance = useQuery({ queryKey: ['balance'], enabled: !!key && page === 'settings', queryFn: () => request<{ shopName: string; balance: string }>(key, 'upstream/balance') })
  const audit = useQuery({ queryKey: ['audit'], enabled: !!key && page === 'products' && showAudit, queryFn: () => request<Audit[]>(key, 'audit') })
  const action = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: object }) => request(key, path, method, body),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })]),
  })
  const result = { products: catalog, orders, settings: balance }[page]
  function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('key')).trim()
    if (!value) return
    client.clear()
    setKey(value)
  }
  function update(event: FormEvent<HTMLFormElement>, product: Product) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const price = String(form.get('price')).trim()
    const published = form.has('published')
    action.mutate({ path: 'products/' + product.id, method: 'PATCH', body: { published, ...(published || (price && price !== '0') ? { price } : {}) } })
  }

  if (!key) return <Card className="operations"><form onSubmit={unlock}>
    <label>{tr('后台访问密钥', 'Admin access key')} <input name="key" type="password" autoComplete="off" required /></label>
    <button>{tr('连接后台', 'Connect')}</button>
  </form></Card>

  return <Card className="operations">
    <div className="operations-toolbar">
      <button type="button" onClick={() => { setKey(''); client.clear(); action.reset() }}>{tr('锁定后台', 'Lock')}</button>
      <button type="button" onClick={() => void result.refetch()}>{tr('刷新', 'Refresh')}</button>
      {page === 'products' && <button disabled={action.isPending} onClick={() => action.mutate({ path: 'catalog/sync', method: 'POST' })}>{tr('同步上游商品', 'Sync upstream catalog')}</button>}
      {page === 'products' && <button type="button" aria-expanded={showAudit} onClick={() => setShowAudit(!showAudit)}>{tr('操作记录', 'Activity log')}</button>}
      {page === 'orders' && <form onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const next = { reference: String(form.get('reference')).trim(), status: String(form.get('status')) }
        if (next.reference === filters.reference && next.status === filters.status) void orders.refetch()
        else setFilters(next)
      }}>
        <input name="reference" aria-label={tr('订单或交易号', 'Order or transaction reference')} placeholder={tr('订单或交易号', 'Order or transaction reference')} />
        <select name="status" aria-label={tr('订单状态', 'Order status')}>
          <option value="">{tr('全部状态', 'All statuses')}</option>
          {Object.entries(states).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </select>
        <button>{tr('查询', 'Search')}</button>
      </form>}
    </div>
    {(result.isFetching || action.isPending) && <p role="status">{tr('处理中…', 'Working…')}</p>}
    {(result.error || action.error) && <p role="alert">{tr('请求失败', 'Request failed')} ({(action.error ?? result.error)?.message})</p>}
    {action.isSuccess && <p role="status">{tr('已保存', 'Saved')}</p>}
    {page === 'products' && showAudit && <section>
      {audit.isFetching && <p role="status">{tr('加载记录…', 'Loading activity…')}</p>}
      {audit.error && <p role="alert">{tr('操作记录加载失败', 'Could not load activity')} ({audit.error.message})</p>}
      {audit.data?.length === 0 && <p>{tr('暂无操作记录。', 'No activity yet.')}</p>}
      {audit.data?.map(entry => <p key={entry.id}>
        <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString(chinese ? 'zh-CN' : 'en')}</time> · {entry.operator} · {entry.action === 'catalog.sync'
          ? tr('同步商品', 'Synced products') + ' ' + entry.details.count
          : tr('更新商品', 'Updated product') + ' #' + entry.details.id + ' · ' + entry.details.price + ' · ' + (entry.details.published ? tr('上架', 'Published') : tr('下架', 'Unpublished'))}
      </p>)}
    </section>}
    {page === 'products' && catalog.data?.map(product => <form className="operations-row" key={product.id + ':' + product.price + ':' + product.published} onSubmit={event => update(event, product)}>
      <strong>{product.name} · {product.upstreamCode}</strong>
      <label>{tr('零售价', 'Retail price')} <input name="price" inputMode="decimal" defaultValue={product.price} /></label>
      <label><input name="published" type="checkbox" defaultChecked={product.published} /> {tr('上架', 'Published')}</label>
      <button disabled={action.isPending}>{tr('保存', 'Save')}</button>
    </form>)}
    {page === 'products' && catalog.data?.length === 0 && <p>{tr('没有商品，请先同步上游。', 'Sync the upstream catalog to import products.')}</p>}
    {page === 'orders' && orders.data?.length === 0 && <p>{tr('没有匹配的订单。', 'No matching orders.')}</p>}
    {page === 'orders' && orders.data?.map(order => <article className="operations-row" key={order.id}>
      <strong>{order.quote.name} · {states[order.status] ?? order.status}</strong>
      <dl>
        <dt>{tr('下单时间', 'Ordered at')}</dt><dd><time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleString(chinese ? 'zh-CN' : 'en')}</time></dd>
        <dt>{tr('零售订单', 'Retail order')}</dt><dd>{order.id}</dd>
        <dt>{tr('支付单 / 流水号', 'Payment ID / reference')}</dt><dd>{order.payment?.id ?? '—'} / {order.payment?.reference ?? '—'}</dd>
        <dt>{tr('采购请求 / 上游单号', 'Procurement request / trade')}</dt><dd>{order.requestNo} / {order.tradeNo ?? '—'}</dd>
        <dt>{tr('零售金额 / 采购报价 / 实际扣款', 'Retail total / quoted cost / actual cost')}</dt>
        <dd>{order.quote.currency} {order.quote.total} / {order.quote.cost} / {order.procurementAmount ?? '—'}</dd>
      </dl>
    </article>)}
    {page === 'settings' && balance.data && <p>{balance.data.shopName} · {tr('上游余额', 'Upstream balance')} {balance.data.balance}</p>}
  </Card>
}
