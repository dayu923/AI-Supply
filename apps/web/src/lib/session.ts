import { useQuery } from '@tanstack/react-query'
import { request } from './api'

export const sessionKey = ['shop-session']

export function useSession() {
    return useQuery({ queryKey: sessionKey, queryFn: () => request<{ id: string; email: string }>('/auth/me'), retry: false })
}
