import { useState, type FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { App, Button, Checkbox, Input, Modal, Select } from 'antd'
import { ClipboardList, ReceiptText } from 'lucide-react'
import { PageLoading } from '../components/PageLoading'
import { ApiError, request } from '../lib/api'
import { DashboardPanel } from './DashboardPanel'
import { useAdminErrorToast } from './useAdminErrorToast'

type Queue = {
    accounts: { userId: string; revision: string; channel: string; user: { email: string } }[]
    claimed: number
    withdrawals: { id: string; channel: string | null; suffix: string | null; status: string; amount: string; handling: 'MINE' | 'OTHER' | 'UNASSIGNED'; previousHandler?: string; user: { email: string } }[]
    nextCursor: string | null
}
type PayoutDetails = { image?: string; owner?: string; number?: string; revision?: string }

export function Settlements({ chinese }: { chinese: boolean }) {
    const tr = (a: string, b: string) => chinese ? a : b
    const { message } = App.useApp()
    const client = useQueryClient()
    const [status, setStatus] = useState<'REQUESTED' | 'PROCESSING'>('REQUESTED')
    const [showRefund, setShowRefund] = useState(false)
    const queue = useInfiniteQuery({
        queryKey: ['settlement-queue', status],
        initialPageParam: '',
        queryFn: ({ pageParam }) => request<Queue>('/admin/settlements?' + new URLSearchParams({ status, withdrawalsOnly: '1', ...(pageParam ? { cursor: pageParam } : {}) })),
        getNextPageParam: page => page.nextCursor ?? undefined
    })
    const verification = useInfiniteQuery({
        queryKey: ['settlement-accounts'], initialPageParam: '',
        queryFn: ({ pageParam }) => request<{ rows: Queue['accounts']; next: string | null }>('/admin/settlements/accounts?' + new URLSearchParams({ cursor: pageParam })),
        getNextPageParam: page => page.next ?? undefined
    })
    const accounts = verification.data?.pages.flatMap(page => page.rows)
    const withdrawals = queue.data?.pages.flatMap(page => page.withdrawals)
    useAdminErrorToast(verification.error, chinese)
    useAdminErrorToast(queue.error, chinese)
    const [view, setView] = useState<(PayoutDetails & { path: string }) | null>(null)
    const action = useMutation({
        mutationFn: async ({ path, body }: { path: string; body: object }) => {
            if (path.endsWith('/details')) {
                const result = await request<PayoutDetails>('/admin/settlements/' + path, body)
                setView({ path, ...result })
            } else {
                await request('/admin/settlements/' + path, body)
                setView(null)
            }
        },
        onSuccess: async (_, { path }) => {
            await Promise.all([
                client.invalidateQueries({ queryKey: ['settlement-queue'] }),
                client.invalidateQueries({ queryKey: ['settlement-accounts'] })
            ])
            if (path === 'refunds') {
                await Promise.all([
                    client.invalidateQueries({ queryKey: ['orders'] }),
                    client.invalidateQueries({ queryKey: ['admin-dashboard'] })
                ])
                setShowRefund(false)
            }
            if (!path.endsWith('/details')) void message.success(tr('记录已更新', 'Record updated'))
        },
        onError: error => void message.error((error instanceof ApiError && errorMessages[error.message]) ||
            tr('操作失败，请刷新并核对状态。', 'Request failed. Refresh and verify the status.'))
    })
    function details(path: string) {
        return <Button size="small" disabled={action.isPending} onClick={() => action.mutate({ path: path+'/details', body: {} })}>{tr('核对收款资料', 'Inspect payment details')}</Button>
    }
    const channelName = (channel: string | null) => channel === 'ALIPAY' ? tr('支付宝', 'Alipay') : channel === 'WECHAT' ? tr('微信', 'WeChat') : tr('历史收款方式', 'Previous payout method')
    const errorMessages: Record<string, string> = {
        'Insufficient settled payout balance': tr('退款冲减后可结算金额不足，无法批准这笔提现。', 'The settled balance is insufficient to approve this payout.'),
        'Transfer amount does not match withdrawal': tr('登记金额与系统原始金额不符，请核对渠道凭证。', 'The entered amount does not match the original record. Check the provider receipt.'),
        'Refund amount does not match the order': tr('登记金额与订单可退金额不符，请核对金额和件数。', 'The entered amount does not match the refundable order amount. Check the amount and units.'),
        'Alipay has not confirmed this refund request': tr('支付宝尚未确认这个退款请求。请确认已在支付宝发起退款，并填写发起时使用的退款请求号。', 'Alipay has not confirmed this refund. Verify it was initiated and enter the request ID used to initiate it.'),
        'Alipay refund does not match this payment': tr('该退款请求与当前支付单不一致，请核对原订单和退款请求号。', 'This refund does not match the payment. Check the order and refund request ID.'),
        'Alipay refund amount does not match the entered amount': tr('登记金额与支付宝确认的退款金额不符，请核对后重试。', 'The entered amount differs from the refund confirmed by Alipay. Check the amount and retry.'),
        'Alipay refund verification is unavailable': tr('暂时无法向支付宝核验退款，请稍后使用同一个退款请求号重试。', 'Alipay refund verification is temporarily unavailable. Retry with the same request ID.'),
        'A paid order is required': tr('没有找到这笔已付款订单，请填写商城订单 ID。', 'No paid order was found. Enter the store order ID.')
    }
    function record(event: FormEvent<HTMLFormElement>, path: string, status?: string, expectedStatus?: string) {
        event.preventDefault()
        const form = event.currentTarget
        const fields = Object.fromEntries(new FormData(form))
        const body = status ? { ...fields, status, expectedStatus } : { ...fields, quantity: Number(fields.quantity) }
        action.mutate({ path, body }, { onSuccess: () => form.reset() })
    }
    return <DashboardPanel id="settlements" title={tr('收益结算', 'Settlements')} icon={<ClipboardList />}
        action={<Button size="small" icon={<ReceiptText />} aria-haspopup="dialog" disabled={action.isPending}
            onClick={() => setShowRefund(true)}>{tr('登记退款', 'Record a refund')}</Button>}>
        {verification.isPending && queue.isPending ? <PageLoading label={tr('正在加载结算…', 'Loading settlements…')} /> :
            <div className="dashboard-settlements">
                <section className="dashboard-queue" aria-labelledby="payout-verification">
                    <div className="dashboard-queue-heading"><h3 id="payout-verification">{tr('收款码核验', 'Verify payout codes')}</h3></div>
                    {verification.isPending && <PageLoading label={tr('加载待核验账户', 'Loading payout accounts')} />}
                    {verification.isError && <Button size="small" onClick={() => void verification.refetch()}>{tr('重试核验列表', 'Reload verification list')}</Button>}
                    {accounts?.map(a => { const path = 'accounts/'+a.userId
                        return <article key={a.userId}><p>{a.user.email} · {channelName(a.channel)}</p>{details(path)}
                        {view?.path === path+'/details' && view.revision === a.revision && view.image && <div>
                            <img className="settlement-qr" src={view.image} alt={tr('待核验收款码', 'Payout code to verify')} />
                            <Button size="small" type="primary" disabled={action.isPending} onClick={() => action.mutate({ path: path+'/verify', body: { revision: a.revision } })}>{tr('确认已核验收款码', 'Confirm code verified')}</Button>
                        </div>}</article>
                    })}{accounts?.length === 0 && <p className="dashboard-empty">{tr('暂无待核验账户', 'No accounts pending review')}</p>}
                    {verification.hasNextPage && <Button loading={verification.isFetchingNextPage} onClick={() => void verification.fetchNextPage()}>{tr('加载更多账户', 'Load more accounts')}</Button>}
                </section>
                <section className="dashboard-queue" aria-labelledby="payout-requests">
                    <div className="dashboard-queue-heading">
                        <h3 id="payout-requests">{tr('提现申请', 'Payout requests')}</h3>
                        <Select size="small" aria-label={tr('提现状态', 'Payout status')} value={status} onChange={value => {
                            setStatus(value)
                            setView(null)
                        }} options={[
                            { value: 'REQUESTED', label: tr('待审核', 'Awaiting approval') },
                            { value: 'PROCESSING', label: tr('处理中', 'Processing') }
                        ]} />
                    </div>
                    {queue.isPending && <PageLoading label={tr('加载提现申请', 'Loading payout requests')} />}
                    {queue.isError && <Button size="small" onClick={() => void queue.refetch()}>{tr('重试提现列表', 'Reload payout list')}</Button>}
                    {Boolean(queue.data?.pages[0]?.claimed) && <p>
                        {tr('已认领待结清', 'Claimed and awaiting settlement')} {queue.data?.pages[0]?.claimed} · {tr('更换管理员前先结清这些提现。', 'Settle these payouts before changing administrators.')}
                    </p>}
                    {withdrawals?.map(w => { const path = 'withdrawals/'+w.id
                        return <article key={w.id}><p>{w.user.email} · <b className="money">{w.amount}</b> · {channelName(w.channel)}{w.suffix && ' · •••• ' + w.suffix}</p>
                            {w.status === 'REQUESTED' && <Button size="small" type="primary" disabled={action.isPending} onClick={() => action.mutate({ path, body: { status: 'PROCESSING' } })}>{tr('审核通过并领取打款', 'Approve and claim payout')}</Button>}
                            {w.status === 'PROCESSING' && w.handling === 'OTHER' && <form onSubmit={event => {
                                event.preventDefault()
                                const data = new FormData(event.currentTarget)
                                action.mutate({ path: path + '/handoff', body: { previousHandler: w.previousHandler, note: data.get('note'), confirmed: data.get('confirmed') === 'on' } })
                            }}>
                                <p>{tr('已由原管理员领取。请先核对渠道转账记录并填写结论。', 'Claimed by the previous administrator. Reconcile transfer records and record the outcome.')}</p>
                                <Input name="note" required maxLength={200} aria-label={tr('交接核对结论', 'Handoff reconciliation result')} placeholder={tr('渠道凭证号与核对结论', 'Provider reference and reconciliation result')} />
                                <Checkbox name="confirmed" value="on" required>{tr('已核对原转账记录', 'Previous transfer records reconciled')}</Checkbox>
                                <Button type="primary" htmlType="submit" loading={action.isPending && action.variables?.path === path + '/handoff'} disabled={action.isPending}>
                                    {tr('确认接手', 'Confirm handoff')}
                                </Button>
                            </form>}
                            {w.status === 'PROCESSING' && w.handling === 'UNASSIGNED' && <form onSubmit={e => record(e,path,'PROCESSING')}>
                                <Input name="note" required maxLength={200} aria-label={tr('历史打款核对结论', 'Previous transfer reconciliation')} placeholder={tr('先核对历史打款结果', 'Reconcile the previous transfer first')} />
                                <Button size="small" type="primary" htmlType="submit" disabled={action.isPending}>{tr('确认核对并领取', 'Confirm and claim')}</Button>
                            </form>}
                            {w.status === 'PROCESSING' && w.handling === 'MINE' && <>{details(path)}{view?.path === path+'/details' && (view.image
                                ? <img className="settlement-qr" src={view.image} alt={tr('申请时的收款码', 'Payout code at the time of request')} />
                                : <p>{view.owner} · {view.number}</p>)}
                                <form onSubmit={e => record(e,path,'PAID')}><Input name="receipt" required placeholder={tr('付款成功回执号','Confirmed transfer reference')}/>
                                    <Input name="amount" required inputMode="decimal" aria-label={tr('实际打款金额', 'Actual transfer amount')} placeholder={tr('实际打款金额', 'Actual transfer amount')} />
                                    <Button size="small" type="primary" htmlType="submit" disabled={action.isPending}>{tr('登记已付款','Record payment')}</Button></form></>}
                            {(w.status === 'REQUESTED' || w.handling === 'MINE') && <form onSubmit={e => record(e,path,'RETURNED',w.status)}><Input name="note" required placeholder={w.status === 'REQUESTED' ? tr('拒绝原因', 'Reason for rejection') : tr('确认打款失败原因', 'Reason for confirmed transfer failure')}/><Button size="small" htmlType="submit" disabled={action.isPending}>{tr('退回并解冻','Return funds')}</Button></form>}
                        </article>
                    })}{withdrawals?.length === 0 && <p className="dashboard-empty">{tr('当前状态暂无提现', 'No requests in this status')}</p>}
                    {queue.hasNextPage && <Button size="small" loading={queue.isFetchingNextPage} onClick={() => void queue.fetchNextPage()}>{tr('加载更多', 'Load more')}</Button>}
                </section>
            </div>}
        <Modal open={showRefund} destroyOnHidden title={tr('登记已完成的退款', 'Record confirmed refund')}
            okText={tr('登记并冲减收益', 'Record refund and reverse earnings')} cancelText={tr('取消', 'Cancel')}
            confirmLoading={action.isPending} closable={{ disabled: action.isPending }} keyboard={!action.isPending}
            okButtonProps={{ htmlType: 'submit', form: 'dashboard-refund-form' }} cancelButtonProps={{ disabled: action.isPending }}
            onCancel={() => { if (!action.isPending) setShowRefund(false) }}>
            <p className="dashboard-meta">{tr('支付宝订单请先暂停履约，再到支付宝退款。登记时填写支付宝退款请求号。', 'Pause fulfillment before refunding in Alipay, then record the Alipay refund request ID.')}</p>
            <form id="dashboard-refund-form" className="dashboard-refund-form" onSubmit={event => {
                if (action.isPending) event.preventDefault()
                else record(event, 'refunds')
            }}>
                <label>{tr('原订单 ID', 'Order ID')}<Input name="orderId" required /></label>
                <label>{tr('退款请求号或模拟退款凭证号', 'Refund request ID or sandbox receipt')}<Input name="reference" required /></label>
                <label>{tr('整件退款数量', 'Refunded units')}<Input name="quantity" type="number" min="1" required /></label>
                <label>{tr('渠道实际退款金额', 'Actual provider refund amount')}<Input name="amount" required inputMode="decimal" /></label>
            </form>
        </Modal>
    </DashboardPanel>
}
