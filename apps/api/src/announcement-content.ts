import { BadRequestException } from '@nestjs/common'
import sanitizeHtml from 'sanitize-html'
import { input } from './store'

const lineBreakTags = new Set(['p', 'h3', 'h4', 'li', 'br', 'hr', 'blockquote'])

export async function announcementContent(markup: unknown, text: unknown) {
    if (markup === undefined || markup === null) return { content: input(text, 0, 6000).trim(), contentMarkup: null }
    if (typeof markup !== 'string' || markup.length > 30_000) throw new BadRequestException('Announcement content is too long')
    const clean = sanitizeHtml(markup, {
        allowedTags: ['p', 'h3', 'h4', 'strong', 'em', 'u', 's', 'br', 'ul', 'ol', 'li', 'blockquote', 'hr', 'a'],
        allowedAttributes: { a: ['href', 'target', 'rel'], ol: ['start'] },
        allowedSchemes: ['http', 'https'],
        allowProtocolRelative: false,
        nestingLimit: 32,
        transformTags: {
            a: (tagName, { href }): sanitizeHtml.Tag => {
                if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) return { tagName: 'span', attribs: {} }
                return { tagName, attribs: { href, target: '_blank', rel: 'noopener noreferrer' } }
            }
        }
    })
    const { Parser } = await import('htmlparser2')
    const chunks: string[] = []
    new Parser({
        ontext: value => { chunks.push(value) },
        onclosetag: tag => { if (lineBreakTags.has(tag)) chunks.push('\n') }
    }).end(clean)
    const plain = chunks.join('').replace(/\n{3,}/g, '\n\n').trim()
    if (plain.length > 6000) throw new BadRequestException('Announcement content is too long')
    const content = plain.replace(/[\u200B-\u200D\uFEFF]/g, '').trim() ? plain : ''
    return { content, contentMarkup: content ? clean : null }
}
