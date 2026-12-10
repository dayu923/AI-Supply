import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Button, Input, Popover } from 'antd'
import { Bold, Heading3, Italic, Link2, List, ListOrdered, Minus, Quote, Underline } from 'lucide-react'
import { useEffect, useState } from 'react'

export type AnnouncementDraft = { content: string; contentMarkup: string }

const extensions = [StarterKit.configure({
    heading: { levels: [3] }, link: { openOnClick: false }, code: false, codeBlock: false
})]

export default function AnnouncementEditor({ markup, text, chinese, disabled, onChange }: {
    markup?: string | null; text?: string; chinese: boolean; disabled: boolean; onChange: (draft: AnnouncementDraft) => void
}) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const editor = useEditor({
        extensions,
        content: markup || {
            type: 'doc',
            content: (text ?? '').split(/\r?\n/).map(line => ({
                type: 'paragraph', content: line ? [{ type: 'text', text: line }] : []
            }))
        },
        editorProps: { attributes: { class: 'announcement-rich announcement-editor-input', role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': 'announcement-content-label' } },
        shouldRerenderOnTransaction: true,
        onCreate: ({ editor }) => onChange({ content: editor.getText(), contentMarkup: editor.getHTML() }),
        onUpdate: ({ editor }) => onChange({ content: editor.getText(), contentMarkup: editor.getHTML() })
    })
    useEffect(() => { editor?.setEditable(!disabled) }, [disabled, editor])
    const [linkOpen, setLinkOpen] = useState(false)
    const [link, setLink] = useState('')
    const [badLink, setBadLink] = useState(false)
    if (!editor) return null

    function saveLink() {
        if (!editor) return
        const url = link.trim()
        if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
            setBadLink(true)
            return
        }
        const command = editor.chain().focus().extendMarkRange('link')
        if (editor.state.selection.empty && !editor.isActive('link')) {
            command.insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run()
        } else command.setLink({ href: url }).run()
        setLinkOpen(false)
    }

    const buttons = [
        { label: tr('小标题', 'Heading'), Icon: Heading3, active: editor.isActive('heading'), run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
        { label: tr('粗体', 'Bold'), Icon: Bold, active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
        { label: tr('斜体', 'Italic'), Icon: Italic, active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
        { label: tr('下划线', 'Underline'), Icon: Underline, active: editor.isActive('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
        { label: tr('项目列表', 'Bulleted list'), Icon: List, active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
        { label: tr('编号列表', 'Numbered list'), Icon: ListOrdered, active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
        { label: tr('引用', 'Quote'), Icon: Quote, active: editor.isActive('blockquote'), run: () => editor.chain().focus().toggleBlockquote().run() },
        { label: tr('分隔线', 'Divider'), Icon: Minus, run: () => editor.chain().focus().setHorizontalRule().run() }
    ]
    return <div className="announcement-editor">
        <div className="announcement-editor-toolbar" role="group" aria-label={tr('公告正文格式', 'Announcement formatting')}>
            {buttons.map(({ label, Icon, active, run }) => <Button key={label} size="small" type={active ? 'primary' : 'text'}
                icon={<Icon size={16} aria-hidden="true" />} title={label} aria-label={label} aria-pressed={active}
                disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={run} />)}
            <Popover trigger="click" open={linkOpen} onOpenChange={open => {
                if (open) { setLink(editor.getAttributes('link').href ?? ''); setBadLink(false) }
                setLinkOpen(open)
            }} content={<div className="announcement-editor-link">
                <Input value={link} autoFocus onChange={event => { setLink(event.target.value); setBadLink(false) }}
                    aria-label={tr('链接地址', 'Link address')} placeholder="https://" status={badLink ? 'error' : undefined}
                    onPressEnter={event => { event.preventDefault(); saveLink() }} />
                <div>
                    <Button size="small" type="primary" onClick={saveLink}>{tr('应用链接', 'Apply link')}</Button>
                    {editor.isActive('link') && <Button size="small" onClick={() => {
                        editor.chain().focus().extendMarkRange('link').unsetLink().run()
                        setLinkOpen(false)
                    }}>{tr('移除链接', 'Remove link')}</Button>}
                </div>
                {badLink && <small role="alert">{tr('请输入有效的 HTTP 或 HTTPS 链接。', 'Enter a valid HTTP or HTTPS link.')}</small>}
            </div>}>
                <Button size="small" type={editor.isActive('link') ? 'primary' : 'text'} icon={<Link2 size={16} aria-hidden="true" />}
                    title={tr('链接', 'Link')} aria-label={tr('链接', 'Link')} aria-expanded={linkOpen} disabled={disabled} />
            </Popover>
        </div>
        <EditorContent editor={editor} />
    </div>
}
