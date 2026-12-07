import { createElement, type ReactNode } from 'react'

const textTags = new Set(['div', 'p', 'span', 'strong', 'b', 'em', 'i', 'mark', 'ul', 'ol', 'li', 'br', 'hr', 'blockquote', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'])
const ignoredTags = new Set(['script', 'style', 'template', 'iframe', 'object', 'svg', 'math', 'video', 'audio'])

function colorTone(value: string) {
    if (value === 'red' || value === 'darkred' || value === 'crimson') return 'danger'
    if (value === 'orange' || value === 'yellow' || value === 'gold') return 'warning'
    if (value === 'green' || value === 'darkgreen') return 'positive'
    if (value === 'blue' || value === 'navy') return 'accent'
    const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(value)
    if (!match || (match[4] !== undefined && Number(match[4]) < 0.5)) return
    const [, red, green, blue] = match.map(Number)
    if (red >= green + 7 && red >= blue + 7 && Math.abs(green - blue) <= 30) return 'danger'
    if (red >= green + 4 && green >= blue + 12) return 'warning'
    if (green >= red + 12 && green >= blue + 10) return 'positive'
    if (blue >= red + 12 && blue >= green + 8) return 'accent'
}

function textTone(value: string) {
    const text = value.trimStart()
    if (/^(?:❌|⛔|🚫|不处理的情况|不支持的情况|Do not\b|Not covered\b)/i.test(text)) return 'danger'
    if (/^(?:⚠|注意事项|购买前请读|Important\b|Warning\b)/i.test(text)) return 'warning'
    if (/^✅/.test(text)) return 'positive'
    if (/^📌/.test(text)) return 'accent'
}

function renderText(node: Node, key: number, tableLabel: string): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent
    if (!(node instanceof HTMLElement) || ignoredTags.has(node.localName)) return null
    const tag = node.localName
    const children = Array.from(node.childNodes, (child, index) => renderText(child, index, tableLabel))
    // Interpret known tones with local styles. Source styles and attributes stay inert.
    const background = colorTone(node.style.backgroundColor)
    const marker = tag === 'p' || tag === 'li' || /^h[1-6]$/.test(tag) ? textTone(node.textContent ?? '') : undefined
    const tone = marker ?? background ?? colorTone(node.style.color) ?? (tag === 'mark' ? 'accent' : undefined)
    const callout = (tone === 'danger' || tone === 'warning') && (tag === 'p' || /^h[1-6]$/.test(tag)) && Boolean(marker || background)
    const boxed = callout || (tag === 'div' && Boolean(background))
    const className = tone ? `copy-${tone}${boxed ? ' copy-callout' : ''}` : undefined
    if (tag === 'table') {
        return (
            <div className="product-table-scroll" key={key} role="region" aria-label={node.querySelector('caption')?.textContent?.trim() || tableLabel} tabIndex={0}>
                <table>{children}</table>
            </div>
        )
    }
    if (tag === 'td' || tag === 'th') {
        const cell = node as HTMLTableCellElement
        return createElement(tag, { key, className, colSpan: Math.min(cell.colSpan, 32), rowSpan: Math.min(cell.rowSpan, 100) }, children)
    }
    if (/^h[1-6]$/.test(tag) || (tag === 'p' && Number.parseFloat(node.style.fontSize) >= 17 && ['bold', '700', '800', '900'].includes(node.style.fontWeight))) {
        return <h3 key={key} className={className}>{children}</h3>
    }
    if (tag === 'br' || tag === 'hr') return createElement(tag, { key })
    return createElement(textTags.has(tag) ? tag : 'span', { key, className }, children)
}

export function ProductDescription({ markup, text, tableLabel }: { markup?: string | null; text?: string | null; tableLabel: string }) {
    if (markup && typeof document !== 'undefined') {
        const template = document.createElement('template')
        // Keep the source inert and recreate only text and structural elements.
        template.innerHTML = markup
        const content = Array.from(template.content.childNodes, (node, index) => renderText(node, index, tableLabel))
        return <div className="product-description-copy">{content}</div>
    }
    return (
        <div className="product-description-copy product-description-plain">
            {text?.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
                const tone = textTone(line)
                return <p key={index} className={tone ? `copy-${tone} copy-callout` : undefined}>{line}</p>
            })}
        </div>
    )
}
