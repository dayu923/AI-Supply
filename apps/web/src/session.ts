import { useQuery } from '@tanstack/react-query'
import { getMessages } from './api'

export function useSession() {
  return useQuery({ queryKey: ['message-access'], queryFn: () => getMessages(), retry: false, staleTime: 0, refetchOnWindowFocus: true })
}
