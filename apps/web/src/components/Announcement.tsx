import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useI18n } from '../i18n'
import { request, type AnnouncementResponse } from '../lib/api'

const storageKey = 'dayu.announcement.dismissed'

export function Announcement() {
    const { site: t } = useI18n()
    const dialog = useRef<HTMLDialogElement>(null)
    const { data } = useQuery({
        queryKey: ['announcement'], queryFn: () => request<AnnouncementResponse>('/announcement'),
        staleTime: 0, refetchOnWindowFocus: false
    })
    const [dismissed, setDismissed] = useState(() => {
        try { return sessionStorage.getItem(storageKey) } catch { return null }
    })
    const announcement = data?.announcement
    const open = Boolean(announcement && announcement.version !== dismissed)
    useEffect(() => {
        const element = dialog.current
        if (open && element && !element.open) element.showModal()
    }, [open])

    if (!open || !announcement) return null
    function dismiss(version: string) {
        setDismissed(version)
        try { sessionStorage.setItem(storageKey, version) } catch { /* Storage may be disabled. */ }
        dialog.current?.close()
    }

    return <dialog ref={dialog} className="checkout-dialog announcement-dialog" aria-labelledby="announcement-title" onCancel={event => {
        event.preventDefault()
        dismiss(announcement.version)
    }}>
        <div className="checkout-dialog-content">
            <h2 id="announcement-title">{announcement.title}</h2>
            <p>{announcement.content}</p>
            <button className="button-primary" type="button" onClick={() => dismiss(announcement.version)}>{t.closeAnnouncement}</button>
        </div>
    </dialog>
}
