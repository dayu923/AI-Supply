import { useEffect, useState, type ReactNode } from 'react'
import brand from './brand.svg'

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
    return <img className="brand-logo" src={brand} alt="DAYU.AI" width={668} height={192} />
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <div className={`surface-card ${className}`}>{children}</div>
}
