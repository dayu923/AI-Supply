import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type SyntheticEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ArrowRight, Check, ChevronRight, Eye, EyeOff, LockKeyhole, LogIn, Mail, ShieldCheck, UserRound, X } from 'lucide-react'
import { Card } from '@dayu/ui'
import { ApiError, getChallenge, login, register, sendRegistrationCode, verifyChallenge, verifyLoginEmail, type CaptchaAction, type CaptchaAnswer, type Challenge } from '../api'
import { Result, useServiceText } from './ServicePieces'

type Verified = { answer: CaptchaAnswer; proof: string }

function CaptchaPuzzle({ challenge, action, onVerified, onReset }: { challenge: Challenge; action: CaptchaAction; onVerified: (value: Verified) => void; onReset: () => void }) {
  const { locale, t } = useServiceText()
  const [offset, setOffset] = useState(0)
  const [verified, setVerified] = useState(false)
  const startedAt = useRef<number | null>(null)
  const verify = useMutation({ mutationFn: verifyChallenge })
  function submit(event: FormEvent) {
    event.preventDefault()
    const answer: CaptchaAnswer = { action, captcha_challenge: challenge.token, captcha_offset: offset, captcha_elapsed: Math.max(1, Date.now() - (startedAt.current ?? Date.now())) }
    verify.mutate(answer, { onSuccess: result => { setVerified(true); onVerified({ answer, proof: result.captcha_proof }) } })
  }
  return <form className="captcha-form" style={{ maxWidth: challenge.width }} onSubmit={submit}>
    <div className="captcha-image" style={{ aspectRatio: `${challenge.width}/${challenge.height}` }}>
      <img src={challenge.background} alt="" />
      <img className="captcha-piece" src={challenge.piece} alt="" style={{ width: `${100 * challenge.piece_width / challenge.width}%`, left: `${100 * offset / challenge.width}%`, top: `${100 * challenge.piece_top / challenge.height}%` }} />
    </div>
    <label>{t.captchaSlide}<input type="range" min="0" max={challenge.width - challenge.piece_width} value={offset} disabled={verified} onChange={event => { startedAt.current ??= Date.now(); setOffset(Number(event.target.value)); verify.reset(); onReset() }} /></label>
    <button className="button-primary" disabled={verify.isPending || verified}>{verified ? t.captchaVerified : t.captchaVerify}</button>
    {verify.isError && <p role="alert" className="form-error">{locale === 'zh' && verify.error instanceof ApiError ? verify.error.message : t.error}</p>}
  </form>
}

function Captcha({ action, onVerified, onReset }: { action: CaptchaAction; onVerified: (value: Verified) => void; onReset: () => void }) {
  const { t } = useServiceText()
  const [version, setVersion] = useState(0)
  const query = useQuery({ queryKey: ['captcha', action, version], queryFn: () => getChallenge(action), retry: false, refetchOnWindowFocus: false, gcTime: 0 })
  return <div className="captcha-wrap"><div className="captcha-heading"><strong>{t.captcha}</strong><button type="button" onClick={() => { onReset(); setVersion(version + 1) }}>{t.captchaRefresh}</button></div>
    <Result loading={query.isPending} error={query.error} retry={() => void query.refetch()}>{query.data && <CaptchaPuzzle key={query.data.token} challenge={query.data} action={action} onVerified={onVerified} onReset={onReset} />}</Result>
  </div>
}

function CaptchaDialog({ action, onVerified, onClose, onReset }: { action: CaptchaAction; onVerified: (value: Verified) => void; onClose: () => void; onReset: () => void }) {
  const { t } = useServiceText()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <motion.dialog ref={dialog} className="checkout-dialog auth-captcha-dialog" aria-labelledby="auth-captcha-title" onCancel={(event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); onClose() }} onClick={(event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) onClose() }} initial={{ opacity: 0, y: 18, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: .98 }} transition={{ duration: .2 }}>
    <div className="auth-captcha-content"><div className="auth-captcha-title"><div><span className="auth-captcha-icon"><ShieldCheck aria-hidden="true" /></span><h2 id="auth-captcha-title">{t.captcha}</h2></div><button type="button" aria-label={t.authClose} onClick={onClose}><X aria-hidden="true" /></button></div><Captcha action={action} onVerified={onVerified} onReset={onReset} /></div>
  </motion.dialog>
}

export function Auth() {
  const { locale, t } = useServiceText()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [remember, setRemember] = useState(false)
  const [verified, setVerified] = useState<Verified | null>(null)
  const [loginChallenge, setLoginChallenge] = useState<{ challenge: string; email: string } | null>(null)
  const [showCaptcha, setShowCaptcha] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [message, setMessage] = useState('')
  const signIn = useMutation({ mutationFn: () => loginChallenge ? verifyLoginEmail(loginChallenge.challenge, emailCode.trim()).then(() => ({ emailRequired: false as const })) : login(username.trim(), password, verified!.answer, verified!.proof, remember), onSuccess: result => {
    if (result.emailRequired) { setLoginChallenge({ challenge: result.challenge, email: result.email }); setEmailCode(''); setMessage(''); return }
    queryClient.removeQueries({ type: 'inactive' }); void queryClient.resetQueries({ type: 'active' }); setPassword(''); void navigate('/orders', { replace: true })
  } })
  const sendCode = useMutation({ mutationFn: () => sendRegistrationCode(email.trim(), verified!.answer, verified!.proof), onSuccess: () => setMessage(t.codeSent) })
  const signUp = useMutation({ mutationFn: () => register(username.trim(), password, email.trim(), emailCode.trim()), onSuccess: () => { setPassword(''); setEmailCode(''); setVerified(null); setMode('login'); setMessage(t.registerSuccess) } })
  function changeMode(next: 'login' | 'register') {
    setMode(next); setVerified(null); setLoginChallenge(null); setEmailCode(''); setShowCaptcha(false); setMessage(''); signIn.reset(); signUp.reset(); sendCode.reset()
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (mode === 'login') {
      if (!verified) { setMessage(t.captchaRequired); setShowCaptcha(true); return }
      signIn.mutate()
    } else signUp.mutate()
  }
  return <div className="auth-page">
    <div className="auth-topbar"><Link to="/"><ArrowLeft aria-hidden="true" />{t.authBack}</Link><span>{t.authBadge}</span></div>
    <Card className="auth-card">
      <div className="auth-heading"><span>{t.authBrand}</span><h1>{mode === 'login' ? t.authTitle : t.submitRegister}</h1><p>{mode === 'login' ? t.authIntro : t.authRegisterIntro}</p></div>
      <form id="auth-form" className="auth-form" onSubmit={submit}>
        <div className="auth-field"><label htmlFor="auth-username"><UserRound aria-hidden="true" />{t.username}</label><input id="auth-username" required disabled={Boolean(loginChallenge)} autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} placeholder={t.usernamePlaceholder} /></div>
        {mode === 'register' && <div className="auth-field"><label htmlFor="auth-email"><Mail aria-hidden="true" />{t.email}</label><input id="auth-email" required type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder={t.emailPlaceholder} /></div>}
        <div className="auth-field"><label htmlFor="auth-password"><LockKeyhole aria-hidden="true" />{t.password}</label><div className="auth-password-field"><input id="auth-password" required disabled={Boolean(loginChallenge)} type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={event => setPassword(event.target.value)} placeholder={t.passwordPlaceholder} /><button type="button" aria-label={showPassword ? t.hidePassword : t.showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></div></div>
        <div className="auth-field"><span className="auth-field-label"><ShieldCheck aria-hidden="true" />{t.captcha}</span><button type="button" className={`auth-verify${verified ? ' verified' : ''}`} onClick={() => setShowCaptcha(true)} disabled={Boolean(verified)}><ShieldCheck aria-hidden="true" /><span>{verified ? t.securityDone : t.securityButton}</span>{verified ? <Check aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}</button></div>
        {mode === 'login' && loginChallenge && <div className="auth-field"><label htmlFor="login-email-code"><Mail aria-hidden="true" />{t.emailCode}</label><p className="auth-email-hint" role="status">{t.loginCodeSent(loginChallenge.email)}</p><input id="login-email-code" required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={emailCode} onChange={event => setEmailCode(event.target.value)} placeholder={t.loginCodePlaceholder} /></div>}
        {mode === 'login' && loginChallenge && <button type="button" className="auth-restart" onClick={() => changeMode('login')}>{t.restartLogin}</button>}
        {mode === 'register' && <div className="auth-field"><label htmlFor="auth-email-code"><Mail aria-hidden="true" />{t.emailCode}</label><div className="auth-code-field"><input id="auth-email-code" required value={emailCode} onChange={event => setEmailCode(event.target.value)} placeholder={t.emailCodePlaceholder} /><button className="secondary-button" type="button" disabled={!verified || !email || sendCode.isPending} onClick={() => sendCode.mutate()}>{t.sendCode}</button></div></div>}
        {mode === 'login' && <label className="auth-remember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />{t.remember}</label>}
        <button className="button-primary auth-submit-button" type="submit" disabled={signIn.isPending || signUp.isPending}>{mode === 'login' ? <LogIn aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}{mode === 'login' ? t.submitLogin : t.submitRegister}</button>
      </form>
      {message && <p role="status" className="form-note auth-feedback">{message}</p>}
      {(signIn.isError || signUp.isError || sendCode.isError) && <p role="alert" className="form-error auth-feedback">{locale === 'zh' && (signIn.error || signUp.error || sendCode.error) instanceof ApiError ? (signIn.error || signUp.error || sendCode.error)?.message : t.error}</p>}
    </Card>
    <div className="auth-switch">{mode === 'login' ? t.authNoAccount : t.authHaveAccount}<button type="button" onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? t.authRegisterNow : t.authLoginNow}</button></div>
    <AnimatePresence>{showCaptcha && <CaptchaDialog action={mode === 'login' ? 'login' : 'emailRegisterCaptcha'} onVerified={value => { setVerified(value); setShowCaptcha(false); setMessage('') }} onReset={() => setVerified(null)} onClose={() => setShowCaptcha(false)} />}</AnimatePresence>
  </div>
}
