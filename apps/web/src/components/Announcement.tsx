import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Megaphone } from 'lucide-react'
import { useI18n } from '../i18n'
import { request, type AnnouncementResponse } from '../lib/api'
import { DialogClose } from './DialogClose'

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

    return <dialog ref={dialog} className="checkout-dialog announcement-dialog glass-dialog-panel" aria-labelledby="announcement-title" onCancel={event => {
        event.preventDefault()
        dismiss(announcement.version)
    }}>
        <div className="checkout-dialog-content">
            <header className="dialog-heading announcement-heading">
                <span className="announcement-icon" aria-hidden="true"><Megaphone size={22} /></span>
                <h2 id="announcement-title">{announcement.title}</h2>
                <DialogClose label={t.closeAnnouncement} onClose={() => dismiss(announcement.version)} />
            </header>
            {announcement.contentMarkup
                ? <div className="announcement-body announcement-rich" dangerouslySetInnerHTML={{ __html: announcement.contentMarkup }} />
                : <div className="announcement-body announcement-plain">{announcement.content}</div>}
        </div>
    </dialog>
}
