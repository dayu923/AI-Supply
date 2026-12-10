import { lazy, Suspense, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Checkbox, Input, Modal, Tag } from 'antd'
import { Megaphone, Pencil } from 'lucide-react'
import { PageLoading } from '../components/PageLoading'
import { ApiError, request, type AnnouncementResponse } from '../lib/api'
import { DashboardPanel } from './DashboardPanel'
import { useAdminErrorToast } from './useAdminErrorToast'
import type { AnnouncementDraft } from './AnnouncementEditor'

const AnnouncementEditor = lazy(() => import('./AnnouncementEditor'))

export function AnnouncementSettings({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const { message } = App.useApp()
    const client = useQueryClient()
    const key = ['admin-announcement']
    const query = useQuery({ queryKey: key, queryFn: () => request<AnnouncementResponse>('/admin/announcement') })
    useAdminErrorToast(query.error, chinese)
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState<AnnouncementDraft | null>(null)
    const save = useMutation({
        mutationFn: (body: AnnouncementDraft & { title: FormDataEntryValue | null; enabled: boolean }) =>
            request<AnnouncementResponse>('/admin/announcement', body),
        onSuccess: result => {
            client.setQueryData(key, result)
            setEditing(false)
            void message.success(tr('公告已保存', 'Announcement saved'))
        },
        onError: error => {
            const reason = error instanceof ApiError ? error.message : ''
            const copy = reason === 'Title and content are required to publish'
                ? tr('启用公告时请填写标题和内容。', 'Enter a title and message to publish.')
                : reason === 'Announcement content is too long'
                    ? tr('公告内容太长，请精简后保存。', 'Shorten the announcement and try again.')
                    : tr('公告保存失败，请重试。', 'Could not save the announcement. Try again.')
            void message.error(copy)
        }
    })
    const announcement = query.data?.announcement

    return <DashboardPanel id="announcement" title={tr('公告管理', 'Announcement')} icon={<Megaphone />}
        action={query.data ? <Button size="small" color="primary" variant="filled" icon={<Pencil />} aria-haspopup="dialog"
            onClick={() => { save.reset(); setDraft(null); setEditing(true) }}>{announcement ? tr('编辑公告', 'Edit announcement') : tr('新建公告', 'New announcement')}</Button>
            : query.isError && <Button size="small" onClick={() => void query.refetch()}>{tr('重试', 'Retry')}</Button>}>
        <div className="dashboard-tool-body">
            {query.isPending ? <PageLoading label={tr('正在读取公告…', 'Loading announcement…')} /> : announcement ? <div className="dashboard-announcement">
                <div className="dashboard-announcement-title">
                    {announcement.title && <strong>{announcement.title}</strong>}
                    <Tag color={announcement.enabled ? 'green' : undefined}>{announcement.enabled ? tr('已发布', 'Published') : tr('未发布', 'Unpublished')}</Tag>
                </div>
                {announcement.content && <p className="dashboard-announcement-summary">{announcement.content}</p>}
            </div> : <p className="dashboard-empty">{query.isError ? tr('公告暂不可用', 'Announcement unavailable') : tr('暂无公告', 'No announcement yet')}</p>}
        </div>
        <Modal open={editing} destroyOnHidden width={760} title={announcement ? tr('编辑公告', 'Edit announcement') : tr('新建公告', 'New announcement')}
            okText={tr('保存公告', 'Save announcement')} cancelText={tr('取消', 'Cancel')}
            confirmLoading={save.isPending} closable={{ disabled: save.isPending }} keyboard={!save.isPending}
            okButtonProps={{ htmlType: 'submit', form: 'announcement-editor', disabled: !draft }}
            cancelButtonProps={{ disabled: save.isPending }} onCancel={() => { if (!save.isPending) setEditing(false) }}>
            <form id="announcement-editor" onSubmit={event => {
                event.preventDefault()
                if (save.isPending || !draft) return
                const fields = new FormData(event.currentTarget)
                save.mutate({ ...draft, title: fields.get('title'), enabled: fields.has('enabled') })
            }}>
                <fieldset className="service-form dashboard-announcement-fields" disabled={save.isPending}>
                    <label>{tr('公告标题', 'Title')}
                        <Input name="title" maxLength={100} defaultValue={announcement?.title} />
                    </label>
                    <div className="announcement-editor-field">
                        <span id="announcement-content-label">{tr('公告内容', 'Message')}</span>
                        {editing && <Suspense fallback={<PageLoading label={tr('正在打开编辑器…', 'Opening the editor…')} />}>
                            <AnnouncementEditor chinese={chinese} disabled={save.isPending}
                                markup={announcement?.contentMarkup} text={announcement?.content} onChange={setDraft} />
                        </Suspense>}
                    </div>
                    <Checkbox name="enabled" defaultChecked={announcement?.enabled}>
                        {tr('向访客显示公告', 'Show announcement to visitors')}
                    </Checkbox>
                </fieldset>
            </form>
        </Modal>
    </DashboardPanel>
}
