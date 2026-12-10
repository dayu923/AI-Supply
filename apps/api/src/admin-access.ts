import type { Role } from '../generated/prisma'

const managementRoutes = [
    { id: 'dashboard', path: 'dashboard', permission: 'dashboard:read', label: { zh: '仪表盘', en: 'Dashboard' } },
    { id: 'products', path: 'products', permission: 'products:manage', label: { zh: '商品管理', en: 'Products' } },
    { id: 'orders', path: 'orders', permission: 'orders:manage', label: { zh: '订单管理', en: 'Orders' } },
    { id: 'agents', path: 'agents', permission: 'agents:manage', label: { zh: '代理管理', en: 'Agents' } }
] as const

const agentPriceRoute = { id: 'agent-prices', path: 'products', permission: 'agent-prices:manage', label: { zh: '我的商品定价', en: 'My product prices' } } as const

export function adminAccess(role: Role) {
    const routes = role === 'SUPER_ADMIN' ? managementRoutes : role === 'AGENT' ? [agentPriceRoute] : []
    return {
        role,
        defaultPath: routes[0]?.path ?? null,
        routes,
        permissions: [
            ...routes.map(route => route.permission),
            ...(role === 'SUPER_ADMIN' ? ['upstream:read', 'settlements:manage', 'announcement:manage'] : [])
        ],
        redirects: role === 'SUPER_ADMIN' ? [
            { path: 'settings', section: 'upstream' },
            { path: 'settlements', section: 'settlements' },
            { path: 'announcement', section: 'announcement' }
        ] as const : []
    }
}

export function sessionView(user: { id: string; email: string }, role: Role) {
    const { defaultPath } = adminAccess(role)
    return { id: user.id, email: user.email, role, adminPath: defaultPath ? '/admin/' + defaultPath : null }
}
