import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { request } from '../lib/api'
import { sessionKey, useSession } from '../lib/session'
import { Heading, useServiceText } from '../components/ServicePieces'

export function Account() {
    const { locale } = useServiceText()
    const zh = locale === 'zh'
    const session = useSession()
    const cache = useQueryClient()
    const navigate = useNavigate()
    const logout = useMutation({
        mutationFn: () => request('/auth/logout', {}),
        onSuccess: async () => {
            cache.removeQueries({ queryKey: ['shop-orders'] })
            await cache.resetQueries({ queryKey: sessionKey })
            navigate('/auth')
        }
    })
    return (
        <>
            <Heading title={zh ? '账户' : 'Account'} />
            {session.data ? (
                <section className="surface-card service-card">
                    <p>{session.data.email}</p>
                    <Link to="/orders">{zh ? '我的订单' : 'My orders'}</Link>
                    <button className="secondary-button" disabled={logout.isPending} onClick={() => logout.mutate()}>
                        {zh ? '退出登录' : 'Sign out'}
                    </button>
                    {logout.isError && <p role="alert">{zh ? '退出失败' : 'Sign out failed'}</p>}
                </section>
            ) : (
                session.isError && <Link to="/auth">{zh ? '登录' : 'Sign in'}</Link>
            )}
        </>
    )
}
