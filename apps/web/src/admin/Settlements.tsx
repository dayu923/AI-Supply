import { useState, type FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError, request } from '../lib/api'

type Queue = {
    accounts: { userId: string; revision: string; channel: string; user: { email: string } }[]
    withdrawals: { id: string; channel: string | null; suffix: string | null; status: string; amount: string; handling: 'MINE' | 'OTHER' | 'UNASSIGNED'; user: { email: string } }[]
    nextCursor: string | null
}
type PayoutDetails = { image?: string; owner?: string; number?: string; revision?: string }

export function Settlements({ chinese }: { chinese: boolean }) {
    const tr = (a: string, b: string) => chinese ? a : b
    const client = useQueryClient()
    const [status, setStatus] = useState<'REQUESTED' | 'PROCESSING'>('REQUESTED')
    const queue = useInfiniteQuery({
        queryKey: ['settlement-queue', status],
        initialPageParam: '',
        queryFn: ({ pageParam }) => request<Queue>('/admin/settlements?' + new URLSearchParams({ status, ...(pageParam ? { cursor: pageParam } : {}) })),
        getNextPageParam: page => page.nextCursor ?? undefined
    })
    const accounts = queue.data?.pages[0].accounts
    const withdrawals = queue.data?.pages.flatMap(page => page.withdrawals)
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
            await client.invalidateQueries({ queryKey: ['settlement-queue'] })
            if (path === 'refunds') await client.invalidateQueries({ queryKey: ['orders'] })
        }
    })
    function details(path: string) {
        return <button className="secondary-button" disabled={action.isPending} onClick={() => action.mutate({ path: path+'/details', body: {} })}>{tr('核对收款资料', 'Inspect payment details')}</button>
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
    return <div className="operations"><section className="surface-card service-card"><h2>{tr('收款码核验', 'Verify payout codes')}</h2>
        {queue.isPending && <p>{tr('读取中…', 'Loading…')}</p>}{queue.isError && <button className="secondary-button" onClick={() => queue.refetch()}>{tr('重试', 'Retry')}</button>}
        {accounts?.map(a => { const path = 'accounts/'+a.userId
            return <article key={a.userId}><p>{a.user.email} · {channelName(a.channel)}</p>{details(path)}
            {view?.path === path+'/details' && view.revision === a.revision && view.image && <div>
                <img className="settlement-qr" src={view.image} alt={tr('待核验收款码', 'Payout code to verify')} />
                <button className="button-primary" disabled={action.isPending} onClick={() => action.mutate({ path: path+'/verify', body: { revision: a.revision } })}>{tr('确认已核验收款码', 'Confirm code verified')}</button>
            </div>}</article>
        })}{accounts?.length === 0 && <p>{tr('暂无待核验账户', 'No accounts pending review')}</p>}</section>
        <section className="surface-card service-card"><h2>{tr('待处理提现', 'Payout requests')}</h2>
        <label>{tr('提现状态', 'Payout status')}{' '}
            <select value={status} onChange={event => {
                setStatus(event.target.value === 'PROCESSING' ? 'PROCESSING' : 'REQUESTED')
                setView(null)
            }}>
                <option value="REQUESTED">{tr('待审核', 'Awaiting approval')}</option>
                <option value="PROCESSING">{tr('处理中', 'Processing')}</option>
            </select>
        </label>
        {withdrawals?.map(w => { const path = 'withdrawals/'+w.id
            return <article key={w.id}><p>{w.user.email} · <b className="money">CNY {w.amount}</b> · {channelName(w.channel)}{w.suffix && ' · •••• ' + w.suffix}</p>
                {w.status === 'REQUESTED' && <button className="button-primary" disabled={action.isPending} onClick={() => action.mutate({ path, body: { status: 'PROCESSING' } })}>{tr('审核通过并领取打款', 'Approve and claim payout')}</button>}
                {w.status === 'PROCESSING' && w.handling === 'OTHER' && <p>{tr('已由其他管理员领取', 'Claimed by another administrator')}</p>}
                {w.status === 'PROCESSING' && w.handling === 'UNASSIGNED' && <form onSubmit={e => record(e,path,'PROCESSING')}>
                    <input name="note" required maxLength={200} aria-label={tr('历史打款核对结论', 'Previous transfer reconciliation')} placeholder={tr('先核对历史打款结果', 'Reconcile the previous transfer first')} />
                    <button className="button-primary" disabled={action.isPending}>{tr('确认核对并领取', 'Confirm and claim')}</button>
                </form>}
                {w.status === 'PROCESSING' && w.handling === 'MINE' && <>{details(path)}{view?.path === path+'/details' && (view.image
                    ? <img className="settlement-qr" src={view.image} alt={tr('申请时的收款码', 'Payout code at the time of request')} />
                    : <p>{view.owner} · {view.number}</p>)}
                    <form onSubmit={e => record(e,path,'PAID')}><input name="receipt" required placeholder={tr('付款成功回执号','Confirmed transfer reference')}/>
                        <input name="amount" required inputMode="decimal" aria-label={tr('实际打款金额', 'Actual transfer amount')} placeholder={tr('实际打款金额', 'Actual transfer amount')} />
                        <button className="button-primary" disabled={action.isPending}>{tr('登记已付款','Record payment')}</button></form></>}
                {(w.status === 'REQUESTED' || w.handling === 'MINE') && <form onSubmit={e => record(e,path,'RETURNED',w.status)}><input name="note" required placeholder={w.status === 'REQUESTED' ? tr('拒绝原因', 'Reason for rejection') : tr('确认打款失败原因', 'Reason for confirmed transfer failure')}/><button className="secondary-button" disabled={action.isPending}>{tr('退回并解冻','Return funds')}</button></form>}
            </article>
        })}{withdrawals?.length === 0 && <p>{tr('当前状态暂无提现', 'No requests in this status')}</p>}
        {queue.hasNextPage && <button className="secondary-button" disabled={queue.isFetching} onClick={() => void queue.fetchNextPage()}>{tr('加载更多', 'Load more')}</button>}</section>
        <section className="surface-card service-card"><h2>{tr('登记已完成的退款','Record confirmed refund')}</h2>
            <p>{tr('支付宝订单请先在订单后台暂停履约，再到支付宝退款。登记时填写支付宝退款请求号。', 'Pause fulfillment on the order before refunding in Alipay. Enter the Alipay refund request ID when recording it.')}</p>
            <form className="service-form" onSubmit={e => record(e,'refunds')}><input name="orderId" required placeholder={tr('原订单 ID','Order ID')}/><input name="reference" required placeholder={tr('退款请求号或模拟退款凭证号','Refund request ID or sandbox receipt')}/><input name="quantity" type="number" min="1" required placeholder={tr('整件退款数量','Refunded units')}/>
                <input name="amount" required inputMode="decimal" aria-label={tr('渠道实际退款金额', 'Actual provider refund amount')} placeholder={tr('渠道实际退款金额', 'Actual provider refund amount')} />
                <button className="button-primary" disabled={action.isPending}>{tr('登记并冲减收益','Record refund and reverse earnings')}</button></form></section>
        {action.isError && <p role="alert">{(action.error instanceof ApiError && errorMessages[action.error.message]) ||
            tr('操作失败，请刷新并核对状态', 'Request failed. Refresh and verify the status.')}</p>}
        {action.isSuccess && !view && <p role="status">{tr('记录已更新','Record updated')}</p>}</div>
}
