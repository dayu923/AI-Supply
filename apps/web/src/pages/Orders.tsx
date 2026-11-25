import { useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Card } from '@dayu/ui'
import { getAfterSale, getBills, getGroupBuys, getPurchaseRecords, getRechargePayments, getReservations, queryOrders, type Order } from '../api'
import { zh } from '../serviceCopy'
import { useSession } from '../session'
import { CountCard, Heading, PagedList, Result, Tabs, useServiceText } from './ServicePieces'

type Tab = 'search' | 'purchases' | 'bills' | 'reservations' | 'groups' | 'afterSale' | 'recharge'

function OrderRow({ order, t }: { order: Order; t: typeof zh }) {
  return <div className="service-row">
    <strong>{order.commodity?.name || t.item}</strong>
    <span>{t.orderNo}: {order.trade_no}</span>
    <span>{t.amount}: ¥{order.amount} · {t.status}: {order.status}</span>
    <small>{order.create_time}</small>
  </div>
}

function SearchOrders() {
  const { t } = useServiceText()
  const [keyword, setKeyword] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [page, setPage] = useState(1)
  const query = useQuery({ queryKey: ['order-search', submitted, page], queryFn: () => queryOrders(submitted, page), enabled: Boolean(submitted), retry: false, gcTime: 0 })
  function submit(event: FormEvent) { event.preventDefault(); setPage(1); setSubmitted(keyword.trim()) }
  return <>
    <form className="service-form inline-form" onSubmit={submit}><label>{t.searchKeyword}<input required value={keyword} onChange={event => setKeyword(event.target.value)} /></label><button className="button-primary">{t.search}</button></form>
    {submitted && <Result list loading={query.isPending} error={query.error} retry={() => void query.refetch()} empty={page === 1 && query.data?.list.length === 0}>
      <Card className="service-card"><div className="result-count">{t.total(query.data?.total ?? 0)}</div><div className="result-list">{query.data?.list.map(order => <OrderRow key={order.trade_no} order={order} t={t} />)}</div><div className="pagination"><button disabled={page === 1} onClick={() => setPage(page - 1)}>{t.previous}</button><span>{page}</span><button disabled={page * 10 >= (query.data?.total ?? 0)} onClick={() => setPage(page + 1)}>{t.next}</button></div></Card>
    </Result>}
  </>
}

function AfterSaleSearch() {
  const { t } = useServiceText()
  const [tradeNo, setTradeNo] = useState('')
  const [password, setPassword] = useState('')
  const query = useMutation({ mutationFn: () => getAfterSale(tradeNo.trim(), password) })
  return <><form className="service-form inline-form" onSubmit={event => { event.preventDefault(); query.mutate() }}><label>{t.orderNo}<input required value={tradeNo} onChange={event => { setTradeNo(event.target.value); query.reset() }} /></label><label>{t.guestPassword}<input type="password" value={password} onChange={event => { setPassword(event.target.value); query.reset() }} /></label><button className="button-primary" disabled={query.isPending}>{t.afterSaleCheck}</button></form>
    {(query.isPending || query.isError || query.data) && <Result loading={query.isPending} error={query.error} retry={() => query.mutate()}><Card className="service-card"><strong>{query.data?.can_apply ? t.afterSaleAvailable : t.afterSaleUnavailable}</strong><p>{query.data?.reason}</p><p>{query.data?.notice}</p><p>{query.data?.email_notice}</p></Card></Result>}
  </>
}

function GroupBuys() {
  const { t } = useServiceText()
  const query = useQuery({ queryKey: ['group-buys'], queryFn: getGroupBuys, retry: false, gcTime: 0 })
  return <Result list loading={query.isPending} error={query.error} retry={() => void query.refetch()} empty={query.data?.length === 0}><CountCard count={query.data?.length ?? 0} note={t.readOnlyList} /></Result>
}

function RechargeMethods() {
  const { t } = useServiceText()
  const query = useQuery({ queryKey: ['recharge-payments'], queryFn: getRechargePayments, retry: false, gcTime: 0 })
  return <Result loading={query.isPending} error={query.error} retry={() => void query.refetch()} empty={query.data?.length === 0}><Card className="service-card"><div className="payment-list">{query.data?.map(method => <span key={method.id}>{method.name}</span>)}</div><p className="muted-note">{t.rechargeNote}</p></Card></Result>
}

export function Orders() {
  const session = useSession()
  return <Result list loading={session.isPending} error={session.error} retry={() => void session.refetch()}><OrdersContent /></Result>
}

function OrdersContent() {
  const { t } = useServiceText()
  const [tab, setTab] = useState<Tab>('search')
  return <><Heading title={t.ordersTitle} intro={t.ordersIntro} /><Tabs active={tab} onChange={setTab} items={[
    { key: 'search', label: t.orderSearch }, { key: 'purchases', label: t.purchases }, { key: 'bills', label: t.bills }, { key: 'reservations', label: t.reservations }, { key: 'groups', label: t.groups }, { key: 'afterSale', label: t.afterSale }, { key: 'recharge', label: t.recharge },
  ]} />
    {tab === 'search' && <SearchOrders />}
    {tab === 'purchases' && <PagedList id="purchases" load={getPurchaseRecords} renderItem={(item, index) => <OrderRow key={`${item.trade_no}-${index}`} order={item} t={t} />} />}
    {tab === 'bills' && <PagedList id="bills" load={getBills} />}
    {tab === 'reservations' && <PagedList id="reservations" load={getReservations} />}
    {tab === 'groups' && <GroupBuys />}
    {tab === 'afterSale' && <AfterSaleSearch />}
    {tab === 'recharge' && <RechargeMethods />}
  </>
}
