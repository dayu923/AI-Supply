import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, ChevronDown, KeyRound, QrCode, Upload as UploadIcon, Wallet } from 'lucide-react'
import { Button, Input, Radio, Upload, type InputRef } from 'antd'
import { useServiceText } from '../components/ServicePieces'
import { PageLoading } from '../components/PageLoading'
import { DialogClose } from '../components/DialogClose'
import { ApiError, request } from '../lib/api'
import { orderPath } from '../lib/checkout'
import { useSession, useSignOut, type SessionUser } from '../lib/session'
import './account.css'

type Translate = (cn: string, en: string) => string
type PayoutChannel = 'ALIPAY' | 'WECHAT'
type Overview = {
    referred: number; firstOrders: number; agentCustomers: number; verified: boolean; waiting: number; delivering: number; notices: number; ref: string | null; promo: string | null; bonus: string
    today: { count: number; turnover: string; average: string | null; commission: string }
    wallet: { pending: string; available: string; paid: string; frozen: string; debt: string }
    payout: { channel: PayoutChannel; verified: boolean } | null
    orders: { id: string; status: string; quote: { name: string; total: string; currency: string } }[]
    earnings: { kind: string; mainPrice?: string; unitPrice: string; order: string; quantity: number; name: string; amount: string; reversed: string; createdAt: string; settlesAt: string | null }[]
    withdrawals: { id: string; status: string; amount: string; note: string | null; receipt: string | null; createdAt: string }[]
}
type Provider = { provider: string; available: boolean; bound: boolean }
const labels: Record<string, string> = { REQUESTED: '待审核', PROCESSING: '打款中', PAID: '已付款', RETURNED: '已退回',
    AWAITING_PAYMENT: '待付款', DELIVERED: '已交付', RECONCILING: '交付中', REVIEW: '待核对', REFUNDED: '已退款' }
const payoutChannels = ['ALIPAY', 'WECHAT'] as const
const money = (value: string | null) => value === null ? '—' : '¥' + value

export function Account() {
    const session = useSession()
    const { locale } = useServiceText()
    const zh = locale === 'zh'
    if (session.isPending) return <PageLoading label={zh ? '正在读取账户…' : 'Loading account…'} />
    if (!session.data) return session.error instanceof ApiError && session.error.code === 401
        ? <Link to="/auth">{zh ? '登录账户' : 'Sign in'}</Link>
        : <button className="secondary-button" onClick={() => session.refetch()}>{zh ? '重新读取账户' : 'Retry'}</button>
    return <Dashboard key={session.data.id} user={session.data} zh={zh} />
}

function PasswordButton({ tr }: { tr: Translate }) {
    const dialog = useRef<HTMLDialogElement>(null)
    const form = useRef<HTMLFormElement>(null)
    const currentPassword = useRef<InputRef>(null)
    const [mismatch, setMismatch] = useState(false)
    const client = useQueryClient()
    const navigate = useNavigate()
    const action = useMutation({
        mutationFn: (body: { currentPassword: FormDataEntryValue | null; password: FormDataEntryValue | null }) => request('/auth/password', body),
        onSuccess: () => {
            dialog.current?.close()
            client.clear()
            navigate('/auth', { replace: true })
        }
    })

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const password = fields.get('password')
        const matches = password === fields.get('confirmation')
        setMismatch(!matches)
        if (matches) action.mutate({ currentPassword: fields.get('currentPassword'), password })
    }

    return <>
        <button className="secondary-button" type="button" onClick={() => { dialog.current?.showModal(); currentPassword.current?.focus() }}><KeyRound size={15} aria-hidden="true" />{tr('修改密码', 'Change password')}</button>
        <dialog className="account-dialog glass-dialog-panel" ref={dialog} aria-labelledby="account-password-title"
            onCancel={event => { if (action.isPending) event.preventDefault() }}
            onClose={() => { form.current?.reset(); action.reset(); setMismatch(false) }}>
            <div className="dialog-heading">
                <h2 id="account-password-title">{tr('修改密码', 'Change password')}</h2>
                <DialogClose disabled={action.isPending} label={tr('关闭', 'Close')} onClose={() => dialog.current?.close()} />
            </div>
            <form ref={form} onSubmit={submit}>
                <label>{tr('当前密码', 'Current password')}<Input.Password className="service-input" ref={currentPassword} name="currentPassword" autoComplete="current-password" required maxLength={128} /></label>
                <label>{tr('新密码（至少 12 位）', 'New password (12+ characters)')}<Input.Password className="service-input" name="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
                <label>{tr('确认新密码', 'Confirm new password')}<Input.Password className="service-input" name="confirmation" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
                {mismatch ? <p role="alert">{tr('两次输入的新密码不一致。', 'New passwords do not match.')}</p>
                    : action.isError && <p role="alert">{action.error instanceof ApiError && action.error.code === 403
                        ? tr('当前密码不正确。', 'Current password is incorrect.') : tr('修改失败，请重试。', 'Could not change password. Try again.')}</p>}
                <div className="account-dialog-actions button-pair">
                    <button className="secondary-button" type="button" disabled={action.isPending} onClick={() => dialog.current?.close()}>{tr('取消', 'Cancel')}</button>
                    <button type="submit" className="button-primary" disabled={action.isPending}>{tr('保存并重新登录', 'Save and sign in again')}</button>
                </div>
            </form>
        </dialog>
    </>
}

function Dashboard({ user, zh }: { user: SessionUser; zh: boolean }) {
    const tr: Translate = (cn, en) => zh ? cn : en
    const [params, setParams] = useSearchParams()
    const provider = params.get('provider')
    const logout = useSignOut()
    const client = useQueryClient()
    const key = ['account-overview', user.id]
    const socialKey = ['social-bindings', user.id]
    const overview = useQuery({ queryKey: key, queryFn: () => request<Overview>('/account/overview') })
    const providers = useQuery({ queryKey: socialKey, queryFn: () => request<Provider[]>('/account/social') })
    const emailSettings = useQuery({ queryKey: ['auth-settings'], queryFn: () => request<{ siteKey: string | null }>('/auth/settings'),
        enabled: overview.data?.verified === false, retry: false })
    const [destination, setDestination] = useState('/')
    const [shareFeedback, setShareFeedback] = useState('')
    const [preview, setPreview] = useState<{ url: string; file: File } | null>(null)
    const [fileError, setFileError] = useState('')
    const [retryKey, setRetryKey] = useState(() => crypto.randomUUID())
    useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])
    const action = useMutation({
        mutationFn: ({ path, body, idempotency }: { path: string; body: object; idempotency?: string }) =>
            request<{ url?: string }>(path, body, idempotency),
        onSuccess: async (result, variables) => {
            if (result.url) { window.location.assign(result.url); return }
            if (variables.path === '/account/withdrawals') setRetryKey(crypto.randomUUID())
            if (variables.path.endsWith('/complete')) setParams({}, { replace: true })
            if (variables.path.startsWith('/account/social/')) await client.invalidateQueries({ queryKey: socialKey })
            else await client.invalidateQueries({ queryKey: key })
        }
    })

    function submit(event: FormEvent<HTMLFormElement>, path: string) {
        event.preventDefault()
        const form = event.currentTarget
        const fields = new FormData(form)
        const upload = path === '/account/payout-account'
        if (upload) {
            if (!preview) return
            fields.set('image', preview.file)
        }
        action.mutate({
            path,
            body: upload ? fields : Object.fromEntries(fields),
            idempotency: path === '/account/withdrawals' ? retryKey : undefined
        }, { onSuccess: () => {
            if (upload) setPreview(null)
            else form.reset()
        } })
    }

    function feedback(path: string, success: string) {
        if (!action.variables?.path.startsWith(path)) return null
        if (action.isError) return <p role="alert">{tr('操作未完成，请检查后重试。', 'Request failed. Check the details and try again.')}</p>
        if (action.isSuccess) return <p role="status">{success}</p>
    }

    const status = (value: string) => zh ? labels[value] || value : value.replaceAll('_', ' ').toLowerCase()
    const date = (value: string) => new Date(value).toLocaleDateString(zh ? 'zh-CN' : 'en')
    const channelName = (channel: PayoutChannel) => channel === 'ALIPAY' ? tr('支付宝', 'Alipay') : tr('微信', 'WeChat')
    const data = overview.data
    if (overview.isPending) return <PageLoading label={tr('正在读取账户数据…', 'Loading account…')} />
    if (overview.isError || !data) return <button className="secondary-button" onClick={() => overview.refetch()}>{tr('读取失败，重试', 'Could not load. Retry')}</button>

    const available = Number(data.wallet.available) > 0
    const agent = user.role === 'AGENT'

    function share(code: string, type: 'ref' | 'promo') {
        if (!destination) return null
        const url = new URL(destination, window.location.origin)
        url.searchParams.set(type, code)
        const label = type === 'ref' ? tr('代理邀请链接', 'Agent invitation link') : tr('推广链接', 'Referral link')
        return <div className="account-share">
            <Input className="service-input" readOnly aria-label={label} value={url.href} onFocus={event => event.currentTarget.select()} />
            <button className="secondary-button" type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(url.href); setShareFeedback(tr('链接已复制', 'Link copied')) }
                catch { setShareFeedback(tr('请选中链接后复制', 'Select the link and copy it')) }
            }}>{tr('复制', 'Copy')}</button>
        </div>
    }

    return <div className="account-center">
        <h1 className="sr-only">{tr('账户中心', 'Account')}</h1>
        <section className="surface-card account-card account-wallet" aria-labelledby="account-wallet-title">
            <h2 id="account-wallet-title"><Wallet size={19} aria-hidden="true" />{tr('可提现余额', 'Available to withdraw')}</h2>
            <strong className="account-balance money"><small className="money-currency">¥</small>{data.wallet.available}</strong>
            <dl className="account-stats">
                <div><dt>{tr('待结算', 'Pending')}</dt><dd className="money">{money(data.wallet.pending)}</dd></div>
                <div><dt>{tr('处理中', 'Processing')}</dt><dd className="money">{money(data.wallet.frozen)}</dd></div>
                <div><dt>{tr('已付款', 'Paid out')}</dt><dd className="money">{money(data.wallet.paid)}</dd></div>
            </dl>
            {Number(data.wallet.debt) > 0 && <p className="account-muted">{tr('待抵扣', 'Outstanding offset')} {money(data.wallet.debt)}</p>}
            {data.payout?.verified && available ? <form className="account-inline" onSubmit={e => submit(e, '/account/withdrawals')}>
                <Input className="service-input money-input" name="amount" type="number" min=".01" step=".01" max={data.wallet.available} required aria-label={tr('提现金额（元）', 'Payout amount (CNY)')} placeholder={tr('提现金额（元）', 'Payout amount (CNY)')} />
                <button className="button-primary" type="submit" disabled={action.isPending}>{tr('申请提现', 'Request payout')}</button>
            </form> : available && <p className="account-muted account-withdraw-note">{tr('收款码核验后可申请提现。', 'You can withdraw once your payout code is verified.')}</p>}
            {feedback('/account/withdrawals', tr('提现申请已提交。', 'Payout requested.'))}
        </section>

        <section className="surface-card account-card" aria-labelledby="account-payout-title">
            <div className="account-heading">
                <h2 id="account-payout-title"><QrCode size={19} aria-hidden="true" />{tr('收款码', 'Payout code')}</h2>
                {data.payout && <span className={data.payout.verified ? 'account-verified' : 'account-muted'}>
                    {data.payout.verified && <Check size={14} aria-hidden="true" />}{channelName(data.payout.channel)} · {data.payout.verified ? tr('已核验', 'Verified') : tr('待核验', 'In review')}
                </span>}
            </div>
            <form className="account-payout-form" onSubmit={e => submit(e, '/account/payout-account')}>
                <Radio.Group key={data.payout?.channel} className="account-methods" name="channel"
                    aria-label={tr('收款方式', 'Payout method')} defaultValue={data.payout?.channel ?? 'ALIPAY'}
                    options={payoutChannels.map(channel => ({ value: channel, label: channelName(channel) }))} />
                <Upload accept="image/png,image/jpeg" showUploadList={false} disabled={action.isPending}
                    beforeUpload={file => {
                        setFileError('')
                        if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024 || file.size === 0) {
                            setPreview(null)
                            setFileError(tr('请选择 2 MB 以内的 PNG 或 JPG 图片。', 'Choose a PNG or JPG image up to 2 MB.'))
                            return Upload.LIST_IGNORE
                        }
                        setPreview({ url: URL.createObjectURL(file), file })
                        return false
                    }}>
                    <Button block className="account-upload" disabled={action.isPending}>
                        {preview ? <img src={preview.url} alt={tr('待上传收款码预览', 'Selected payout code preview')} /> : <UploadIcon size={21} aria-hidden="true" />}
                        <span><strong>{preview ? preview.file.name : tr('选择收款码图片', 'Select payout code image')}</strong>
                            <small>{preview ? tr('点击更换图片', 'Click to replace') : 'PNG / JPG · ≤ 2 MB'}</small></span>
                    </Button>
                </Upload>
                {fileError && <p role="alert">{fileError}</p>}
                <button className="button-primary" type="submit" disabled={!preview || action.isPending}>{data.payout ? tr('更新并提交核验', 'Update and submit') : tr('上传收款码', 'Upload payout code')}</button>
                {feedback('/account/payout-account', tr('收款码已提交核验。', 'Payout code submitted for review.'))}
            </form>
        </section>

        <section className="surface-card account-card">
            <div className="account-heading"><h2>{tr('最近订单', 'Recent orders')}</h2>
                <Link to="/orders">{tr('全部订单', 'All orders')} <ArrowUpRight size={14} aria-hidden="true" /></Link>
            </div>
            <div className="account-order-counts">
                <span>{tr('待付款', 'Awaiting payment')} <b>{data.waiting}</b></span>
                <span>{tr('待交付', 'Awaiting delivery')} <b>{data.delivering}</b></span>
                {agent ? <Link to="/messages">{tr('未读通知', 'Unread notices')} <b>{data.notices}</b></Link>
                    : <span>{tr('未读通知', 'Unread notices')} <b>{data.notices}</b></span>}
            </div>
            {data.orders.map(o => <Link className="account-row" key={o.id} to={orderPath(o.id)}><span>{o.quote.name}<small>{status(o.status)}</small></span><b className="money">{o.quote.currency} {o.quote.total}</b></Link>)}
            {!data.orders.length && <p className="account-empty">{tr('暂无订单', 'No orders yet')}</p>}
            {agent && <details className="account-record">
                <summary>{tr('今日经营（北京时间）', 'Today’s sales (UTC+8)')} <ChevronDown size={15} aria-hidden="true" /></summary>
                <dl className="account-stats">
                    <div><dt>{tr('支付订单', 'Paid orders')}</dt><dd>{data.today.count}</dd></div>
                    <div><dt>{tr('成交额', 'Sales')}</dt><dd className="money">{money(data.today.turnover)}</dd></div>
                    <div><dt>{tr('客单价', 'Average order')}</dt><dd className="money">{money(data.today.average)}</dd></div>
                    <div><dt>{tr('预计佣金', 'Commission')}</dt><dd className="money">{money(data.today.commission)}</dd></div>
                </dl>
            </details>}
        </section>

        <section className="surface-card account-card">
            <div className="account-heading"><h2>{tr('分享链接', 'Share links')}</h2>
                {agent && <Link to="/admin/products">{tr('我的商品定价', 'My prices')} <ArrowUpRight size={14} aria-hidden="true" /></Link>}
            </div>
            {data.ref && <div className="account-share-item"><h3>{tr('代理邀请', 'Agent invitation')}</h3>
                {share(data.ref, 'ref')}<small>{tr('注册客户', 'Registered customers')} {data.agentCustomers}</small>
            </div>}
            <div className="account-share-item"><h3>{tr('普通推广', 'Direct referrals')}</h3>
                {data.promo ? <>{share(data.promo, 'promo')}<small>{tr('已邀请', 'Invited')} {data.referred} · {tr('有效首单', 'Qualifying first orders')} {data.firstOrders}</small></>
                    : <button className="secondary-button" disabled={!data.verified || action.isPending} onClick={() => action.mutate({ path: '/account/promotion', body: {} })}>{data.verified ? tr('开通免费推广', 'Enable referrals') : tr('验证邮箱后可开通', 'Verify your email to enable')}</button>}
                <small>{Number(data.bonus) > 0 ? tr('新客首笔达标支付奖励', 'First qualifying payment reward') + ' ' + money(data.bonus) : tr('现金奖励活动尚未开启', 'Cash rewards are currently inactive')}</small>
            </div>
            {(data.ref || data.promo) && <details className="account-record">
                <summary>{tr('分享指定商品', 'Share a specific product')} <ChevronDown size={15} aria-hidden="true" /></summary>
                <Input className="service-input" aria-label={tr('本站商品网址', 'Store product URL')} placeholder={tr('粘贴本站商品网址', 'Paste a store product URL')} onChange={event => {
                    try {
                        const url = new URL(event.target.value.trim() || '/', window.location.origin)
                        setDestination(url.origin === window.location.origin && /^(\/|\/product\/\d+\/\d+)$/.test(url.pathname) ? url.pathname : '')
                    } catch { setDestination('') }
                }} />
                {!destination && <p role="alert">{tr('请输入本站商品详情地址。', 'Enter a store product URL.')}</p>}
            </details>}
            {shareFeedback && <p role="status">{shareFeedback}</p>}
            {feedback('/account/promotion', tr('推广已开通。', 'Referrals enabled.'))}
        </section>

        <section className="surface-card account-card account-wide account-history">
            <details className="account-record">
                <summary>{tr('收益明细', 'Recent earnings')} <ChevronDown size={16} aria-hidden="true" /></summary>
                {!data.earnings.length && <p className="account-empty">{tr('暂无收益记录', 'No earnings yet')}</p>}
                {data.earnings.map(e => <div className="account-row" key={e.order + e.createdAt}>
                    <span>{e.name} × {e.quantity}<small>#{e.order} · {e.kind === 'AGENT' ? tr('差价佣金', 'Commission') : tr('推广奖励', 'Referral reward')} · {e.settlesAt ? (Date.parse(e.settlesAt) <= Date.now() ? tr('已结算', 'Settled') : tr('预计可结算', 'Available on')) + ' ' + date(e.settlesAt) : tr('待交付', 'Pending delivery')}</small>
                        {e.mainPrice && <small className="money">({money(e.unitPrice)} − {money(e.mainPrice)}) × {e.quantity}</small>}</span>
                    <b className="money">{money(e.amount)}{Number(e.reversed) > 0 && <small>−{money(e.reversed)}</small>}</b>
                </div>)}
            </details>
            <details className="account-record">
                <summary>{tr('提现记录', 'Payout history')} <ChevronDown size={16} aria-hidden="true" /></summary>
                {!data.withdrawals.length && <p className="account-empty">{tr('暂无提现', 'No payouts yet')}</p>}
                {data.withdrawals.map(w => <div className="account-row" key={w.id}><span>{status(w.status)}<small>{date(w.createdAt)} {w.note || w.receipt}</small></span><b className="money">{money(w.amount)}</b></div>)}
            </details>
        </section>

        <section className="surface-card account-card account-wide">
            <div className="account-heading">
                <h2>{tr('账户设置', 'Account settings')}</h2>
                <div className="account-actions button-pair"><PasswordButton tr={tr} />
                    <button className="secondary-button" disabled={logout.isPending} onClick={() => logout.mutate()}>{tr('退出登录', 'Sign out')}</button></div>
            </div>
            <div className="account-settings-row">
                <span>{data.verified ? tr('邮箱已验证', 'Email verified') : tr('邮箱未验证', 'Email unverified')}</span>
                {!data.verified && emailSettings.isSuccess && (emailSettings.data.siteKey
                    ? <Link className="secondary-button" to="/auth?returnTo=%2Faccount">{tr('登录并输入验证码', 'Sign in with an email code')}</Link>
                    : <button className="secondary-button" disabled={action.isPending} onClick={() => action.mutate({ path: '/auth/verify/request', body: { email: user.email } })}>
                        {tr('发送验证邮件', 'Send verification email')}
                    </button>)}
                {feedback('/auth/verify/request', tr('验证邮件已请求。', 'Verification email requested.'))}
            </div>
            {providers.isError && <button className="secondary-button" onClick={() => providers.refetch()}>{tr('重新读取绑定状态', 'Retry connected accounts')}</button>}
            {providers.data?.map(p => <div className="account-settings-row" key={p.provider}>
                <span>{p.provider === 'qq' ? 'QQ' : tr('微信', 'WeChat')} <small>{p.bound ? tr('已绑定', 'Connected') : p.available ? tr('未绑定', 'Not connected') : tr('暂未开放', 'Unavailable')}</small></span>
                {p.bound ? <details><summary>{tr('解绑', 'Disconnect')}</summary><form className="account-inline" onSubmit={e => submit(e, '/account/social/' + p.provider + '/unbind')}>
                    <Input.Password className="service-input" name="password" autoComplete="current-password" aria-label={tr('当前密码', 'Current password')} placeholder={tr('当前密码', 'Current password')} required /><button className="secondary-button" disabled={action.isPending}>{tr('确认解绑', 'Disconnect')}</button>
                </form></details>
                    : provider === p.provider && params.get('code') ? <button className="secondary-button" disabled={action.isPending} onClick={() => action.mutate({ path: '/account/social/' + p.provider + '/complete', body: { code: params.get('code'), state: params.get('state') } })}>{tr('确认绑定', 'Confirm connection')}</button>
                    : p.available && <button className="secondary-button" disabled={action.isPending} onClick={() => action.mutate({ path: '/account/social/' + p.provider + '/start', body: {} })}>{tr('前往授权', 'Authorize')}</button>}
            </div>)}
            {feedback('/account/social/', tr('绑定状态已更新。', 'Connected accounts updated.'))}
            {logout.error && <p role="alert">{tr('退出失败，请重试。', 'Could not sign out. Try again.')}</p>}
        </section>
    </div>
}
