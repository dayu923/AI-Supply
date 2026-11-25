import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card } from '@dayu/ui'
import { getMessages } from '../api'
import { Heading, Result, Tabs, useServiceText } from './ServicePieces'

export function Messages() {
  const { t } = useServiceText()
  const [status, setStatus] = useState<'unread' | 'read'>('unread')
  const [keyword, setKeyword] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [page, setPage] = useState(1)
  const query = useQuery({ queryKey: ['messages', status, submitted, page], queryFn: () => getMessages(page, submitted, status === 'unread' ? 0 : 1), retry: false, gcTime: 0 })
  function submit(event: FormEvent) { event.preventDefault(); setPage(1); setSubmitted(keyword.trim()) }
  return <>
    <Heading title={t.messagesTitle} intro={t.messagesIntro} />
    <Tabs active={status} onChange={next => { setStatus(next); setPage(1) }} items={[{ key: 'unread', label: t.unread }, { key: 'read', label: t.read }]} />
    <form className="service-form inline-form" onSubmit={submit}><label>{t.searchMessage}<input value={keyword} onChange={event => setKeyword(event.target.value)} /></label><button className="button-primary">{t.searchMessages}</button></form>
    <Result list loading={query.isPending} error={query.error} retry={() => void query.refetch()} empty={page === 1 && query.data?.list.length === 0}>
      <Card className="service-card"><strong>{t.messageCount(query.data?.total ?? 0)}</strong><p className="muted-note">{t.messageItemsUnknown}</p><div className="pagination"><button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>{t.previous}</button><span>{page}</span><button type="button" disabled={page * 10 >= (query.data?.total ?? 0)} onClick={() => setPage(page + 1)}>{t.next}</button></div></Card>
    </Result>
  </>
}
