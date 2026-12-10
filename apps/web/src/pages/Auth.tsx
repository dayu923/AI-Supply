import { forgetInvitation, useInvitation } from '../lib/invitation'
import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Checkbox, Input } from 'antd'
import { ApiError, request } from '../lib/api'
import { sessionKey, type SessionUser } from '../lib/session'
import { checkoutReturn } from '../lib/checkout'
import { useServiceText } from '../components/ServicePieces'
import { Turnstile } from '../components/Turnstile'

export function Auth() {
    const { locale } = useServiceText()
    const zh = locale === 'zh'
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const location = useLocation()
    const invite = useInvitation()
    const invitation = invite.get('ref') ?? invite.get('promo')
    const [ignoreInvite, setIgnoreInvite] = useState(false)
    const link = new URLSearchParams(location.hash.slice(1))
    const verifyToken = link.get('verify')
    const resetToken = link.get('reset')
    const returnTo = checkoutReturn(params.get('returnTo'))
    const cache = useQueryClient()
    const [registration, setRegistration] = useState(Boolean(invitation))
    const [pending, setPending] = useState(false)
    const [error, setError] = useState('')
    const [invalidInvitation, setInvalidInvitation] = useState(false)
    const [notice, setNotice] = useState('')
    const [verificationRequired, setVerificationRequired] = useState(false)
    const [emailAction, setEmailAction] = useState<'verify' | 'reset' | null>(null)
    const tr = (cn: string, en: string) => (zh ? cn : en)
    const settings = useQuery({ queryKey: ['auth-settings'], queryFn: () => request<{ siteKey: string | null }>('/auth/settings'), enabled: !verifyToken && !resetToken, retry: false })
    const siteKey = settings.data?.siteKey
    const [codeSent, setCodeSent] = useState(false)
    const [countdown, setCountdown] = useState(0)
    const [resending, setResending] = useState(false)
    const [trustAvailable, setTrustAvailable] = useState(false)
    const [captcha, setCaptcha] = useState('')
    const [widget, setWidget] = useState(0)
    const captchaAction = emailAction === 'reset' ? 'reset' : registration ? 'register' : 'login'
    const needsCaptcha = Boolean(siteKey && !verifyToken && !resetToken && (!codeSent || resending))
    useEffect(() => {
        if (!countdown) return
        const timer = window.setTimeout(() => setCountdown(countdown - 1), 1000)
        return () => window.clearTimeout(timer)
    }, [countdown])

    function resetChallenge() {
        setCodeSent(false)
        setCountdown(0)
        setResending(false)
        setTrustAvailable(false)
        setCaptcha('')
        setWidget(value => value + 1)
    }

    function codeRequested() {
        setCodeSent(true)
        setResending(false)
        setCountdown(60)
        setNotice(tr('验证码已发送，10 分钟内有效。', 'Check your email. Your code is valid for 10 minutes.'))
    }

    async function signedIn(user: SessionUser) {
        await cache.cancelQueries({ queryKey: sessionKey })
        forgetInvitation()
        cache.setQueryData(sessionKey, user)
        navigate(returnTo, { replace: true })
    }
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const fields = Object.fromEntries(new FormData(event.currentTarget))
        if (needsCaptcha && !captcha) return
        if (needsCaptcha) fields.captcha = captcha
        if (resending) delete fields.code
        setPending(true)
        setError('')
        setInvalidInvitation(false)
        setNotice('')
        if (!emailAction) setVerificationRequired(false)
        try {
            if (verifyToken || resetToken) {
                if (verifyToken) await request('/auth/verify', { token: verifyToken })
                else {
                    await request('/auth/reset', { token: resetToken, password: fields.password })
                    await cache.cancelQueries({ queryKey: sessionKey })
                    cache.removeQueries({ queryKey: sessionKey })
                }
                navigate('/auth' + location.search, { replace: true })
                setNotice(tr('操作成功，请登录。', 'Done. You can now sign in.'))
                return
            }
            if (emailAction) {
                await request('/auth/' + emailAction + '/request', { email: fields.email, captcha: fields.captcha })
                setNotice(tr('如果该邮箱符合条件，你会收到一封邮件。', 'If this address is eligible, you’ll receive an email.'))
                return
            }
            if (registration) {
                if (siteKey && (!codeSent || resending)) {
                    await request('/auth/register/request', { email: fields.email, captcha })
                    codeRequested()
                    return
                }
                const result = await request<SessionUser & { verificationRequired: boolean }>('/auth/register', { ...fields, ...(!ignoreInvite ? Object.fromEntries(invite) : {}) })
                if (siteKey) return await signedIn(result)
                if (result.verificationRequired) {
                    setRegistration(false)
                    setVerificationRequired(true)
                    setNotice(tr('验证链接已请求，请查看邮箱。', 'Check your inbox for the verification link.'))
                    return
                }
            }
            const user = await request<SessionUser | { codeRequired: true; trustAvailable: boolean }>('/auth/login', { ...fields, trust: fields.trust === 'on' })
            if ('codeRequired' in user) {
                setTrustAvailable(user.trustAvailable)
                codeRequested()
                return
            }
            await signedIn(user)
        } catch (failure) {
            switch (failure instanceof ApiError ? failure.code : 0) {
                case 400:
                    if (registration && failure instanceof ApiError && failure.message === 'Invalid invitation') {
                        setInvalidInvitation(true)
                        setError(tr('邀请链接已失效，可继续普通注册。', 'This invitation has expired. You can register directly.'))
                    } else if (codeSent) setError(tr('验证码不正确或已过期。', 'The email code is invalid or expired.'))
                    else setError(tr('提交内容或链接无效。', 'Invalid details or link.'))
                    break
                case 401:
                    setError(zh ? '邮箱或密码错误。' : 'Incorrect email or password.')
                    break
                case 403:
                    if (siteKey) {
                        setError(tr('请重新完成人机验证。', 'Complete the human verification again.'))
                        break
                    }
                    setVerificationRequired(true)
                    setError(tr('请先验证邮箱，可在下方重新发送。', 'Verify your email first. You can request a new link below.'))
                    break
                case 409:
                    setError(zh ? '此邮箱已注册，请登录。' : 'This email is registered. Sign in.')
                    break
                case 429:
                    setError(zh ? '尝试次数过多，请稍后再试。' : 'Too many attempts. Try again later.')
                    break
                case 503:
                    setError(tr('该功能暂不可用，请稍后重试。', 'This feature is temporarily unavailable.'))
                    break
                default:
                    setError(
                        verifyToken || resetToken
                            ? tr('链接无效或已过期，请重新申请。', 'This link is invalid or expired. Request a new one.')
                            : tr('提交失败，请检查信息后重试。', 'Check your details and try again.')
                    )
            }
        } finally {
            if (needsCaptcha) {
                setCaptcha('')
                setWidget(value => value + 1)
            }
            setPending(false)
        }
    }
    const login = zh ? '登录' : 'Sign in'
    const register = zh ? '注册' : 'Register'
    const reset = tr('重置密码', 'Reset password')
    const verify = tr('验证邮箱', 'Verify email')
    const action = verifyToken
        ? verify
        : resetToken
          ? reset
          : emailAction === 'verify'
            ? verify
            : emailAction === 'reset'
              ? reset
              : registration
                ? register
                : login
    function changeMode(mode: 'verify' | 'reset' | null, signUp = false) {
        if (verifyToken || resetToken) navigate('/auth' + location.search, { replace: true })
        resetChallenge()
        setVerificationRequired(false)
        setEmailAction(mode)
        setRegistration(signUp)
        setError('')
        setInvalidInvitation(false)
        setNotice('')
    }
    const signingIn = !registration && !emailAction && !verifyToken && !resetToken

    return (
        <div className="auth-page">
            <section className="surface-card auth-card" aria-labelledby="auth-title">
                <header className="auth-heading">
                    <h1 id="auth-title">{action}</h1>
                </header>
                {registration && invalidInvitation && <button type="button" className="secondary-button"
                    onClick={() => { forgetInvitation(); setIgnoreInvite(true); setInvalidInvitation(false); setError(''); navigate('/auth' + (params.has('returnTo') ? '?' + new URLSearchParams({ returnTo }) : ''), { replace: true }) }}>
                    {tr('改为普通注册', 'Register without invitation')}</button>}
                <form id="auth-form" className="auth-form" onSubmit={submit}>
                    {!verifyToken && !resetToken && (
                        <div className="auth-field">
                            <label htmlFor="auth-email">{tr('邮箱', 'Email')}</label>
                            <Input className="auth-control" id="auth-email" name="email" type="email" autoComplete="email" readOnly={codeSent || pending} required />
                        </div>
                    )}
                    {!verifyToken && !emailAction && (
                        <div className="auth-field">
                            <label htmlFor="auth-password">{resetToken ? tr('新密码', 'New password') : tr('密码', 'Password')}</label>
                            <Input.Password
                                className="auth-control"
                                id="auth-password"
                                name="password"
                                autoComplete={registration || resetToken ? 'new-password' : 'current-password'}
                                minLength={registration || resetToken ? 12 : 1}
                                maxLength={128}
                                readOnly={codeSent && !registration || pending}
                                required
                            />
                        </div>
                    )}
                    {siteKey && codeSent && !resending && !emailAction && <div className="auth-field">
                        <label htmlFor="auth-code">{tr('邮箱验证码', 'Email code')}</label>
                        <Input className="auth-control" id="auth-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
                            maxLength={6} required autoFocus />
                        {!registration && trustAvailable && <Checkbox name="trust" value="on" className="auth-trust">
                            {tr('信任此浏览器 3 天', 'Trust this browser for 3 days')}
                        </Checkbox>}
                        <div className="auth-switch">
                            <button type="button" disabled={pending || countdown > 0} onClick={() => setResending(true)}>
                                {countdown ? tr('重新发送', 'Resend') + ' (' + countdown + 's)' : tr('重新发送验证码', 'Resend code')}
                            </button>
                            <button type="button" disabled={pending} onClick={resetChallenge}>{tr('修改邮箱', 'Change email')}</button>
                        </div>
                    </div>}
                    {needsCaptcha && siteKey && <Turnstile key={captchaAction + ':' + widget} siteKey={siteKey} action={captchaAction} chinese={zh} onToken={setCaptcha} />}
                    {settings.isError && !verifyToken && !resetToken && <p role="alert">{tr('验证服务暂不可用。', 'Verification is temporarily unavailable.')}
                        <button type="button" className="secondary-button" onClick={() => void settings.refetch()}>{tr('重试', 'Retry')}</button>
                    </p>}
                    {error && (
                        <p className="form-error" role="alert">
                            {error}
                        </p>
                    )}
                    {notice && (
                        <p className="form-note" role="status">
                            {notice}
                        </p>
                    )}
                    <button id="auth-submit-button" className="button-primary auth-submit-button" aria-busy={pending} disabled={pending || (needsCaptcha && !captcha) || (!verifyToken && !resetToken && !settings.isSuccess)}>
                        {pending && <span className="auth-spinner" aria-hidden="true" />}
                        {emailAction ? tr('发送邮件', 'Send email')
                            : siteKey && !verifyToken && !resetToken && (resending || registration && !codeSent)
                              ? tr('发送验证码', 'Send code') : action}
                    </button>
                </form>
                <div className="auth-switch">
                    {signingIn && <span>{tr('还没有账户？', 'New here?')}</span>}
                    <button type="button" disabled={pending} onClick={() => changeMode(null, signingIn)}>
                        {signingIn ? register : tr('返回登录', 'Back to sign in')}
                    </button>
                </div>
                {signingIn && (
                    <div className="auth-switch auth-support">
                        <button type="button" disabled={pending} onClick={() => changeMode('reset')}>
                            {tr('忘记密码', 'Forgot password')}
                        </button>
                        {verificationRequired && !siteKey && (
                            <button type="button" disabled={pending} onClick={() => changeMode('verify')}>
                                {tr('重新发送验证邮件', 'Resend verification email')}
                            </button>
                        )}
                    </div>
                )}
            </section>
        </div>
    )
}
