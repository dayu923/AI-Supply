import { useMemo } from 'react'
import { createInstance } from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import type { Locale } from '@dayu/ui'
import { legacyLocalePath } from './localePath'
import { en, zh } from './messages/site'
import { en as serviceEn, zh as serviceZh } from './messages/service'
import { en as adminEn, zh as adminZh } from './messages/admin'

const namespaces = ['site', 'service', 'admin'] as const
export const i18n = createInstance()
void i18n.use(initReactI18next).init({
    lng: 'zh',
    fallbackLng: 'zh',
    supportedLngs: ['zh', 'en'],
    ns: namespaces,
    defaultNS: 'site',
    resources: {
        zh: { site: { copy: zh }, service: { copy: serviceZh }, admin: { copy: adminZh } },
        en: { site: { copy: en }, service: { copy: serviceEn }, admin: { copy: adminEn } }
    },
    interpolation: { escapeValue: false },
    initAsync: false
})

function rememberLanguage(language: string) {
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
    try {
        localStorage.setItem('dayu.locale', language)
    } catch {
        // Language still works when browser storage is disabled.
    }
}

export function initializeLocale() {
    const { pathname, search, hash } = window.location
    const legacy = legacyLocalePath(pathname)
    let locale: Locale = 'zh'
    try {
        if (localStorage.getItem('dayu.locale') === 'en') locale = 'en'
    } catch {
        // Use the default when browser storage is disabled.
    }
    if (legacy) {
        locale = legacy.locale
        window.history.replaceState(window.history.state, '', legacy.pathname + search + hash)
    }
    i18n.on('languageChanged', rememberLanguage)
    void i18n.changeLanguage(locale)
}

export function useI18n() {
    const { t, i18n: instance } = useTranslation(namespaces)
    const locale: Locale = instance.resolvedLanguage === 'en' ? 'en' : 'zh'
    const messages = useMemo(
        () => ({
            site: t('copy', { ns: 'site', returnObjects: true }) as typeof zh,
            service: t('copy', { ns: 'service', returnObjects: true }) as typeof serviceZh,
            admin: t('copy', { ns: 'admin', returnObjects: true }) as typeof adminZh
        }),
        [t]
    )
    return { locale, setLocale: (value: Locale) => void instance.changeLanguage(value), ...messages }
}
