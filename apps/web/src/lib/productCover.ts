const categoryCovers: ReadonlyArray<readonly [RegExp, string]> = [
    [/chat\s*gpt|openai|\bgpt\b|\bgpt\d/i, 'gpt'],
    [/谷歌|谷歌云|google|gemini/i, 'google'],
    [/claude|anthropic/i, 'claude'],
    [/grok|twitter|推特|cursor|\bx\b/i, 'grok'],
    [/设计类|设计工具|design\s*ai|midjourney|canva|figma/i, 'design'],
    [/\bmuse(?:\s*ai|\.ai)?\b/i, 'muse'],
    [/cap\s*cut|剪映/i, 'capcut'],
    [/you\s*tube|油管/i, 'youtube'],
    [/microsoft|微软|\boffice\b|\bcopilot\b|\bwindows\b/i, 'microsoft'],
    [/hey\s*gen/i, 'heygen'],
    [/可灵|kling/i, 'kling']
]

export function categoryCover(categoryName: string, productName: string): string | undefined {
    const match = categoryCovers.find(([pattern]) => pattern.test(categoryName)) ?? categoryCovers.find(([pattern]) => pattern.test(productName))
    return match ? '/product-covers/' + match[1] + '.jpg' : undefined
}
