import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Modal } from 'antd'
import { Activity, RefreshCw, Wallet } from 'lucide-react'
import { PageLoading } from '../components/PageLoading'
import { request } from '../lib/api'
import { DashboardPanel } from './DashboardPanel'
import { useAdminErrorToast } from './useAdminErrorToast'

export default function Balance({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const [showTasks, setShowTasks] = useState(false)
    const balance = useQuery({
        queryKey: ['balance'],
        queryFn: () => request<{ shopName: string; balance: string }>('/admin/upstream/balance')
    })
    const status = useQuery({
        queryKey: ['background'],
        enabled: showTasks,
        queryFn: () => request<{ tasks: { name: string; lastSucceeded: string | null; lastFailed: string | null; failedCount: number }[];
            oldest: string | null; needsReview: number }>('/admin/background')
    })
    useAdminErrorToast(balance.error, chinese)
    useAdminErrorToast(showTasks ? status.error : null, chinese)
    const labels: Record<string, string> = chinese
        ? { catalog: '目录同步', procurement: '采购履约', alipay: '支付宝对账' }
        : { catalog: 'Catalog sync', procurement: 'Procurement', alipay: 'Alipay reconciliation' }
    const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString(chinese ? 'zh-CN' : 'en') : '—'
    return <DashboardPanel id="upstream" title={tr('上游余额', 'Supplier balance')} icon={<Wallet />}
        action={<Button size="small" icon={<RefreshCw />} loading={balance.isFetching}
            onClick={() => void balance.refetch()}>{tr('刷新余额', 'Refresh balance')}</Button>}>
        <div className="dashboard-tool-body">
            {balance.isPending ? <PageLoading label={tr('正在读取余额…', 'Loading balance…')} /> : balance.data ? <div>
                <p className="dashboard-amount money">{balance.data.balance}</p>
                <p className="dashboard-meta">{balance.data.shopName}</p>
            </div> : <p className="dashboard-empty">{tr('余额暂不可用', 'Balance unavailable')}</p>}
            <Button size="small" type="link" className="dashboard-task-link" aria-haspopup="dialog" icon={<Activity />}
                onClick={() => setShowTasks(true)}>{tr('后台任务', 'Background tasks')}</Button>
        </div>
        <Modal open={showTasks} title={tr('后台任务', 'Background tasks')} onCancel={() => setShowTasks(false)}
            footer={<Button icon={<RefreshCw />} loading={status.isFetching} onClick={() => void status.refetch()}>
                {tr('刷新状态', 'Refresh status')}
            </Button>}>
            {status.isPending && <PageLoading label={tr('正在加载任务状态…', 'Loading task status…')} />}
            {status.data && <dl className="dashboard-task-list">
                <div><dt>{tr('最早待履约订单', 'Oldest order awaiting fulfillment')}</dt><dd>{date(status.data.oldest)}</dd></div>
                <div><dt>{tr('待人工核对订单', 'Orders requiring manual review')}</dt><dd>{status.data.needsReview}</dd></div>
                {Object.entries(labels).map(([name, label]) => {
                    const task = status.data.tasks.find(task => task.name === name)
                    return <div key={name}>
                        <dt>{label}</dt>
                        <dd>{tr('最近成功', 'Last success')} {date(task?.lastSucceeded)}</dd>
                        {task?.lastFailed && <dd>{tr('最近失败', 'Last failure')} {date(task.lastFailed)}</dd>}
                        {!!task?.failedCount && <dd>{tr('成本复核失败', 'Failed cost checks')} {task.failedCount}</dd>}
                    </div>
                })}
            </dl>}
        </Modal>
    </DashboardPanel>
}
