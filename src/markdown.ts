/**
 * Zero-dependency HTML <-> Markdown conversion with GFM tables, task lists,
 * GitHub callouts, whitespace-safe emphasis, and `{size:N}...{/size}` font sizes.
 *
 * @module ts-wysiwyg/markdown
 */

export const ZERO_WIDTH_ANCHOR: string = '\u200B'
export const FONT_SIZES: readonly [12, 14, 16, 18, 20, 24, 30, 36] = [12, 14, 16, 18, 20, 24, 30, 36] as const
export const DEFAULT_FONT_SIZE: number = 18

const CLASS_TO_SIZE: Record<string, number> = {
  'text-xs': 12,
  'text-sm': 14,
  'text-base': 16,
  'text-lg': 18,
  'text-xl': 20,
  'text-2xl': 24,
  'text-3xl': 30,
  'text-4xl': 36,
}

export interface ToMarkdownOptions {
  bullet?: '-' | '*' | '+'
  emphasis?: '_' | '*'
  fontSizes?: boolean
  defaultFontSize?: number
}

export interface FromMarkdownOptions {
  fontSizes?: boolean
  defaultFontSize?: number
  /** Emit inline `style="..."` attributes on font-size spans & aligned cells. Set `false` under strict `style-src 'self'` CSP. Default `true`. */
  inlineStyles?: boolean
}

const HARD_BREAK = String.fromCharCode(0)
const CALLOUT_RE = /^(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)$/

const escMd = (s: string): string =>
  s.replace(/\\/g, '\\\\').replace(/([*_`[\]~])/g, '\\$1').replace(/^(\s*)([#>])/gm, '$1\\$2')

const escHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: '\'',
  nbsp: '\u00A0',
}

const decodeEntities = (s: string): string =>
  s.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g, (m, dec?: string, hex?: string, named?: string) => {
    if (named) return NAMED_ENTITIES[named.toLowerCase()] ?? m
    const cp = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex!, 16)
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return m
    return String.fromCodePoint(cp)
  })

const collapseWs = (s: string): string =>
  s.replace(/\u200B/g, '').replace(/\s+/g, ' ')

const isSpace = (ch: string): boolean => ch === HARD_BREAK || /\s/.test(ch)

function wrap(text: string, open: string, close: string = open): string {
  let s = 0
  let e = text.length
  while (s < e && isSpace(text[s]!)) s++
  while (e > s && isSpace(text[e - 1]!)) e--
  return s === e ? text : `${text.slice(0, s)}${open}${text.slice(s, e)}${close}${text.slice(e)}`
}

function readInlineStyle(el: HTMLElement): { bold: -1 | 0 | 1, italic: -1 | 0 | 1, strike: 0 | 1, size: number | null } {
  const style = el.getAttribute('style') || ''
  let bold: -1 | 0 | 1 = 0
  let italic: -1 | 0 | 1 = 0
  let strike: 0 | 1 = 0
  let size: number | null = Number.parseInt(el.getAttribute('data-font-size') || '', 10) || null

  if (!size && el.classList) {
    for (const cls of el.classList) {
      if (CLASS_TO_SIZE[cls]) {
        size = CLASS_TO_SIZE[cls]!
        break
      }
    }
  }

  if (style) {
    const wm = /font-weight\s*:\s*([^;]+)/i.exec(style)
    if (wm) {
      const w = wm[1]!.trim().toLowerCase()
      const n = Number.parseInt(w, 10)
      bold = (w === 'normal' || w === 'lighter') ? -1 : (w === 'bold' || w === 'bolder') ? 1 : (!Number.isNaN(n) ? (n >= 600 ? 1 : -1) : 0)
    }
    const sm = /font-style\s*:\s*([^;]+)/i.exec(style)
    if (sm) {
      const fs = sm[1]!.trim().toLowerCase()
      italic = fs === 'normal' ? -1 : (fs === 'italic' || fs === 'oblique') ? 1 : 0
    }
    if (/text-decoration(?:-line)?\s*:[^;]*line-through/i.test(style)) strike = 1
    if (!size) {
      const fm = /font-size\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style)
      if (fm) size = Math.round(Number.parseFloat(fm[1]!))
    }
  }

  return { bold, italic, strike, size }
}

/** Strip `{size:N}` / `{/size}` font-size markers from Markdown text. */
export function stripFontSizeMarkers(text: string): string {
  return text.replace(/\{size:\d+\}|\{\/size\}/g, '')
}

/** Whether an HTML string represents an empty editor surface. */
export function isEmptyHtml(html: string): boolean {
  if (/<(?:img|iframe|video|audio|hr|table)\b/i.test(html)) return false
  return !html.replace(/\u200B/g, '').replace(/<br\s*\/?>/gi, '').replace(/&nbsp;/gi, ' ').replace(/<[^>]+>/g, '').trim()
}

/** Convert HTML (string or DOM element) to CommonMark + GFM Markdown. */
export function toMarkdown(source: string | HTMLElement, options: ToMarkdownOptions = {}): string {
  const bullet = options.bullet || '-'
  const emphasis = options.emphasis || '_'
  const emitSizes = options.fontSizes !== false
  const defaultSize = options.defaultFontSize ?? DEFAULT_FONT_SIZE

  let root: HTMLElement
  if (typeof source === 'string') {
    if (isEmptyHtml(source)) return ''
    root = document.createElement('div')
    root.innerHTML = source
  }
  else {
    if (isEmptyHtml(source.innerHTML)) return ''
    root = source
  }

  const children = (node: Node, depth: number): string =>
    Array.from(node.childNodes).map(c => render(c, depth)).join('')

  const applyStyledInline = (el: HTMLElement, content: string, tagBold: boolean, tagItalic: boolean): string => {
    const st = readInlineStyle(el)
    let out = content
    if ((tagItalic && st.italic !== -1) || (!tagItalic && st.italic === 1)) out = wrap(out, emphasis)
    if (st.strike === 1) out = wrap(out, '~~')
    if ((tagBold && st.bold !== -1) || (!tagBold && st.bold === 1)) out = wrap(out, '**')
    if (emitSizes && st.size && st.size !== defaultSize) out = wrap(out, `{size:${st.size}}`, '{/size}')
    return out
  }

  const renderCallout = (el: HTMLElement, depth: number): string | null => {
    const type = el.getAttribute('data-callout')?.toUpperCase()
    if (!type || !CALLOUT_RE.test(type)) return null
    const body = children(el, depth).replace(/\n{3,}/g, '\n\n').trim()
    const quoted = body ? `\n${body.split('\n').map(l => `> ${l}`.trimEnd()).join('\n')}` : ''
    return `\n\n> [!${type}]${quoted}\n\n`
  }

  function render(node: Node, depth: number): string {
    if (node.nodeType === 3) return escMd(collapseWs(node.textContent || ''))
    if (node.nodeType !== 1) return ''

    const el = node as HTMLElement
    const tag = el.tagName
    const inner = () => children(el, depth)

    switch (tag) {
      case 'BR': return `${HARD_BREAK}\n`
      case 'HR': return '\n\n---\n\n'
      case 'STRONG':
      case 'B': return applyStyledInline(el, inner(), true, false)
      case 'EM':
      case 'I': return applyStyledInline(el, inner(), false, true)
      case 'SPAN': return applyStyledInline(el, inner(), false, false)
      case 'S':
      case 'DEL':
      case 'STRIKE': return wrap(inner(), '~~')
      case 'CODE': {
        if (el.parentElement?.tagName === 'PRE') return el.textContent || ''
        const text = (el.textContent || '').replace(/\u200B/g, '')
        if (!text) return ''
        const fence = text.includes('`') ? '``' : '`'
        return `${fence}${text.startsWith('`') || text.endsWith('`') ? ` ${text} ` : text}${fence}`
      }
      case 'PRE': {
        const code = el.querySelector('code')
        const lang = /language-([\w-]+)/.exec(code?.className || el.className || '')?.[1] || el.getAttribute('data-language') || ''
        const text = ((code ? code.textContent : el.textContent) || '').replace(/\u200B/g, '').replace(/\n+$/, '')
        return text ? `\n\n\`\`\`${lang}\n${text}\n\`\`\`\n\n` : ''
      }
      case 'A': {
        const href = el.getAttribute('href') || ''
        const text = inner()
        return href ? `[${text}](${href.replace(/\(/g, '%28').replace(/\)/g, '%29')})` : text
      }
      case 'IMG': {
        const src = el.getAttribute('src') || ''
        if (!src) return ''
        const alt = el.getAttribute('alt') || ''
        const caption = el.closest('figure')?.querySelector(':scope > figcaption')?.textContent?.trim() || el.getAttribute('title') || ''
        const title = !caption ? '' : caption.includes('"') ? ` '${caption.replace(/'/g, '\u2019')}'` : ` "${caption}"`
        return `![${alt}](${src}${title})`
      }
      case 'FIGCAPTION':
      case 'NOSCRIPT':
      case 'INPUT': return ''
      case 'IFRAME': {
        const src = el.closest('figure')?.getAttribute('data-href') || el.getAttribute('src') || ''
        return src ? `\n\n${src}\n\n` : ''
      }
      case 'H1':
      case 'H2':
      case 'H3':
      case 'H4':
      case 'H5':
      case 'H6': {
        const text = inner().trim()
        return text ? `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n` : ''
      }
      case 'BLOCKQUOTE': {
        const callout = renderCallout(el, depth)
        if (callout) return callout
        const body = children(el, depth).replace(/\n{3,}/g, '\n\n').trim()
        return body ? `\n\n${body.split('\n').map(l => `> ${l}`.trimEnd()).join('\n')}\n\n` : ''
      }
      case 'UL':
      case 'OL': {
        const text = children(el, depth + 1).replace(/\n+$/, '')
        return text ? `\n\n${text}\n\n` : ''
      }
      case 'LI': {
        const parent = el.parentElement
        const cb = el.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null
        const isTask = Boolean(cb || parent?.getAttribute('data-task-list') === 'true' || el.hasAttribute('data-checked'))
        const checked = cb ? cb.checked : el.getAttribute('data-checked') === 'true'
        const idx = parent ? Array.from(parent.children).indexOf(el) + 1 : 1
        const marker = isTask ? `${bullet} [${checked ? 'x' : ' '}]` : (parent?.tagName === 'OL' ? `${idx}.` : bullet)
        const text = children(el, depth).replace(/^\n+|\n+$/g, '').trim()
        return text ? `${'  '.repeat(Math.max(0, depth - 1))}${marker} ${text}\n` : ''
      }
      case 'TABLE': {
        const matrix = Array.from(el.querySelectorAll('tr'))
          .map(r => Array.from(r.children).filter(c => c.tagName === 'TH' || c.tagName === 'TD').map(c => children(c, 0).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()))
          .filter(r => r.length > 0)
        if (matrix.length === 0) return ''
        const cols = Math.max(...matrix.map(r => r.length))
        const row = (r: string[]): string => `| ${Array.from({ length: cols }, (_, i) => r[i] || '').join(' | ')} |`
        return `\n\n${[row(matrix[0]!), `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`, ...matrix.slice(1).map(row)].join('\n')}\n\n`
      }
      case 'DIV': {
        const callout = renderCallout(el, depth)
        if (callout) return callout
        const rendered = inner().replace(new RegExp(`(?:${HARD_BREAK}\\n?)+$`), '')
        return !rendered.split(HARD_BREAK).join('').replace(/\u200B/g, '').trim() ? '' : `\n\n${rendered.trim()}\n\n`
      }
      case 'P':
      case 'FIGURE': {
        const rendered = inner().replace(new RegExp(`(?:${HARD_BREAK}\\n?)+$`), '')
        return !rendered.split(HARD_BREAK).join('').replace(/\u200B/g, '').trim() ? '' : `\n\n${rendered.trim()}\n\n`
      }
      default: return inner()
    }
  }

  let md = children(root, 0)
    .replace(/\u200B/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map(l => l.trimEnd())
    .join('\n')
    .replace(new RegExp(`(?:${HARD_BREAK}\\n?)+$`), '')
    .trim()
    .replace(new RegExp(HARD_BREAK, 'g'), '  ')

  if (emitSizes && md.includes('{size:')) {
    let prev = ''
    while (md !== prev) {
      prev = md
      md = md.replace(/(\*\*|_|~~)(\{size:\d+\})([\s\S]*?)(\{\/size\})\1/g, '$2$1$3$1$4')
    }
  }

  return md
}

const safeHref = (url: string): string => (/^(?:javascript|vbscript|data):/i.test(url.trim()) ? '' : url.trim())

function renderInline(text: string, emitSizes: boolean, defaultSize: number, inlineStyles: boolean): string {
  const tokens: string[] = []
  const stash = (html: string): string => `\u0001${tokens.push(html) - 1}\u0002`

  let out = text
    .replace(/``([^`]+)``|`([^`]+)`/g, (_m, a: string, b: string) => stash(`<code>${escHtml((a ?? b).trim())}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\)/g, (_m, alt: string, src: string, t1: string, t2: string) => {
      const s = safeHref(src)
      return s ? stash(`<img src="${escHtml(s)}" alt="${escHtml(decodeEntities(alt))}"${(t1 ?? t2) ? ` title="${escHtml(decodeEntities(t1 ?? t2))}"` : ''}>`) : escHtml(decodeEntities(alt))
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
      const h = safeHref(href.replace(/%28/g, '(').replace(/%29/g, ')'))
      const rendered = renderInline(label, emitSizes, defaultSize, inlineStyles)
      return h ? stash(`<a href="${escHtml(h)}">${rendered}</a>`) : rendered
    })

  out = escHtml(decodeEntities(out)).replace(/\\([\\*_`[\]~#>])/g, '$1')

  if (emitSizes && out.includes('{size:')) {
    const re = /\{size:(\d+)\}((?:(?!\{size:\d+\}|\{\/size\})[\s\S])*?)\{\/size\}/g
    let prev = ''
    while (out !== prev) {
      prev = out
      out = out.replace(re, (_m, raw: string, inner: string) => {
        const size = Number.parseInt(raw, 10)
        if (!Number.isFinite(size) || size === defaultSize) return inner
        const styleAttr = inlineStyles ? ` style="font-size: ${size}px"` : ''
        return `<span data-font-size="${size}"${styleAttr}>${inner}</span>`
      })
    }
  }

  return out
    .replace(/\*\*\*([\s\S]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([\s\S]+?)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w\\])_([^_\n]+?)_(?=$|[^\w])/g, '$1<em>$2</em>')
    .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>')
    .replace(/ {2}\n/g, '<br>')
    // eslint-disable-next-line no-control-regex
    .replace(/\u0001(\d+)\u0002/g, (_m, idx: string) => tokens[Number(idx)] ?? '')
}

const splitRow = (line: string): string[] =>
  line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim())

/** Convert Markdown to clean semantic HTML suitable for `ts-wysiwyg`. */
export function fromMarkdown(markdown: string, options: FromMarkdownOptions = {}): string {
  const emitSizes = options.fontSizes !== false
  const defaultSize = options.defaultFontSize ?? DEFAULT_FONT_SIZE
  const inlineStyles = options.inlineStyles !== false
  const normalized = markdown.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return ''

  const lines = normalized.split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) {
      i++
      continue
    }

    const fence = /^(`{3,}|~{3,})([\w-]*)\s*$/.exec(line.trim())
    if (fence) {
      const marker = fence[1]!
      const fenceChar = marker[0]!
      const fenceLen = marker.length
      const lang = fence[2] || ''
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`)
      const codeLines: string[] = []
      for (i++; i < lines.length && !closeRe.test(lines[i]!.trim()); i++) codeLines.push(lines[i]!)
      if (i < lines.length) i++
      blocks.push(`<pre${lang ? ` data-language="${escHtml(lang)}"` : ''}><code${lang ? ` class="language-${escHtml(lang)}"` : ''}>${escHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    if (/^(?:\s*[-*_]\s*){3,}$/.test(line)) {
      blocks.push('<hr>')
      i++
      continue
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      const lvl = heading[1]!.length
      blocks.push(`<h${lvl}>${renderInline(heading[2]!.replace(/\s+#+\s*$/, '').trim(), emitSizes, defaultSize, inlineStyles)}</h${lvl}>`)
      i++
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && splitRow(lines[i + 1]!).every(c => /^:?-{3,}:?$/.test(c))) {
      const heads = splitRow(line)
      const aligns = splitRow(lines[i + 1]!).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
      const body: string[][] = []
      for (i += 2; i < lines.length && lines[i]!.includes('|') && lines[i]!.trim(); i++) body.push(splitRow(lines[i]!))
      const cell = (tag: string, v: string, idx: number): string =>
        `<${tag}${aligns[idx] && inlineStyles ? ` style="text-align: ${aligns[idx]}"` : ''}>${renderInline(v, emitSizes, defaultSize, inlineStyles)}</${tag}>`
      blocks.push(`<table><thead><tr>${heads.map((h, idx) => cell('th', h, idx)).join('')}</tr></thead><tbody>${body.map(r => `<tr>${heads.map((_, idx) => cell('td', r[idx] || '', idx)).join('')}</tr>`).join('')}</tbody></table>`)
      continue
    }

    if (/^\s*>/.test(line)) {
      const qLines: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i]!)) qLines.push(lines[i++]!.replace(/^\s*>\s?/, ''))
      const cm = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(qLines[0]!.trim())
      blocks.push(cm
        ? `<div class="wysiwyg-callout" data-callout="${cm[1]!.toUpperCase()}">${fromMarkdown(qLines.slice(1).join('\n'), options) || '<p><br></p>'}</div>`
        : `<blockquote>${fromMarkdown(qLines.join('\n'), options)}</blockquote>`)
      continue
    }

    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const isTask = /^\s*[-*+]\s+\[([ xX])\]\s+/.test(line)
      const isOl = /^\s*\d+\.\s+/.test(line)
      const items: string[] = []
      while (i < lines.length) {
        const cur = lines[i]!
        const m = isTask ? /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(cur) : (isOl ? /^\s*\d+\.\s+(.*)$/.exec(cur) : /^\s*[-*+]\s+(.*)$/.exec(cur))
        if (!m) break
        i++
        if (isTask) {
          const checked = m[1]!.toLowerCase() === 'x'
          items.push(`<li data-checked="${checked}"><input type="checkbox"${checked ? ' checked' : ''}><span>${renderInline(m[2]!, emitSizes, defaultSize, inlineStyles)}</span></li>`)
        }
        else {
          items.push(`<li>${renderInline(m[1]!, emitSizes, defaultSize, inlineStyles)}</li>`)
        }
      }
      blocks.push(isTask ? `<ul data-task-list="true">${items.join('')}</ul>` : isOl ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
      continue
    }

    const pLines: string[] = []
    while (i < lines.length && lines[i]!.trim() && !/^(?:`{3,}|~{3,}|#{1,6}\s|\s*>|\s*(?:[-*+]|\d+\.)\s|(?:\s*[-*_]\s*){3,}$)/.test(lines[i]!)) {
      pLines.push(lines[i++]!)
    }
    blocks.push(`<p>${renderInline(pLines.join('\n'), emitSizes, defaultSize, inlineStyles)}</p>`)
  }

  return blocks.join('')
}
