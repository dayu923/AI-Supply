export function legacyLocalePath(pathname: string) {
    const locale = pathname.split('/')[1]
    if (locale !== 'zh' && locale !== 'en') return undefined
    return { locale, pathname: '/' + pathname.slice(3).replace(/^\/+/, '') } as const
}
