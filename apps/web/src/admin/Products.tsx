import { useCallback, useEffect, useState, useTransition } from 'react'
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { App, Button, ConfigProvider, Input, InputNumber, Modal, Select, Switch, Table, Tag, Tooltip } from 'antd'
import { Card } from '@dayu/ui'
import { ApiError, request } from '../lib/api'
import { PageLoading } from '../components/PageLoading'
import { useAdminErrorToast } from './useAdminErrorToast'

type Product = {
    id: number
    name: string
    upstreamCode: string
    price: string
    upstreamCost: string | null
    cost: string | null
    published: boolean
    sellable: boolean
    salePauseReason: string | null
    revision: number
    stock: number | null
    races: string[]
    disabledRaces: string[]
    racePrices?: Record<string, string> | null
}
type LiveCost = {
    cost: string | null
    minimumPrice: string | null
    stock: number | null
    upstreamUnavailable?: boolean
    raceCosts?: { race: string; cost: string; minimumPrice: string }[]
}
type Audit = { id: string; operator: string; action: string; details: { id?: number; price?: string; published?: boolean; count?: number }; createdAt: string }

function isOffShelfError(error: Error | null) {
    return error instanceof ApiError && error.code === 404 && error.message === 'Product is unpublished upstream'
}

function productCost(product: Product) {
    return {
        queryKey: ['product-cost', product.id, product.upstreamCode],
        queryFn: () => request<LiveCost>('/admin/products/' + product.id + '/cost')
    }
}

function ProductEditor({ product, chinese, close, onUnavailable }: {
    product: Product; chinese: boolean; close: () => void; onUnavailable: (id: number) => Promise<unknown>
}) {
    const client = useQueryClient()
    const [price, setPrice] = useState<string | null>(product.price)
    const [disabledRaces, setDisabledRaces] = useState(() => new Set(product.disabledRaces))
    const [racePrices, setRacePrices] = useState(() => new Map(Object.entries(product.racePrices ?? {})))
    const live = useQuery({ ...productCost(product), refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
    const tr = (zh: string, en: string) => (chinese ? zh : en)
    const validPrice = (value: string) => /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0
    const priceValid = price !== null && validPrice(price)
    const raceCosts = live.data?.raceCosts ?? []
    const invalidRacePrice = raceCosts.some(({ race, minimumPrice }) => {
        const selectedPrice = racePrices.get(race) ?? price
        return !disabledRaces.has(race) && selectedPrice !== null && (!validPrice(selectedPrice) || Number(selectedPrice) < Number(minimumPrice))
    })
    const loading = live.isPending || live.isFetching
    const minimumPrice = live.data?.minimumPrice
    const belowCost = minimumPrice != null && price !== null && Number(price) < Number(minimumPrice)
    const save = useMutation({
        mutationFn: (body: { published: boolean; price?: string; revision?: number; racePrices?: Record<string, string>; disabledRaces?: string[] }) => request('/admin/products/' + product.id, body),
        onSuccess: async () => {
            await Promise.all([client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })])
            close()
        },
        onError: (error) => {
            if (['Retail price is below the current upstream cost', 'Option price is below the current upstream cost',
                'Select a valid product option'].includes(error.message)) void live.refetch()
        }
    })
    const offShelf = (!loading && live.isSuccess && live.data.upstreamUnavailable) || isOffShelfError(save.error)
    useAdminErrorToast(offShelf ? null : live.error ?? save.error, chinese)
    useEffect(() => {
        if (!offShelf) return
        void onUnavailable(product.id)
        close()
    }, [close, offShelf, onUnavailable, product.id])
    const canSave = !save.isPending && priceValid && !belowCost && !invalidRacePrice && live.isSuccess && !loading && !offShelf
    return (
        <Modal
            open
            centered
            title={tr('编辑定价', 'Edit pricing')}
            okText={product.published ? tr('保存', 'Save') : tr('保存定价草稿', 'Save price draft')}
            cancelText={tr('取消', 'Cancel')}
            onOk={() => {
                if (!canSave) return
                if (price === null) return
                save.mutate({
                    published: product.published, price, revision: product.revision,
                    ...(raceCosts.length ? { disabledRaces: raceCosts.filter(({ race }) => disabledRaces.has(race)).map(({ race }) => race), racePrices: Object.fromEntries(raceCosts.flatMap(({ race }) => {
                        const value = racePrices.get(race)
                        return value === undefined ? [] : [[race, value]]
                    })) } : {})
                })
            }}
            onCancel={() => {
                if (!save.isPending) close()
            }}
            okButtonProps={{ disabled: !canSave }}
            closable={{ disabled: save.isPending }}
            keyboard={!save.isPending}
            cancelButtonProps={{ disabled: save.isPending }}
            confirmLoading={save.isPending}
            footer={loading || offShelf ? null : undefined}
            styles={{ container: { padding: 16 } }}
        >
            {!offShelf && (loading ? <PageLoading label={tr('正在获取上游报价和库存…', 'Loading supplier prices and stock…')} /> : !live.data || live.isError
                ? <p>{tr('关闭后重新打开可再次查询报价。', 'Close and reopen to request another quote.')}</p>
                : <div className="admin-product-editor">
                <strong>{product.name}</strong>
                <div className="admin-row-actions">
                    <span>{tr('成本', 'Cost')} <strong className="admin-cost money">{live.data.cost ?? '—'}</strong></span>
                    <span>{tr('库存', 'Stock')} {live.data.stock ?? '—'}</span>
                </div>
                <label htmlFor="admin-product-price">{raceCosts.length ? tr('默认零售价', 'Default retail price') : tr('零售价', 'Retail price')}</label>
                <InputNumber
                    id="admin-product-price"
                    className="money-input"
                    stringMode
                    controls={false}
                    value={price}
                    onChange={setPrice}
                    status={belowCost ? 'error' : undefined}
                    style={{ width: '100%' }}
                />
                {raceCosts.map(({ race, cost, minimumPrice }) => {
                    const selectedPrice = racePrices.get(race)
                    const effective = selectedPrice ?? price
                    const invalid = !disabledRaces.has(race) && effective !== null && (!validPrice(effective) || Number(effective) < Number(minimumPrice))
                    const label = tr('渠道零售价', 'Option retail price') + ' · ' + race
                    return <div key={race} className="admin-product-option">
                        <label><span>{label}</span>
                            <InputNumber
                                aria-label={label}
                                stringMode controls={false}
                                placeholder={tr('留空使用默认零售价', 'Blank uses the default retail price')}
                                value={selectedPrice ?? null} status={invalid ? 'error' : undefined}
                                style={{ width: '100%' }}
                                onChange={value => setRacePrices(current => {
                                    const next = new Map(current)
                                    if (value === null) next.delete(race)
                                    else next.set(race, value)
                                    return next
                                })}
                            />
                        </label>
                        <div className="admin-row-actions">
                            <Switch aria-label={tr('渠道可售', 'Option available') + ' · ' + race} checked={!disabledRaces.has(race)}
                                checkedChildren={tr('可售', 'Available')} unCheckedChildren={tr('停用', 'Disabled')}
                                onChange={enabled => setDisabledRaces(current => {
                                    const next = new Set(current)
                                    if (enabled) next.delete(race)
                                    else next.add(race)
                                    return next
                                })} />
                            <small>{tr('成本', 'Cost')} <strong className="admin-cost money">{cost}</strong> · {tr('最低零售价', 'Minimum retail price')} <span className="money">{minimumPrice}</span></small>
                        </div>
                    </div>
                })}
                {invalidRacePrice && <span role="alert" className="admin-editor-error">
                    {tr('请检查各渠道的售价，留空时默认售价也须达到该渠道的最低价。', 'Check each option price. When blank, the default price must meet its minimum.')}
                </span>}
                {belowCost && (
                    <span role="alert" className="admin-editor-error">
                        {tr('零售价低于最新采购成本，最低零售价为', 'Retail price is below cost. Minimum price:')} <span className="money">{live.data?.minimumPrice}</span>
                    </span>
                )}
            </div>)}
        </Modal>
    )
}

type CatalogPage = { rows: Product[]; total: number; currency: string; categories: { categoryId: number; categoryName: string }[] }
type BatchRow = {
    id: number; name: string; reason?: string
    oldPrice?: string; price?: string; cost?: string | null; agentPricesRaised?: number
}
type BatchPreview = { rows: BatchRow[]; preview: string | null }
type BatchResult = { id: number; name: string; ok: boolean; reason?: string }
type SyncStatus = { running: boolean; lastSucceeded: string | null; lastFailed: string | null; failedCount: number }
type SyncResult = { count: number; failedIds: number[]; unavailableIds?: number[]; status?: 'running'; requestedAt?: string }

function ProductBatch({ products, chinese, currency, close, done }: {
    products: Product[]; chinese: boolean; currency: string; close: () => void; done: (failed: Set<number>) => void
}) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const [race, setRace] = useState('')
    const [percentInput, setPercentInput] = useState('0')
    const [settledPercent, setSettledPercent] = useState('0')
    const percent = percentInput.trim().replace(',', '.')
    const races = [...new Set(products.flatMap(product => product.races))]
    const ids = products.map(product => product.id)
    const validPercent = /^-?\d{1,4}(\.\d{1,2})?$/.test(percent) && Number(percent) >= -99 && Number(percent) <= 1000
    const invalidPercent = Boolean(percent && percent !== '-' && !validPercent)
    const readyForPreview = validPercent && percent === settledPercent
    useEffect(() => {
        if (!validPercent || percent === settledPercent) return
        const timer = window.setTimeout(() => setSettledPercent(percent), 350)
        return () => window.clearTimeout(timer)
    }, [validPercent, percent, settledPercent])

    const preview = useQuery({
        queryKey: ['product-batch-preview', ids, race, settledPercent],
        enabled: readyForPreview,
        staleTime: 0,
        gcTime: 0,
        retry: false,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        queryFn: async ({ signal }) => {
            const batches: BatchPreview[] = []
            for (let offset = 0; offset < ids.length; offset += 10) {
                batches.push(await request<BatchPreview>('/admin/products/batch/preview', {
                    ids: ids.slice(offset, offset + 10), action: 'adjust', percent: settledPercent, ...(race && { race })
                }, undefined, signal))
            }
            return batches
        }
    })
    const apply = useMutation({
        mutationFn: async ({ batches, previous = [] }: { batches: BatchPreview[]; previous?: BatchResult[] }) => {
            const results = [...previous]
            const unconfirmed: BatchPreview[] = []
            for (const batch of batches) {
                if (!batch.preview) continue
                try {
                    const response = await request<{ results: BatchResult[] }>('/admin/products/batch/apply', { preview: batch.preview })
                    results.push(...response.results)
                } catch (error) {
                    if (!(error instanceof ApiError) || error.code >= 500 || error.code === 429) {
                        unconfirmed.push(batch)
                        continue
                    }
                    results.push(...batch.rows.filter(row => !row.reason).map(({ id, name }) => ({ id, name, ok: false, reason: error.message })))
                }
            }
            return { results, unconfirmed }
        },
        onSuccess: ({ results, unconfirmed }) => done(new Set([
            ...results.filter(result => !result.ok).map(result => result.id),
            ...unconfirmed.flatMap(batch => batch.rows.filter(row => !row.reason).map(row => row.id))
        ]))
    })
    useAdminErrorToast(preview.error, chinese)
    const reason: Record<string, string> = {
        MISSING: tr('找不到商品', 'Product no longer exists'),
        OPTION_UNAVAILABLE: tr('该商品没有所选渠道', 'Option unavailable for this product'),
        UNPRICED: tr('请先设置默认零售价', 'Set a default retail price first'),
        INVALID_PRICE: tr('调价结果超出范围', 'Adjusted price is outside the supported range'),
        COST_UNAVAILABLE: tr('实时成本暂不可用', 'Live cost unavailable'),
        UPSTREAM_OFF_SHELF: tr('上游已下架', 'Unpublished upstream'),
        BELOW_COST: tr('新售价低于实时成本', 'New retail price is below live cost'),
        UNCHANGED: tr('无需修改', 'Already up to date'),
        'Batch preview is invalid or expired': tr('预览已过期，请核对当前商品状态', 'Preview expired. Check the current product state.'),
        'Upstream base cost changed': tr('上游原价已变，请重新预览', 'The upstream base price changed. Preview again.'),
        'Product is unpublished upstream': tr('上游已下架', 'Unpublished upstream'),
        'The API server outbound IP is not on the supplier allowlist': tr('API 服务出口 IP 未加入上游白名单', 'API server outbound IP is not on the supplier allowlist'),
        'Conflicting request or order state': tr('商品已变更，请重新计算', 'Product changed. Preview again.')
    }
    const batches = readyForPreview && preview.isSuccess && !preview.isFetching ? preview.data : []
    const calculating = (validPercent && percent !== settledPercent) || preview.isFetching
    const rows: BatchRow[] = (readyForPreview ? preview.data : undefined)?.flatMap(batch => batch.rows) ?? products.map(product => {
        const base = { id: product.id, name: product.name }
        if (race && !product.races.includes(race)) return { ...base, reason: 'OPTION_UNAVAILABLE' }
        const price = race && product.racePrices && Object.hasOwn(product.racePrices, race) ? product.racePrices[race] : product.price
        const oldPrice = Number(price).toFixed(2)
        return { ...base, oldPrice }
    })
    const locked = apply.isPending || Boolean(apply.data)
    const unconfirmed = apply.data?.unconfirmed ?? []
    return (
        <Modal open centered width={1040} title={tr('百分比调价', 'Adjust by percentage')}
            closable={{ disabled: apply.isPending }} keyboard={!apply.isPending} onCancel={apply.isPending ? undefined : close}
            footer={<>
                <Button disabled={apply.isPending} onClick={close}>{tr('关闭', 'Close')}</Button>
                {unconfirmed.length > 0
                    ? <Button type="primary" loading={apply.isPending}
                        onClick={() => apply.mutate({ batches: unconfirmed, previous: apply.data?.results })}>{tr('重试未确认项', 'Retry unconfirmed changes')}</Button>
                    : !apply.data && <Button type="primary" loading={apply.isPending}
                        disabled={!batches.some(batch => batch.preview)}
                        onClick={() => apply.mutate({ batches })}>{tr('确认调价', 'Apply price change')}</Button>}
            </>}>
            <div className="admin-batch-fields">
                <label>{tr('调价渠道', 'Option to adjust')}
                    <Select aria-label={tr('调价渠道', 'Option to adjust')} value={race} disabled={locked} onChange={setRace}
                        options={[
                            { value: '', label: tr('默认零售价', 'Default retail price') },
                            ...races.map(race => ({ value: race, label: race }))
                        ]} />
                </label>
                <label>{tr('调价百分比', 'Price change percentage')}
                    <Input inputMode="decimal" suffix="%" value={percentInput} aria-invalid={invalidPercent}
                        status={invalidPercent ? 'error' : undefined} aria-describedby={invalidPercent ? 'batch-percentage-error' : undefined}
                        disabled={locked} onChange={event => setPercentInput(event.target.value)} />
                </label>
            </div>
            {invalidPercent && <p id="batch-percentage-error" className="admin-editor-error">
                {tr('请输入 −99 到 1000 之间的百分比，最多两位小数。', 'Enter a percentage from -99 to 1000 with up to two decimal places.')}
            </p>}
            <p>{tr('已选', 'Selected')} {products.length} {tr('件商品。调后售价 = 上游原价 × (1 + 调价百分比)，确认时重新核价。',
                'products. New retail price = upstream base price × (1 + adjustment). Prices are verified when applied.')}</p>
            <Table<BatchRow> size="small" rowKey="id" pagination={false} dataSource={rows} loading={calculating} scroll={{ x: 770, y: '45dvh' }} columns={[
                { title: tr('商品', 'Product'), dataIndex: 'name', width: 290 },
                { title: tr('上游原价', 'Upstream base price'), align: 'right', width: 132,
                    render: (_, row) => row.cost ? <span className="money">{row.cost} {currency}</span> : '—' },
                { title: tr('当前零售价', 'Current retail price'), align: 'right', width: 132,
                    render: (_, row) => row.oldPrice && Number(row.oldPrice) > 0 ? <span className="money">{row.oldPrice} {currency}</span> : '—' },
                { title: tr('调后售价', 'New retail price'), align: 'right', width: 132,
                    render: (_, row) => row.price ? <strong className="admin-cost money">{row.price} {currency}</strong> : '—' },
                { title: tr('结果及影响', 'Result and impact'), render: (_, row) => {
                    const result = apply.data?.results.find(result => result.id === row.id)
                    const problem = result?.reason ?? row.reason
                    if (problem) return <Tag color={result ? 'error' : undefined}>{reason[problem] ?? problem}</Tag>
                    if (result?.ok) return <Tag color="success">{tr('已应用', 'Applied')}</Tag>
                    if (unconfirmed.some(batch => batch.rows.some(item => item.id === row.id))) {
                        return <Tag color="warning">{tr('结果未确认', 'Unconfirmed')}</Tag>
                    }
                    if (calculating) return tr('正在核对', 'Checking')
                    if (row.agentPricesRaised) return tr('上调代理价', 'Agent prices raised') + ' ' + row.agentPricesRaised
                    return batches.some(batch => batch.preview) ? tr('待确认', 'Ready') : '—'
                } }
            ]} />
            {preview.isError && readyForPreview && !apply.data &&
                <Button type="link" onClick={() => void preview.refetch()}>{tr('重新计算', 'Recalculate')}</Button>}
        </Modal>
    )
}

function PublicationSwitch({ product, chinese, refresh, onUnavailable }: {
    product: Product; chinese: boolean; refresh: () => Promise<unknown>; onUnavailable: (id: number) => Promise<unknown>
}) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const action = useMutation({
        mutationFn: (change: { published: boolean; revision: number }) =>
            request<Pick<Product, 'published' | 'revision'>>('/admin/products/' + product.id, change),
        onSuccess: refresh,
        onError: error => {
            if (isOffShelfError(error)) return onUnavailable(product.id)
            if (error instanceof ApiError && error.code === 409) return refresh()
        }
    })
    const current = action.data && action.data.revision > product.revision ? action.data : product
    useAdminErrorToast(isOffShelfError(action.error) ? null : action.error, chinese)
    return <div className="admin-publication">
        <Switch aria-label={tr('上下架', 'Publication') + ' · ' + product.name}
            checked={current.published} loading={action.isPending} checkedChildren={tr('上架', 'On')} unCheckedChildren={tr('下架', 'Off')}
            onChange={published => action.mutate({ published, revision: current.revision })} />
    </div>
}

function ProductAudit({ chinese, currency, close }: { chinese: boolean; currency: string; close: () => void }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const audit = useQuery({ queryKey: ['audit', 'products'], queryFn: () => request<Audit[]>('/admin/audit?scope=products') })
    useAdminErrorToast(audit.error, chinese)
    return <Modal open centered width={840} title={tr('操作记录', 'Activity log')} onCancel={close}
        footer={<Button onClick={close}>{tr('关闭', 'Close')}</Button>}>
        <Table<Audit> rowKey="id" size="small" dataSource={audit.data} loading={audit.isFetching}
            scroll={{ x: 650, y: '45dvh' }} pagination={{ pageSize: 10, showSizeChanger: false }}
            locale={{ emptyText: audit.isError ? tr('记录暂不可用', 'Activity unavailable') : tr('暂无操作记录', 'No activity yet') }}
            columns={[
                { title: tr('时间', 'Time'), dataIndex: 'createdAt', width: 170, render: date =>
                    <time dateTime={date}>{new Date(date).toLocaleString(chinese ? 'zh-CN' : 'en')}</time> },
                { title: tr('操作', 'Action'), width: 158, render: (_, event) => event.action === 'catalog.sync'
                    ? tr('同步上游商品', 'Sync upstream catalog') : tr('更新商品', 'Update product') },
                { title: tr('详情', 'Details'), render: (_, { action, details }) => action === 'catalog.sync'
                    ? tr('已同步', 'Synced') + ' ' + details.count
                    : <>#{details.id} · <span className="money">{details.price} {currency}</span> ·{' '}
                        {details.published ? tr('上架', 'Published') : tr('下架', 'Unpublished')}</> },
                { title: tr('操作人', 'Operator'), dataIndex: 'operator', className: 'admin-audit-operator' }
            ]} />
    </Modal>
}

export default function Products({ chinese }: { chinese: boolean }) {
    const tr = (zh: string, en: string) => chinese ? zh : en
    const { message } = App.useApp()
    const client = useQueryClient()
    const [changingFilters, startTransition] = useTransition()
    const [category, setCategory] = useState<number>()
    const [state, setState] = useState('')
    const [search, setSearch] = useState('')
    const [page, setPage] = useState(1)
    const [selected, setSelected] = useState<Product[]>([])
    const [editing, setEditing] = useState<Product>()
    const [batch, setBatch] = useState<Product[]>()
    const [showAudit, setShowAudit] = useState(false)
    const query = new URLSearchParams({ page: String(page), search, state })
    if (category !== undefined) query.set('category', String(category))
    const catalog = useSuspenseQuery({
        queryKey: ['products', query.toString()],
        queryFn: () => request<CatalogPage>('/admin/products/page?' + query)
    })
    const refresh = useCallback(() => Promise.all([
        client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['audit'] })
    ]), [client])
    const onUnavailable = useCallback((id: number) => {
        setSelected(current => current.filter(product => product.id !== id))
        void message.error({
            key: 'upstream-product-unavailable',
            content: chinese ? '上游已下架该商品，商品已从管理列表移除。' : 'The supplier unpublished this product. It was removed from the list.'
        })
        return refresh()
    }, [chinese, message, refresh])
    const sync = useMutation({
        mutationFn: () => request<SyncResult>('/admin/catalog/sync', {}),
        onSuccess: result => {
            if (result.status === 'running') return
            const unavailable = new Set(result.unavailableIds)
            if (unavailable.size) setSelected(current => current.filter(product => !unavailable.has(product.id)))
            return refresh()
        }
    })
    const since = sync.data?.status === 'running' ? sync.data.requestedAt : undefined
    const progress = useQuery({
        queryKey: ['catalog-sync-status', since], queryFn: () => request<SyncStatus>('/admin/catalog/sync'),
        enabled: Boolean(since), refetchOnWindowFocus: false, refetchOnReconnect: false,
        refetchInterval: query => query.state.data?.running === false || query.state.status === 'error' ? false : 2000
    })
    const syncFinished = Boolean(since && progress.data?.running === false)
    const joinedSucceeded = syncFinished && (progress.data?.lastSucceeded ?? '') >= (since ?? '') &&
        (progress.data?.lastSucceeded ?? '') >= (progress.data?.lastFailed ?? '')
    const waitingForSync = Boolean(since && !syncFinished && !progress.isError)
    const syncFailed = Boolean(since && (progress.isError || (syncFinished && !joinedSucceeded)))
    const syncFailureMessage = tr('未确认上游同步完成，请重试。', 'Upstream sync completion could not be confirmed. Try again.')
    useAdminErrorToast(sync.error ?? catalog.error, chinese)
    useEffect(() => {
        if (joinedSucceeded) void refresh()
    }, [joinedSucceeded, refresh])
    useEffect(() => {
        if (syncFailed) void message.error({ key: 'catalog-sync-failed', content: syncFailureMessage })
    }, [message, syncFailed, syncFailureMessage])
    function resetSelection() {
        setPage(1)
        setSelected([])
    }
    const money = (value: string | null) => value === null ? '—' : <span className="money">{value} {catalog.data?.currency}</span>
    const pauseReasons: Record<string, string> = {
        UNPUBLISHED: tr('商品未上架', 'Product is unpublished'),
        COST_UNVERIFIED: tr('没有已核对的成本', 'Cost has not been verified'),
        BELOW_COST: tr('售价低于已核对的成本', 'Retail price is below verified cost'),
        UNSUPPORTED_OPTIONS: tr('包含暂不支持的必填规格', 'Some required options are not supported'),
        NO_ENABLED_OPTIONS: tr('所有购买渠道都已停用', 'All purchase options are disabled')
    }
    const listLoading = sync.isPending || waitingForSync || catalog.isFetching || changingFilters
    return <Card className="operations admin-products">
        <div className="operations-toolbar">
            <Input.Search aria-label={tr('商品名称或货号', 'Product name or code')} placeholder={tr('搜索名称或货号', 'Search by name or code')}
                allowClear onSearch={value => startTransition(() => { setSearch(value.trim()); resetSelection() })} style={{ maxWidth: 255 }} />
            <Select aria-label={tr('商品分类', 'Product category')} value={category} allowClear placeholder={tr('全部分类', 'All categories')}
                onChange={value => startTransition(() => { setCategory(value); resetSelection() })}
                options={catalog.data?.categories.map(item => ({ value: item.categoryId, label: item.categoryName }))} />
            <Select aria-label={tr('上架状态', 'Publication status')} value={state}
                onChange={value => startTransition(() => { setState(value); resetSelection() })}
                options={[
                    { value: '', label: tr('全部状态', 'All statuses') },
                    { value: 'unpriced', label: tr('待定价', 'Needs price') },
                    { value: 'hidden', label: tr('待上架', 'Unpublished') },
                    { value: 'live', label: tr('已上架', 'Published') }
                ]} />
            <Button type="primary" loading={sync.isPending || waitingForSync}
                onClick={() => sync.mutate()}>{tr('同步上游商品', 'Sync upstream catalog')}</Button>
            <Button loading={catalog.isFetching || changingFilters} onClick={() => void catalog.refetch()}>{tr('刷新列表', 'Refresh list')}</Button>
            <Button aria-haspopup="dialog" onClick={() => setShowAudit(true)}>{tr('操作记录', 'Activity log')}</Button>
        </div>
        {sync.isSuccess && !since && <p role="status">{tr('已同步商品', 'Products synced')} {sync.data.count}
            {sync.data.failedIds.length > 0 && <> · {tr('成本复核失败', 'Failed cost checks')} {sync.data.failedIds.length}</>}
            {!!sync.data.unavailableIds?.length && <> · {tr('上游已下架', 'Unpublished upstream')} {sync.data.unavailableIds.length}</>}
        </p>}
        {waitingForSync && <p role="status">{tr('已有同步任务在运行，完成后自动刷新列表。', 'Catalog sync is already running. The list will refresh when it finishes.')}</p>}
        {joinedSucceeded && <p role="status">{tr('同步已完成，商品列表已刷新。', 'Catalog sync completed and the product list refreshed.')}
            {!!progress.data?.failedCount && <> · {tr('成本复核失败', 'Failed cost checks')} {progress.data.failedCount}</>}
        </p>}
        {showAudit && <ProductAudit chinese={chinese} currency={catalog.data.currency} close={() => setShowAudit(false)} />}
        {editing && <ProductEditor key={editing.id} product={editing} chinese={chinese} close={() => setEditing(undefined)} onUnavailable={onUnavailable} />}
        {batch && <ProductBatch products={batch} currency={catalog.data?.currency ?? ''} chinese={chinese} close={() => setBatch(undefined)}
            done={failed => { setSelected(current => current.filter(product => failed.has(product.id))); void refresh() }} />}
        <div className="admin-products-list" aria-busy={listLoading}>
            <div className="operations-toolbar">
                <Button disabled={!selected.length || listLoading} onClick={() => setBatch(selected)}>
                    {tr('百分比调价', 'Adjust by percentage')}
                </Button>
                <span aria-live="polite">{tr('已选', 'Selected')} {selected.length}</span>
                {selected.length > 0 && <Button type="link" onClick={() => setSelected([])}>{tr('清空所选', 'Clear selection')}</Button>}
            </div>
            <ConfigProvider theme={{ components: { Table: { rowSelectedBg: '#f0f6fe', rowSelectedHoverBg: '#e5effd' } } }}>
                <Table<Product> rowKey="id" dataSource={catalog.data.rows} loading={listLoading} scroll={{ x: 1090 }}
                    locale={{ emptyText: tr('没有匹配的商品。', 'No matching products.') }}
                    pagination={{ current: page, pageSize: 20, total: catalog.data.total, showSizeChanger: false, onChange: next => startTransition(() => setPage(next)) }}
                    rowSelection={{
                        selectedRowKeys: selected.map(product => product.id), preserveSelectedRowKeys: true,
                        getTitleCheckboxProps: () => ({ disabled: changingFilters, 'aria-label': tr('全选当前页', 'Select all on this page') }),
                        getCheckboxProps: product => ({ disabled: changingFilters, 'aria-label': product.name }),
                        onChange: (keys, rows) => {
                            const known = new Map([...selected, ...rows].map(row => [row.id, row]))
                            setSelected(keys.flatMap(key => known.get(Number(key)) ?? []))
                        }
                    }}
                    columns={[
                        { title: tr('商品', 'Product'), width: 350, render: (_, product) => <div className="admin-product-name">
                            <strong>{product.name}</strong>
                            {product.races.length > 0 && <small>{tr('渠道', 'Options')} {product.races.join(' / ')}</small>}
                        </div> },
                        { title: tr('成本', 'Cost'), align: 'right', render: (_, product) => {
                            const cost = product.cost ?? product.upstreamCost
                            return cost === null ? '—' : <strong className="admin-cost money">{cost} {catalog.data.currency}</strong>
                        } },
                        { title: tr('默认零售价', 'Default retail price'), align: 'right', render: (_, product) => money(product.price) },
                        { title: tr('库存', 'Stock'), align: 'center', dataIndex: 'stock', render: value => value ?? '—' },
                        { title: tr('商品状态', 'Product status'), align: 'center', render: (_, product) =>
                            product.sellable ? <Tag color="success">{tr('正常销售', 'On sale')}</Tag> :
                                <Tooltip title={pauseReasons[product.salePauseReason ?? '']}>
                                    <Tag color="warning" tabIndex={0}>{tr('暂停销售', 'Sales paused')}</Tag>
                                </Tooltip> },
                        { title: tr('上下架', 'Publication'), align: 'center', render: (_, product) =>
                            <PublicationSwitch product={product} chinese={chinese} refresh={refresh} onUnavailable={onUnavailable} /> },
                        { title: tr('操作', 'Actions'), render: (_, product) =>
                            <Button size="small" type="primary" onClick={() => setEditing(product)}>{tr('编辑定价', 'Edit pricing')}</Button> }
                    ]} />
            </ConfigProvider>
        </div>
    </Card>
}
