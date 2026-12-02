import { Fragment, useEffect, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, BookOpen, ChevronRight, CirclePlay } from 'lucide-react'
import { Card } from '@dayu/ui'
import data from '../content/helpCenter.json'
import { useI18n } from '../i18n'
import { coverUrl } from '../lib/catalog'
import './helpCenter.css'

type ContentValue = string | number | boolean | ContentNode | ContentValue[]
type ContentNode = { [field: string]: ContentValue | undefined }

const text = {
    zh: {
        back: '返回帮助中心',
        missing: '找不到这篇文章',
        empty: '暂无帮助文章',
        toc: '文章目录',
        jump: '查看章节',
        video: '打开视频',
        views: (count: string) => `${count} 次浏览`
    },
    en: {
        back: 'Back to Help Center',
        missing: 'Article not found',
        empty: 'No help articles yet',
        toc: 'On this page',
        jump: 'Go to section',
        video: 'Open video',
        views: (count: string) => `${count} views`
    }
}

function isNode(value: ContentValue | undefined): value is ContentNode {
    return typeof value === 'object' && !Array.isArray(value)
}

function asText(value: ContentValue | undefined): string | undefined {
    return typeof value === 'string' && value ? value : undefined
}

function ArticleLink({ value, children }: { value: ContentValue | undefined; children?: ReactNode }) {
    const path = asText(isNode(value) ? value.href : value)
    const label = children ?? (isNode(value) ? asText(value.text) : undefined) ?? path
    const href = coverUrl(path)
    return href ? <a href={href}>{label}</a> : label
}

function Illustration({ value, caption }: { value: ContentValue; caption?: ContentValue }) {
    const image = isNode(value) ? value : { src: value }
    const src = coverUrl(asText(image.src))
    const description = asText(image.caption ?? caption)
    if (!src) return null
    return (
        <figure>
            <img
                src={src}
                alt={asText(image.alt) ?? description ?? ''}
                loading="lazy"
                decoding="async"
                width={typeof image.width === 'number' ? image.width : undefined}
                height={typeof image.height === 'number' ? image.height : undefined}
            />
            {description && <figcaption>{description}</figcaption>}
        </figure>
    )
}

function ArticleBody({ content, labels }: { content: ContentNode; labels: typeof text.zh }) {
    function sectionLink(target: string, label?: ReactNode) {
        if (target.startsWith('/') || /^https:\/\//i.test(target)) return <ArticleLink value={target}>{label}</ArticleLink>
        return <a href={`#${encodeURIComponent(target)}`}>{label ?? labels.jump}</a>
    }

    function renderTable(columns: ContentValue[], rows: ContentValue[]) {
        return (
            <div className="help-table-scroll">
                <table>
                    <thead>
                        <tr>
                            {columns.map((column, index) => (
                                <th scope="col" key={index}>
                                    {asText(column)}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.filter(isNode).map((row, index) => {
                            const cells = Object.entries(row).filter(([key]) => key !== 'link' && key !== 'target')
                            const target = asText(row.target)
                            return (
                                <tr key={index}>
                                    {columns.map((_, columnIndex) => {
                                        const value = cells[columnIndex]?.[1]
                                        const label = typeof value === 'number' ? value : asText(value)
                                        const last = columnIndex === columns.length - 1
                                        return (
                                            <td key={columnIndex}>
                                                {last && target ? (
                                                    sectionLink(target, label)
                                                ) : last && row.link ? (
                                                    <ArticleLink value={row.link}>{label}</ArticleLink>
                                                ) : (
                                                    label
                                                )}
                                            </td>
                                        )
                                    })}
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            </div>
        )
    }

    function renderItem(item: ContentValue, depth: number): ReactNode {
        if (isNode(item)) return renderNode(item, depth)
        if (Array.isArray(item)) return item.map((child, index) => <Fragment key={index}>{renderItem(child, depth)}</Fragment>)
        return item
    }

    function renderField(field: string, value: ContentValue, node: ContentNode, depth: number): ReactNode {
        switch (field) {
            case 'id':
            case 'blockId':
            case 'type':
            case 'level':
            case 'title':
            case 'name':
            case 'question':
            case 'step':
            case 'n':
            case 'caption':
            case 'linkText':
                return null
            case 'columns':
                return Array.isArray(value) && Array.isArray(node.rows) ? renderTable(value, node.rows) : null
            case 'rows':
                return null
            case 'toc':
                return (
                    Array.isArray(value) &&
                    value.length > 0 && (
                        <nav className="help-toc" aria-label={labels.toc}>
                            <h2>{labels.toc}</h2>
                            <ul>
                                {value.filter(isNode).map((entry) => {
                                    const id = asText(entry.id)
                                    return (
                                        id && (
                                            <li key={id}>
                                                {sectionLink(id, asText(entry.title))}
                                                <span>{asText(entry.desc)}</span>
                                            </li>
                                        )
                                    )
                                })}
                            </ul>
                        </nav>
                    )
                )
            case 'image':
                return <Illustration value={value} caption={node.caption} />
            case 'images':
                return Array.isArray(value) && value.map((image, index) => <Illustration key={index} value={image} />)
            case 'video': {
                if (!isNode(value)) return null
                const src = coverUrl(asText(value.src))
                return (
                    src && (
                        <video controls={value.controls !== false} preload="metadata" poster={coverUrl(asText(value.poster))}>
                            <source src={src} type={asText(value.type)} />
                            <ArticleLink value={src}>{labels.video}</ArticleLink>
                        </video>
                    )
                )
            }
            case 'sourceLink':
                return (
                    <p>
                        <ArticleLink value={value}>{labels.video}</ArticleLink>
                    </p>
                )
            case 'link':
            case 'relatedLink':
            case 'downloadUrl':
                return (
                    <p>
                        <ArticleLink value={value}>{asText(node.linkText)}</ArticleLink>
                    </p>
                )
            case 'command':
                return (
                    <pre>
                        <code>{asText(value)}</code>
                    </pre>
                )
            case 'flow':
            case 'steps':
            case 'items':
            case 'subItems':
            case 'preparation':
            case 'deliveryFormats':
            case 'faqNotes':
            case 'requirements':
            case 'links': {
                if (!Array.isArray(value) || value.length === 0) return null
                const List = field === 'flow' || field === 'steps' || value.some((item) => isNode(item) && typeof item.n === 'number') ? 'ol' : 'ul'
                return (
                    <List>
                        {value.map((item, index) => (
                            <li key={index}>{renderItem(item, depth)}</li>
                        ))}
                    </List>
                )
            }
            default:
                if (Array.isArray(value)) return renderItem(value, depth)
                if (isNode(value)) return renderNode(value, depth)
                if (field === 'warning' || field === 'criticalWarning' || field === 'criticalWarning2') return <p className="help-callout">{value}</p>
                if (field === 'highlight' || field === 'mnemonic')
                    return (
                        <p>
                            <strong>{value}</strong>
                        </p>
                    )
                return <p>{value}</p>
        }
    }

    function renderNode(node: ContentNode, depth: number): ReactNode {
        if (asText(node.href)) return <ArticleLink value={node} />
        const title = asText(node.title ?? node.name ?? node.question)
        const id = asText(node.blockId ?? node.id)
        const Heading = depth === 0 ? 'h2' : depth === 1 ? 'h3' : 'h4'
        const callout = node.type === 'alert' || node.type === 'criticalWarning' || node.type === 'mnemonicCard'
        return (
            <div id={id} className={callout ? 'help-callout' : undefined}>
                {title && <Heading>{title}</Heading>}
                {Object.entries(node).map(([field, value]) =>
                    value === undefined ? null : <Fragment key={field}>{renderField(field, value, node, title ? depth + 1 : depth)}</Fragment>
                )}
            </div>
        )
    }

    return (
        <div lang="zh-CN" className="help-body">
            {renderNode(content, 0)}
        </div>
    )
}

export function HelpCenter() {
    const { locale, site: t } = useI18n()
    const { articleId } = useParams()
    const { hash } = useLocation()
    const labels = text[locale]
    const article = data.articles.find((item) => item.id === articleId)
    const count = new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en')

    useEffect(() => {
        if (article && hash) document.getElementById(hash.slice(1))?.scrollIntoView()
    }, [article, hash])

    function metadata(item: (typeof data.articles)[number]) {
        return (
            <span className="help-meta">
                <time dateTime={item.publishedAt.replace(' ', 'T')}>{item.publishedAt.split(' ')[0]}</time>
                <span>{labels.views(count.format(item.views))}</span>
            </span>
        )
    }

    return (
        <div className="help-page">
            {articleId && (
                <Link className="back-link help-back" to="/help">
                    <ArrowLeft aria-hidden="true" />
                    {labels.back}
                </Link>
            )}
            <header className="service-heading">
                <h1 lang={article ? 'zh-CN' : undefined}>{articleId ? (article?.title ?? labels.missing) : t.helpCenter}</h1>
                {article && metadata(article)}
            </header>
            {article ? (
                <article>
                    <Card className="service-card help-article">
                        <ArticleBody content={article.content} labels={labels} />
                    </Card>
                </article>
            ) : (
                !articleId &&
                (data.articles.length > 0 ? (
                    <ul className="help-list">
                        {data.articles.map((item) => {
                            const Icon = item.type === 'video' ? CirclePlay : BookOpen
                            return (
                                <li key={item.id}>
                                    <Card className="help-list-card">
                                        <Link to={`/help/${encodeURIComponent(item.id)}`}>
                                            <span className="help-list-icon">
                                                <Icon aria-hidden="true" />
                                            </span>
                                            <span>
                                                <strong lang="zh-CN">{item.title}</strong>
                                                {metadata(item)}
                                            </span>
                                            <ChevronRight className="help-chevron" aria-hidden="true" />
                                        </Link>
                                    </Card>
                                </li>
                            )
                        })}
                    </ul>
                ) : (
                    <Card className="result-state">
                        <p>{labels.empty}</p>
                    </Card>
                ))
            )}
        </div>
    )
}
