import { useEffect, useRef, useState } from 'react'

type Widget = {
    render: (target: HTMLDivElement, options: {
        sitekey: string; action: string; size: string; callback: (token: string) => void;
        'expired-callback': () => void; 'error-callback': () => void
    }) => string
    remove: (id: string) => void
}
declare global { interface Window { turnstile?: Widget } }

let loading: Promise<Widget> | undefined
function loadWidget() {
    loading ??= new Promise<Widget>((resolve, reject) => {
        const script = document.createElement('script')
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        script.async = true
        script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile unavailable'))
        script.onerror = () => { script.remove(); reject(new Error('Turnstile unavailable')) }
        document.head.append(script)
    }).catch(error => { loading = undefined; throw error })
    return loading
}

export function Turnstile({ siteKey, action, chinese, onToken }: {
    siteKey: string; action: string; chinese: boolean; onToken: (value: string) => void
}) {
    const target = useRef<HTMLDivElement>(null)
    const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        let remove: (() => void) | undefined
        let cancelled = false
        void loadWidget().then(widget => {
            if (cancelled || !target.current) return
            const id = widget.render(target.current, {
                sitekey: siteKey, action, size: 'flexible',
                callback: onToken,
                'expired-callback': () => onToken(''),
                'error-callback': () => { onToken(''); setState('error') }
            })
            remove = () => widget.remove(id)
            setState('ready')
        }).catch(() => { if (!cancelled) setState('error') })
        return () => { cancelled = true; remove?.() }
    }, [action, attempt, onToken, siteKey])
    return <div>
        <div ref={target} />
        {state === 'loading' && <p role="status">{chinese ? '正在加载人机验证…' : 'Loading human verification…'}</p>}
        {state === 'error' && <button type="button" className="secondary-button"
            onClick={() => { setState('loading'); setAttempt(attempt + 1) }}>
            {chinese ? '重试人机验证' : 'Retry human verification'}
        </button>}
    </div>
}
