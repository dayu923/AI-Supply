import { X } from 'lucide-react'

export function DialogClose({ label, onClose, disabled }: { label: string; onClose: () => void; disabled?: boolean }) {
    return <button type="button" className="glass-dialog-close" aria-label={label} title={label} onClick={onClose} disabled={disabled}>
        <X size={18} aria-hidden="true" />
    </button>
}
