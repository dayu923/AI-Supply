import { Card } from 'antd'
import type { ReactNode } from 'react'

export function DashboardPanel({ id, title, icon, action, children }: {
    id: string; title: string; icon: ReactNode; action: ReactNode; children: ReactNode
}) {
    return <Card className="dashboard-panel" role="region" aria-labelledby={id}>
        <header className="dashboard-heading">
            <h2 id={id}><span aria-hidden="true">{icon}</span>{title}</h2>
            {action}
        </header>
        {children}
    </Card>
}
