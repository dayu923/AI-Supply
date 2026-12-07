import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, request, type AnnouncementResponse } from '../lib/api'

export function AnnouncementSettings({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const client = useQueryClient()
    const key = ['admin-announcement']
    const query = useQuery({ queryKey: key, queryFn: () => request<AnnouncementResponse>('/admin/announcement') })
    const save = useMutation({
        mutationFn: (fields: FormData) => request<AnnouncementResponse>('/admin/announcement', {
            title: fields.get('title'), content: fields.get('content'), enabled: fields.has('enabled')
        }),
        onSuccess: result => client.setQueryData(key, result)
    })
    const announcement = query.data?.announcement

    return <section className="surface-card service-card operations">
        {query.isPending ? <p role="status">{tr('正在读取公告…', 'Loading announcement…')}</p> : query.isError ? (
            <button className="secondary-button" type="button" onClick={() => void query.refetch()}>{tr('读取失败，重试', 'Could not load. Retry')}</button>
        ) : <form key={announcement?.version} onSubmit={event => {
            event.preventDefault()
            save.mutate(new FormData(event.currentTarget))
        }}>
            <fieldset className="service-form" disabled={save.isPending}>
                <label>{tr('公告标题', 'Title')}
                    <input name="title" maxLength={100} defaultValue={announcement?.title} />
                </label>
                <label>{tr('公告内容', 'Message')}
                    <textarea className="service-input" name="content" rows={7} maxLength={6000} defaultValue={announcement?.content} />
                </label>
                <label className="announcement-enabled"><input name="enabled" type="checkbox" defaultChecked={announcement?.enabled} />
                    {tr('向访客显示公告', 'Show announcement to visitors')}
                </label>
                <button className="button-primary" type="submit">{tr('保存公告', 'Save announcement')}</button>
            </fieldset>
        </form>}
        {save.isSuccess && <p role="status">{tr('公告已保存。', 'Announcement saved.')}</p>}
        {save.isError && <p role="alert">{save.error instanceof ApiError && save.error.code === 400
            ? tr('启用公告时请填写标题和内容。', 'Enter a title and message to publish.') : tr('保存失败，请重试。', 'Could not save. Try again.')}</p>}
    </section>
}
