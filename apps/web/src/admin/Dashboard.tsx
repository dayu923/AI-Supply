import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from 'antd'
import { ChartNoAxesColumn, RefreshCw } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { PageLoading } from '../components/PageLoading'
import { request } from '../lib/api'
import { AnnouncementSettings } from './AnnouncementSettings'
import Balance from './Balance'
import { DashboardPanel } from './DashboardPanel'
import { Settlements } from './Settlements'
import { useAdminErrorToast } from './useAdminErrorToast'

type Summary = {
    paidOrders: number; paid: string; todayOrders: number; todayPaid: string
    refunded: string; received: string; procurement: string; earnings: string
}

function Overview({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const { data, error, isFetching, isPending, refetch } = useQuery({
        queryKey: ['admin-dashboard'], queryFn: () => request<Summary>('/admin/dashboard')
    })
    useAdminErrorToast(error, chinese)
    const metrics = data ? [
        { title: tr('今日成交额（北京时间）', 'Today’s sales (UTC+8)'), value: data.todayPaid, count: data.todayOrders },
        { title: tr('累计成交额', 'Total sales'), value: data.paid, count: data.paidOrders },
        { title: tr('退款后实收', 'Receipts after refunds'), value: data.received, primary: true },
        { title: tr('已登记退款', 'Recorded refunds'), value: data.refunded },
        { title: tr('已核对采购成本', 'Confirmed procurement costs'), value: data.procurement },
        { title: tr('分成净额', 'Net commissions and rewards'), value: data.earnings }
    ] : []
    return <DashboardPanel id="dashboard-revenue" title={tr('收益概览', 'Revenue overview')} icon={<ChartNoAxesColumn />}
        action={<Button size="small" icon={<RefreshCw />} loading={isFetching}
            onClick={() => void refetch()}>{tr('刷新数据', 'Refresh metrics')}</Button>}>
        {isPending && <PageLoading label={tr('正在加载收益…', 'Loading revenue…')} />}
        {error && !data && <p className="dashboard-empty">{tr('暂无收益数据', 'Revenue data unavailable')}</p>}
        {data && <div className="dashboard-metrics">
            {metrics.map(metric => <div key={metric.title} className={metric.primary ? 'dashboard-metric dashboard-metric-primary' : 'dashboard-metric'}>
                <h3>{metric.title}</h3>
                <p className="dashboard-amount money">{metric.value}</p>
                {metric.count !== undefined && <small className="dashboard-meta">{metric.count} {tr('笔已付款订单', 'paid orders')}</small>}
            </div>)}
        </div>}
    </DashboardPanel>
}

export default function Dashboard({ chinese, permissions }: { chinese: boolean; permissions: string[] }) {
    const { hash } = useLocation()
    useEffect(() => {
        if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
    }, [hash])
    return <div className="dashboard">
        <Overview chinese={chinese} />
        <div className="dashboard-tools">
            {permissions.includes('upstream:read') && <Balance chinese={chinese} />}
            {permissions.includes('announcement:manage') && <AnnouncementSettings chinese={chinese} />}
        </div>
        {permissions.includes('settlements:manage') && <Settlements chinese={chinese} />}
    </div>
}
