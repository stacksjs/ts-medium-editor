import type { BlockType, WysiwygEditorInstance } from './types'
import { findBlockElement, getSelectionRange, setSelectionRange } from './dom/transaction'
import { ZERO_WIDTH_ANCHOR } from '../markdown'

interface InlinePattern {
  re: RegExp
  tag: 'strong' | 'em' | 's' | 'code'
}

const INLINE_PATTERNS: InlinePattern[] = [
  { re: /\*\*([^*\s][^*]*?)\*\*$/, tag: 'strong' },
  { re: /~~([^~\s][^~]*?)~~$/, tag: 's' },
  { re: /(?:^|[\s(])_([^_\s][^_]*?)_$/, tag: 'em' },
  { re: /`([^`\s][^`]*?)`$/, tag: 'code' },
]

function removeLeadingCharsFromBlock(block: HTMLElement, count: number): void {
  let remaining = count
  const walker = block.ownerDocument.createTreeWalker(block, 4)
  let node = walker.nextNode() as Text | null
  while (node && remaining > 0) {
    const clean = node.data.replaceAll(ZERO_WIDTH_ANCHOR, '')
    if (clean.length <= remaining) {
      remaining -= clean.length
      node.data = ''
    }
    else {
      node.data = clean.slice(remaining)
      remaining = 0
    }
    node = walker.nextNode() as Text | null
  }
}

/**
 * Process live Markdown block & inline shortcuts on Space / Enter / input.
 * Returns `true` if a shortcut fired and transformed the DOM.
 */
export function handleMarkdownShortcut(
  editor: WysiwygEditorInstance,
  trigger: 'space' | 'enter' | 'input',
): boolean {
  const surface = editor.surface
  const range = getSelectionRange(surface)
  if (!range || !range.collapsed) return false

  const block = findBlockElement(range.startContainer, surface)
  if (!block || block.tagName === 'PRE' || block.tagName === 'CODE') return false

  const rawText = (block.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '')

  // Block-level shortcuts triggered on Space or Enter
  if (trigger === 'space' && block.tagName === 'P') {
    const headingMatch = /^(#{1,6})$/.exec(rawText)
    if (headingMatch) {
      removeLeadingCharsFromBlock(block, headingMatch[1]!.length)
      editor.setBlock(`h${headingMatch[1]!.length}` as BlockType)
      return true
    }

    if (rawText === '>') {
      removeLeadingCharsFromBlock(block, 1)
      editor.setBlock('blockquote')
      return true
    }

    if (rawText === '-' || rawText === '*' || rawText === '+') {
      removeLeadingCharsFromBlock(block, 1)
      editor.toggleList('ul')
      return true
    }

    if (/^1\.$/.test(rawText)) {
      removeLeadingCharsFromBlock(block, rawText.length)
      editor.toggleList('ol')
      return true
    }

    if (rawText === '- [ ]' || rawText === '- [x]' || rawText === '- [X]' || rawText === '[]') {
      const checked = rawText.toLowerCase().includes('x')
      removeLeadingCharsFromBlock(block, rawText.length)
      editor.toggleList('task')
      if (checked) {
        const li = findBlockElement(getSelectionRange(surface)?.startContainer ?? null, surface)?.closest('li')
        if (li) {
          li.setAttribute('data-checked', 'true')
          const cb = li.querySelector('input[type="checkbox"]') as HTMLInputElement | null
          if (cb) cb.checked = true
        }
      }
      return true
    }

    if (rawText === '---' || rawText === '***') {
      removeLeadingCharsFromBlock(block, rawText.length)
      editor.insertHr()
      return true
    }

    const codeMatch = /^```([\w-]*)$/.exec(rawText)
    if (codeMatch) {
      removeLeadingCharsFromBlock(block, rawText.length)
      editor.insertCodeBlock(codeMatch[1] || undefined)
      return true
    }
  }

  if (trigger === 'enter' && block.tagName === 'P') {
    if (rawText === '---' || rawText === '***') {
      removeLeadingCharsFromBlock(block, rawText.length)
      editor.insertHr()
      return true
    }
    const codeMatch = /^```([\w-]*)$/.exec(rawText)
    if (codeMatch) {
      removeLeadingCharsFromBlock(block, rawText.length)
      editor.insertCodeBlock(codeMatch[1] || undefined)
      return true
    }
  }

  // Inline shortcuts (`**bold**`, `_italic_`, `~~strike~~`, `` `code` ``)
  if (range.startContainer.nodeType === 3) {
    const textNode = range.startContainer as Text
    const beforeCaret = textNode.data.slice(0, range.startOffset)
    const afterCaret = textNode.data.slice(range.startOffset)

    for (const pattern of INLINE_PATTERNS) {
      const match = pattern.re.exec(beforeCaret)
      if (!match) continue
      const fullMatch = match[0]!
      const innerText = match[1]!
      const leadingBoundary = pattern.tag === 'em' && /^[\s(]/.test(fullMatch) ? fullMatch[0]! : ''
      const matchStart = beforeCaret.length - fullMatch.length + leadingBoundary.length
      const prefix = beforeCaret.slice(0, matchStart)

      const doc = surface.ownerDocument
      const formatted = doc.createElement(pattern.tag)
      formatted.textContent = innerText

      const spacer = doc.createTextNode(trigger === 'space' ? ` ${afterCaret}` : (afterCaret || ZERO_WIDTH_ANCHOR))
      if (prefix) {
        textNode.data = prefix
        textNode.after(formatted, spacer)
      }
      else {
        textNode.replaceWith(formatted, spacer)
      }

      const next = doc.createRange()
      next.setStart(spacer, trigger === 'space' ? 1 : (afterCaret ? 0 : 1))
      next.collapse(true)
      setSelectionRange(surface, next)
      return true
    }
  }

  return false
}
