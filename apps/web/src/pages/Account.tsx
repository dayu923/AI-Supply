import { useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Card } from '@dayu/ui'
import { getDevices, getOperationLog, getTranslationSettings, lookupIp } from '../api'
import { Heading, PagedList, Result, Tabs, useServiceText } from './ServicePieces'

type Tab = 'devices' | 'operations' | 'translation' | 'ipLookup'

function Devices() {
  const { t } = useServiceText()
  const query = useQuery({ queryKey: ['devices'], queryFn: getDevices, retry: false, gcTime: 0 })
  return <Result list loading={query.isPending} error={query.error} retry={() => void query.refetch()} empty={query.data?.list.length === 0}>
    <Card className="service-card"><div className="result-list">{query.data?.list.map(device => <div className="service-row" key={device.id}><strong>{device.current ? t.currentDevice : t.otherDevice}</strong><span>{t.ip}: {device.ip}</span><small>{device.user_agent}</small></div>)}</div></Card>
  </Result>
}

function Translation() {
  const { t } = useServiceText()
  const query = useQuery({ queryKey: ['translation-settings'], queryFn: getTranslationSettings, retry: false })
  return <Result loading={query.isPending} error={query.error} retry={() => void query.refetch()}><Card className="service-card count-card"><strong>{query.data?.enabled ? t.enabled : t.disabled}</strong><p>{t.languages}: {query.data?.languages.join(', ')}</p></Card></Result>
}

function IpLookup() {
  const { t } = useServiceText()
  const [ip, setIp] = useState('')
  const lookup = useMutation({ mutationFn: lookupIp })
  function submit(event: FormEvent) { event.preventDefault(); lookup.mutate(ip.trim()) }
  return <><form className="service-form inline-form" onSubmit={submit}><label>{t.ip}<input required maxLength={45} pattern="[0-9a-fA-F:.]+" value={ip} onChange={event => { setIp(event.target.value); lookup.reset() }} placeholder="203.0.113.1" /></label><button className="button-primary" disabled={lookup.isPending}>{t.ipSearch}</button></form><p className="muted-note">{t.ipPrivacy}</p>
    {(lookup.isPending || lookup.isError || lookup.data) && <Result loading={lookup.isPending} error={lookup.error} retry={() => lookup.mutate(ip.trim())}><Card className="service-card"><strong>{lookup.data?.ip}</strong><p>{t.country}: {lookup.data?.country}</p><p>{t.province}: {lookup.data?.province}</p><p>{t.city}: {lookup.data?.city}</p><p>{t.isp}: {lookup.data?.isp}</p></Card></Result>}
  </>
}

export function Account() {
  const { t } = useServiceText()
  const [tab, setTab] = useState<Tab>('devices')
  return <><Heading title={t.accountTitle} intro={t.accountIntro} /><Tabs active={tab} onChange={setTab} items={[
    { key: 'devices', label: t.devices }, { key: 'operations', label: t.operations }, { key: 'translation', label: t.translation }, { key: 'ipLookup', label: t.ipLookup },
  ]} />
    {tab === 'devices' && <Devices />}
    {tab === 'operations' && <PagedList id="operations" load={getOperationLog} renderItem={item => <div className="service-row" key={item.id}><strong>{item.content}</strong><span>{item.create_time}</span></div>} />}
    {tab === 'translation' && <Translation />}
    {tab === 'ipLookup' && <IpLookup />}
  </>
}
