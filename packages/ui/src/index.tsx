import { useEffect, useState, type ReactNode } from 'react'

export type Locale = 'zh' | 'en'

export function useLocale() {
    const [locale, setLocale] = useState<Locale>(() => {
        try {
            return localStorage.getItem('dayu.locale') === 'en' ? 'en' : 'zh'
        } catch {
            return 'zh'
        }
    })

    useEffect(() => {
        document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
        try {
            localStorage.setItem('dayu.locale', locale)
        } catch {
            /* Storage may be disabled. */
        }
    }, [locale])

    return [locale, setLocale] as const
}

export function LanguageSwitch({ locale, onChange }: { locale: Locale; onChange: (locale: Locale) => void }) {
    return (
        <div className="language-switch" role="group" aria-label={locale === 'zh' ? '选择语言' : 'Select language'}>
            <button type="button" lang="zh-CN" aria-pressed={locale === 'zh'} onClick={() => onChange('zh')}>
                中文
            </button>
            <button type="button" lang="en" aria-pressed={locale === 'en'} onClick={() => onChange('en')}>
                EN
            </button>
        </div>
    )
}

export function Brand() {
    return (
        <span className="inline-flex items-center gap-2.5" aria-label="DAYU AI SUPPLY">
            <span className="brand-mark" aria-hidden="true">
                <span />
            </span>
            <span className="text-[17px] font-black tracking-[-0.07em] text-ink">
                DAYU<span className="text-primary">.</span>
                <span className="ml-1 font-semibold tracking-[-0.04em]">AI</span>
            </span>
        </span>
    )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <div className={`surface-card ${className}`}>{children}</div>
}
