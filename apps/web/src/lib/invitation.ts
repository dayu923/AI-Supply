import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

const storageKey = 'dayu.invitation'
function saved() {
    try { return sessionStorage.getItem(storageKey) || '' } catch { return '' }
}
export function forgetInvitation() {
    try { sessionStorage.removeItem(storageKey) } catch { /* storage unavailable */ }
}
export function useInvitation() {
    const { search } = useLocation()
    const params = new URLSearchParams(search)
    const type = params.has('ref') ? 'ref' : params.has('promo') ? 'promo' : null
    const value = type ? new URLSearchParams({ [type]: (params.get(type) || 'invalid').slice(0, 128) }).toString() : saved()
    useEffect(() => {
        if (type) {
            try { sessionStorage.setItem(storageKey, value) } catch { /* storage unavailable */ }
        }
    }, [type, value])
    return new URLSearchParams(value)
}
