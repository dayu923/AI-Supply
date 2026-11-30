import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError, request } from '../api'
import { sessionKey } from '../session'
import { checkoutReturn } from '../checkout'
import { useServiceText } from './ServicePieces'

export function Auth() {
  const { locale } = useServiceText()
  const zh = locale === 'zh'
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const returnTo = checkoutReturn(params.get('returnTo'))
  const cache = useQueryClient()
  const [registration, setRegistration] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setPending(true)
    setError('')
    try {
      if (registration) await request('/auth/register', fields)
      const user = await request<{ id: string; email: string }>('/auth/login', fields)
      await cache.cancelQueries({ queryKey: sessionKey })
      cache.setQueryData(sessionKey, user)
      navigate(returnTo, { replace: true })
    } catch (failure) {
      switch (failure instanceof ApiError ? failure.code : 0) {
        case 401: setError(zh ? '邮箱或密码错误。' : 'Incorrect email or password.'); break
        case 409: setError(zh ? '此邮箱已注册，请登录。' : 'This email is registered. Sign in.'); break
        case 429: setError(zh ? '尝试次数过多，请稍后再试。' : 'Too many attempts. Try again later.'); break
        case 503: setError(zh ? '注册暂未开放。' : 'Registration is currently closed.'); break
        default: setError(zh ? '提交失败，请检查信息后重试。' : 'Check your details and try again.')
      }
    } finally { setPending(false) }
  }
  const login = zh ? '登录' : 'Sign in'
  const register = zh ? '注册' : 'Register'
  return <section className="surface-card auth-card">
    <h1>{registration ? register : login}</h1>
    <form id="auth-form" className="service-form" onSubmit={submit}>
      <label>{zh ? '邮箱' : 'Email'}<input name="email" type="email" autoComplete="email" required /></label>
      <label>{zh ? '密码' : 'Password'}<input name="password" type="password" autoComplete={registration ? 'new-password' : 'current-password'} minLength={registration ? 12 : 1} maxLength={128} required /></label>
      {error && <p role="alert">{error}</p>}
      <button id="auth-submit-button" className="button-primary" disabled={pending}>{registration ? register : login}</button>
    </form>
    <button className="secondary-button" disabled={pending} onClick={() => { setRegistration(!registration); setError('') }}>{registration ? login : register}</button>
  </section>
}
