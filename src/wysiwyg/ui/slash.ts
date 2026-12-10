import type { SlashCommandItem, WysiwygEditorInstance } from '../types'
import { findBlockElement, getSelectionRange, setSelectionRange } from '../dom/transaction'
import { ZERO_WIDTH_ANCHOR } from '../../markdown'

export function createDefaultSlashCommands(): SlashCommandItem[] {
  return [
    { id: 'h1', label: 'Heading 1', description: 'Large section heading', keywords: ['title', 'heading', 'h1'], icon: 'H1', action: e => e.setBlock('h1') },
    { id: 'h2', label: 'Heading 2', description: 'Medium section heading', keywords: ['subtitle', 'heading', 'h2'], icon: 'H2', action: e => e.setBlock('h2') },
    { id: 'h3', label: 'Heading 3', description: 'Small section heading', keywords: ['heading', 'h3'], icon: 'H3', action: e => e.setBlock('h3') },
    { id: 'h4', label: 'Heading 4', description: 'Minor heading', keywords: ['heading', 'h4'], icon: 'H4', action: e => e.setBlock('h4') },
    { id: 'p', label: 'Paragraph', description: 'Plain body text', keywords: ['text', 'paragraph'], icon: '¶', action: e => e.setBlock('p') },
    { id: 'bulletList', label: 'Bullet List', description: 'Unordered list', keywords: ['ul', 'list', 'bullet'], icon: '•', action: e => e.toggleList('ul') },
    { id: 'orderedList', label: 'Numbered List', description: 'Ordered list', keywords: ['ol', 'list', 'number'], icon: '1.', action: e => e.toggleList('ol') },
    { id: 'taskList', label: 'Task Checklist', description: 'Track tasks with checkboxes', keywords: ['todo', 'check', 'task'], icon: '☑', action: e => e.toggleList('task') },
    { id: 'blockquote', label: 'Blockquote', description: 'Capture a quote', keywords: ['quote', 'blockquote'], icon: '❝', action: e => e.setBlock('blockquote') },
    { id: 'callout-note', label: 'Callout (Note)', description: 'Highlighted info box', keywords: ['callout', 'note', 'info', 'alert'], icon: 'ℹ', action: e => e.insertCallout('NOTE') },
    { id: 'callout-tip', label: 'Callout (Tip)', description: 'Helpful tip box', keywords: ['callout', 'tip', 'hint'], icon: '✦', action: e => e.insertCallout('TIP') },
    { id: 'callout-warning', label: 'Callout (Warning)', description: 'Warning alert box', keywords: ['callout', 'warning', 'caution'], icon: '⚠', action: e => e.insertCallout('WARNING') },
    { id: 'codeBlock', label: 'Code Block', description: 'Monospace code snippet', keywords: ['code', 'pre', 'snippet'], icon: '</>', action: e => e.insertCodeBlock() },
    { id: 'table', label: 'Table', description: 'Insert a 3×3 table', keywords: ['table', 'grid'], icon: '⊞', action: e => e.insertTable(3, 3) },
    { id: 'hr', label: 'Divider', description: 'Horizontal separator line', keywords: ['hr', 'divider', 'line', 'rule'], icon: '―', action: e => e.insertHr() },
  ]
}

function fuzzyMatch(query: string, item: SlashCommandItem): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  const haystack = [item.id, item.label, item.description || '', ...(item.keywords || [])].join(' ').toLowerCase()
  if (haystack.includes(q)) return true
  // Subsequence fuzzy check
  let qi = 0
  for (let i = 0; i < haystack.length && qi < q.length; i++) {
    if (haystack[i] === q[qi]) qi++
  }
  return qi === q.length
}

/**
 * Notion-style `/` slash command menu in empty or slash-prefixed blocks.
 */
export class SlashCommandMenu {
  private editor: WysiwygEditorInstance
  private commands: SlashCommandItem[]
  private menuEl: HTMLDivElement
  private filtered: SlashCommandItem[] = []
  private activeIndex = 0
  private isOpen = false
  private slashTextNode: Text | null = null
  private slashOffset = 0

  constructor(editor: WysiwygEditorInstance, commands: SlashCommandItem[]) {
    this.editor = editor
    this.commands = commands
    const doc = editor.root.ownerDocument
    this.menuEl = doc.createElement('div')
    this.menuEl.className = 'wysiwyg-slash-menu'
    this.menuEl.setAttribute('role', 'listbox')
    this.menuEl.setAttribute('aria-label', 'Slash commands')
    this.menuEl.hidden = true
    editor.root.appendChild(this.menuEl)
  }

  public get open(): boolean {
    return this.isOpen
  }

  public check(): void {
    const range = getSelectionRange(this.editor.surface)
    if (!range || !range.collapsed || range.startContainer.nodeType !== 3) {
      this.close()
      return
    }

    const textNode = range.startContainer as Text
    const block = findBlockElement(textNode, this.editor.surface)
    if (block && block.tagName === 'PRE') {
      this.close()
      return
    }

    const before = textNode.data.slice(0, range.startOffset).replaceAll(ZERO_WIDTH_ANCHOR, '')
    const match = /(?:^|\s)\/([a-z0-9_-]*)$/i.exec(before)
    if (!match) {
      this.close()
      return
    }

    const query = match[1] || ''
    this.slashTextNode = textNode
    this.slashOffset = range.startOffset - query.length - 1
    this.filtered = this.commands.filter(item => fuzzyMatch(query, item))

    if (this.filtered.length === 0) {
      this.close()
      return
    }

    this.activeIndex = Math.min(this.activeIndex, this.filtered.length - 1)
    this.isOpen = true
    this.render()
    this.position(range)
  }

  public handleKeyDown(event: KeyboardEvent): boolean {
    if (!this.isOpen) return false
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this.activeIndex = (this.activeIndex + 1) % this.filtered.length
      this.render()
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      this.activeIndex = (this.activeIndex - 1 + this.filtered.length) % this.filtered.length
      this.render()
      return true
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const item = this.filtered[this.activeIndex]
      if (item) this.execute(item)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.close()
      return true
    }
    return false
  }

  private execute(item: SlashCommandItem): void {
    const range = getSelectionRange(this.editor.surface)
    if (this.slashTextNode && this.slashTextNode.isConnected && range) {
      const start = Math.max(0, this.slashOffset)
      const end = Math.min(this.slashTextNode.data.length, range.startOffset)
      const data = this.slashTextNode.data
      this.slashTextNode.data = data.slice(0, start) + data.slice(end)
      const next = this.editor.surface.ownerDocument.createRange()
      next.setStart(this.slashTextNode, start)
      next.collapse(true)
      setSelectionRange(this.editor.surface, next)
    }
    this.close()
    item.action(this.editor)
  }

  private render(): void {
    const doc = this.editor.root.ownerDocument
    this.menuEl.replaceChildren()
    this.menuEl.hidden = false

    this.filtered.forEach((item, index) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-slash-item'
      if (index === this.activeIndex) btn.classList.add('is-active')
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', String(index === this.activeIndex))
      btn.setAttribute('data-slash-id', item.id)

      const icon = doc.createElement('span')
      icon.className = 'wysiwyg-slash-icon'
      icon.textContent = item.icon || '•'

      const body = doc.createElement('span')
      body.className = 'wysiwyg-slash-body'
      const title = doc.createElement('span')
      title.className = 'wysiwyg-slash-label'
      title.textContent = item.label
      body.appendChild(title)

      if (item.description) {
        const desc = doc.createElement('span')
        desc.className = 'wysiwyg-slash-desc'
        desc.textContent = item.description
        body.appendChild(desc)
      }

      btn.append(icon, body)
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        this.execute(item)
      })
      this.menuEl.appendChild(btn)
    })
  }

  private position(range: Range): void {
    const rootRect = this.editor.root.getBoundingClientRect()
    const caretRect = range.getBoundingClientRect()
    const top = caretRect.bottom > 0 ? caretRect.bottom - rootRect.top + 6 : 36
    const left = caretRect.left > 0 ? Math.max(0, caretRect.left - rootRect.left) : 12
    this.menuEl.style.top = `${Math.round(top)}px`
    this.menuEl.style.left = `${Math.round(left)}px`
  }

  public close(): void {
    this.isOpen = false
    this.filtered = []
    this.activeIndex = 0
    this.slashTextNode = null
    this.menuEl.hidden = true
  }

  public destroy(): void {
    this.close()
    this.menuEl.remove()
  }
}
