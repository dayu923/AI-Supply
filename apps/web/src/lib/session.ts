import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { forgetInvitation } from './invitation'
import { request } from './api'

export type SessionUser = { id: string; email: string; role: 'CUSTOMER' | 'AGENT' | 'SUPER_ADMIN'; adminPath?: string | null }

export const sessionKey = ['shop-session']
export const sessionQuery = {
    queryKey: sessionKey,
    queryFn: () => request<SessionUser>('/auth/me'),
    retry: false,
    staleTime: 0
} as const

export function useSession() {
    return useQuery(sessionQuery)
}

export function useSignOut() {
    const cache = useQueryClient()
    const navigate = useNavigate()
    return useMutation({
        mutationFn: () => request('/auth/logout', {}),
        onSuccess: async () => {
            forgetInvitation()
            cache.removeQueries({ queryKey: ['account-overview'] })
            cache.removeQueries({ queryKey: ['social-bindings'] })
            cache.removeQueries({ queryKey: ['shop-orders'] })
            await cache.resetQueries({ queryKey: sessionKey })
            navigate('/auth', { replace: true })
        }
    })
}
