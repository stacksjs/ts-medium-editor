/**
 * HTML sanitizer and smart paste cleaner for Google Docs, Word, Apple Notes, and URLs.
 */

const BLOCKED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'OBJECT', 'EMBED', 'APPLET', 'META', 'LINK', 'BASE',
  'XML', 'TITLE', 'HEAD', 'FORM', 'BUTTON', 'TEXTAREA', 'SELECT', 'OPTION',
])

const ALLOWED_TAGS = new Set([
  'P', 'BR', 'HR', 'DIV', 'SPAN',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'STRIKE', 'CODE', 'PRE', 'MARK', 'SUB', 'SUP',
  'A', 'IMG', 'FIGURE', 'FIGCAPTION',
  'UL', 'OL', 'LI', 'INPUT',
  'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD',
])

const SAFE_URL_RE = /^(?:https?:\/\/|mailto:|tel:|\/|#)/i
const BARE_URL_RE = /^https?:\/\/[^\s<>"']+$/i

export function isBareUrl(text: string): boolean {
  return BARE_URL_RE.test(text.trim())
}

export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return ''
  if (SAFE_URL_RE.test(trimmed)) return trimmed
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return `mailto:${trimmed}`
  const host = trimmed.split('/')[0] || ''
  if (host.includes('.') && /^[a-z0-9.-]+$/i.test(host) && !host.startsWith('.') && !host.endsWith('.')) {
    return `https://${trimmed}`
  }
  return ''
}

function parseStyleProps(style: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of style.split(';')) {
    const colon = part.indexOf(':')
    if (colon === -1) continue
    const prop = part.slice(0, colon).trim().toLowerCase()
    const val = part.slice(colon + 1).trim()
    if (prop && val) map.set(prop, val)
  }
  return map
}

function isBoldWeight(weight: string | undefined): boolean {
  if (!weight) return false
  const w = weight.toLowerCase()
  if (w === 'bold' || w === 'bolder') return true
  const n = Number.parseInt(w, 10)
  return !Number.isNaN(n) && n >= 600
}

function isNormalWeight(weight: string | undefined): boolean {
  if (!weight) return false
  const w = weight.toLowerCase()
  if (w === 'normal' || w === 'lighter') return true
  const n = Number.parseInt(w, 10)
  return !Number.isNaN(n) && n < 600
}

function wrapChildren(doc: Document, nodes: Node[], tagName: string): HTMLElement {
  const el = doc.createElement(tagName)
  for (const n of nodes) el.appendChild(n)
  return el
}

function sanitizeNode(node: Node, doc: Document, pasteMode: boolean): Node[] {
  if (node.nodeType === 3) {
    return [doc.createTextNode(node.textContent || '')]
  }
  if (node.nodeType !== 1) return []

  const src = node as HTMLElement
  const tag = src.tagName.toUpperCase()

  if (BLOCKED_TAGS.has(tag) || tag.includes(':')) return []

  // Recursively sanitize children first
  const sanitizedChildren: Node[] = []
  for (const child of Array.from(src.childNodes)) {
    sanitizedChildren.push(...sanitizeNode(child, doc, pasteMode))
  }

  const styleMap = parseStyleProps(src.getAttribute('style') || '')

  // Google Docs wraps entire pasted fragments in `<b id="docs-internal-guid-..." style="font-weight:normal">`
  if (tag === 'B' || tag === 'STRONG') {
    const id = src.getAttribute('id') || ''
    if (id.startsWith('docs-internal-guid-') || isNormalWeight(styleMap.get('font-weight'))) {
      return sanitizedChildren
    }
    return [wrapChildren(doc, sanitizedChildren, 'strong')]
  }

  if (tag === 'I' || tag === 'EM') {
    if (styleMap.get('font-style')?.toLowerCase() === 'normal') return sanitizedChildren
    return [wrapChildren(doc, sanitizedChildren, 'em')]
  }

  if (tag === 'DEL' || tag === 'STRIKE' || tag === 'S') {
    return [wrapChildren(doc, sanitizedChildren, 's')]
  }

  // Convert styled spans (Google Docs / Word / Apple Notes) into semantic tags
  if (tag === 'SPAN') {
    let nodes = sanitizedChildren
    const wantBold = isBoldWeight(styleMap.get('font-weight'))
    const wantItalic = /italic|oblique/i.test(styleMap.get('font-style') || '')
    const deco = (styleMap.get('text-decoration') || styleMap.get('text-decoration-line') || '').toLowerCase()
    const wantUnderline = deco.includes('underline')
    const wantStrike = deco.includes('line-through')

    if (wantStrike) nodes = [wrapChildren(doc, nodes, 's')]
    if (wantUnderline) nodes = [wrapChildren(doc, nodes, 'u')]
    if (wantItalic) nodes = [wrapChildren(doc, nodes, 'em')]
    if (wantBold) nodes = [wrapChildren(doc, nodes, 'strong')]

    const dataFontSize = src.getAttribute('data-font-size')
    const dataColor = src.getAttribute('data-color')
    const dataTrigger = src.getAttribute('data-trigger')
    const dataId = src.getAttribute('data-id')

    if (dataFontSize || dataColor || dataTrigger) {
      const span = doc.createElement('span')
      if (dataFontSize) {
        const size = Number.parseInt(dataFontSize, 10)
        if (Number.isFinite(size) && size >= 8 && size <= 96) {
          span.setAttribute('data-font-size', String(size))
          span.style.fontSize = `${size}px`
        }
      }
      if (dataColor) {
        span.setAttribute('data-color', dataColor)
        span.style.color = dataColor
      }
      if (dataTrigger) {
        span.className = 'wysiwyg-mention'
        span.setAttribute('data-trigger', dataTrigger)
        if (dataId) span.setAttribute('data-id', dataId)
      }
      for (const n of nodes) span.appendChild(n)
      return [span]
    }

    return nodes
  }

  if (!ALLOWED_TAGS.has(tag)) {
    return sanitizedChildren
  }

  // Apple Notes wraps lines in plain <div>; normalize top-level plain divs on paste to <p>
  const outTag = pasteMode && tag === 'DIV' && !src.hasAttribute('data-callout') ? 'p' : tag.toLowerCase()
  const out = doc.createElement(outTag)

  if (outTag === 'a') {
    const href = normalizeUrl(src.getAttribute('href') || '')
    if (!href) return sanitizedChildren
    out.setAttribute('href', href)
    if (src.getAttribute('target') === '_blank') {
      out.setAttribute('target', '_blank')
      out.setAttribute('rel', 'noopener noreferrer')
    }
  }
  else if (outTag === 'img') {
    const srcAttr = src.getAttribute('src') || ''
    if (!SAFE_URL_RE.test(srcAttr) && !/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(srcAttr)) {
      return []
    }
    out.setAttribute('src', srcAttr)
    const alt = src.getAttribute('alt')
    if (alt) out.setAttribute('alt', alt)
    const title = src.getAttribute('title')
    if (title) out.setAttribute('title', title)
  }
  else if (outTag === 'input') {
    if (src.getAttribute('type') !== 'checkbox') return []
    out.setAttribute('type', 'checkbox')
    if ((src as HTMLInputElement).checked || src.hasAttribute('checked')) {
      out.setAttribute('checked', '')
      const inputOut = out as HTMLInputElement
      inputOut.checked = true
    }
  }
  else if (outTag === 'ul' && src.getAttribute('data-task-list') === 'true') {
    out.setAttribute('data-task-list', 'true')
  }
  else if (outTag === 'li' && src.hasAttribute('data-checked')) {
    out.setAttribute('data-checked', src.getAttribute('data-checked') === 'true' ? 'true' : 'false')
  }
  else if (outTag === 'div' && src.hasAttribute('data-callout')) {
    const ct = (src.getAttribute('data-callout') || 'NOTE').toUpperCase()
    out.className = 'wysiwyg-callout'
    out.setAttribute('data-callout', ct)
  }
  else if (outTag === 'pre' && src.hasAttribute('data-language')) {
    out.setAttribute('data-language', src.getAttribute('data-language')!)
  }
  else if (outTag === 'code') {
    const langMatch = (src.className || '').match(/language-[\w-]+/)
    if (langMatch) out.className = langMatch[0]
  }
  else if (outTag === 'mark') {
    const color = src.getAttribute('data-highlight') || styleMap.get('background-color') || '#fef08a'
    out.setAttribute('data-highlight', color)
    out.style.backgroundColor = color
  }

  // Preserve safe text-align on block elements
  const align = styleMap.get('text-align')?.toLowerCase()
  if (align && ['left', 'center', 'right', 'justify'].includes(align) && ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'td'].includes(outTag)) {
    out.style.textAlign = align
  }

  for (const child of sanitizedChildren) out.appendChild(child)
  return [out]
}

/**
 * Sanitize untrusted HTML while preserving all valid `ts-wysiwyg` formatting and structure.
 */
export function sanitizeHtml(html: string): string {
  const doc = document
  const wrapper = doc.createElement('div')
  wrapper.innerHTML = html
  const out = doc.createElement('div')
  for (const child of Array.from(wrapper.childNodes)) {
    for (const clean of sanitizeNode(child, doc, false)) out.appendChild(clean)
  }
  return out.innerHTML
}

/**
 * Clean HTML pasted from Google Docs, Microsoft Word, Apple Notes, or the web.
 */
export function cleanPastedHtml(html: string): string {
  // Strip Word/HTML comments and XML processing instructions before parsing
  const preCleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:o|w|m|v):[^>]*>/gi, '')
    .replace(/<xml[\s\S]*?<\/xml>/gi, '')

  const doc = document
  const wrapper = doc.createElement('div')
  wrapper.innerHTML = preCleaned
  const out = doc.createElement('div')
  for (const child of Array.from(wrapper.childNodes)) {
    for (const clean of sanitizeNode(child, doc, true)) out.appendChild(clean)
  }
  return out.innerHTML
}
