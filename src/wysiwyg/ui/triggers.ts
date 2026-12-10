import type { TriggerConfig, TriggerItem, WysiwygEditorInstance } from '../types'
import { getSelectionRange, setSelectionRange } from '../dom/transaction'
import { ZERO_WIDTH_ANCHOR } from '../../markdown'

/**
 * `@mention` and `#tag` trigger popover manager.
 */
export class TriggerMenu {
  private editor: WysiwygEditorInstance
  private triggers: TriggerConfig[]
  private menuEl: HTMLDivElement
  private activeConfig: TriggerConfig | null = null
  private items: TriggerItem[] = []
  private activeIndex = 0
  private isOpen = false
  private textNode: Text | null = null
  private triggerOffset = 0
  private searchToken = 0

  constructor(editor: WysiwygEditorInstance, triggers: TriggerConfig[]) {
    this.editor = editor
    this.triggers = triggers
    const doc = editor.root.ownerDocument
    this.menuEl = doc.createElement('div')
    this.menuEl.className = 'wysiwyg-trigger-menu'
    this.menuEl.setAttribute('role', 'listbox')
    this.menuEl.hidden = true
    editor.root.appendChild(this.menuEl)
  }

  public get open(): boolean {
    return this.isOpen
  }

  public check(): void {
    if (this.triggers.length === 0) return
    const range = getSelectionRange(this.editor.surface)
    if (!range || !range.collapsed || range.startContainer.nodeType !== 3) {
      this.close()
      return
    }

    const node = range.startContainer as Text
    const before = node.data.slice(0, range.startOffset).replaceAll(ZERO_WIDTH_ANCHOR, '')

    for (const cfg of this.triggers) {
      const escaped = cfg.char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`(?:^|\\s)${escaped}([\\w.-]*)$`)
      const m = re.exec(before)
      if (!m) continue

      const query = m[1] || ''
      if (query.length < (cfg.minChars ?? 0)) continue

      this.activeConfig = cfg
      this.textNode = node
      this.triggerOffset = range.startOffset - query.length - cfg.char.length
      const token = ++this.searchToken
      const result = cfg.onSearch(query)

      const apply = (list: TriggerItem[]): void => {
        if (token !== this.searchToken) return
        const limited = list.slice(0, cfg.maxResults ?? 8)
        if (limited.length === 0) {
          this.close()
          return
        }
        this.items = limited
        this.activeIndex = Math.min(this.activeIndex, limited.length - 1)
        this.isOpen = true
        this.render()
        this.position(range)
      }

      if (result instanceof Promise) {
        void result.then(apply).catch(() => this.close())
      }
      else {
        apply(result)
      }
      return
    }

    this.close()
  }

  public handleKeyDown(event: KeyboardEvent): boolean {
    if (!this.isOpen) return false
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this.activeIndex = (this.activeIndex + 1) % this.items.length
      this.render()
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      this.activeIndex = (this.activeIndex - 1 + this.items.length) % this.items.length
      this.render()
      return true
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const item = this.items[this.activeIndex]
      if (item) this.select(item)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.close()
      return true
    }
    return false
  }

  public select(item: TriggerItem): void {
    const cfg = this.activeConfig
    const range = getSelectionRange(this.editor.surface)
    const doc = this.editor.surface.ownerDocument

    if (cfg && this.textNode && this.textNode.isConnected && range) {
      const start = Math.max(0, this.triggerOffset)
      const end = Math.min(this.textNode.data.length, range.startOffset)
      const prefix = this.textNode.data.slice(0, start)
      const suffix = this.textNode.data.slice(end)

      const el = item.href ? doc.createElement('a') : doc.createElement('span')
      el.className = 'wysiwyg-mention'
      el.setAttribute('data-trigger', cfg.char)
      el.setAttribute('data-id', item.id)
      if (item.href) el.setAttribute('href', item.href)
      el.textContent = `${cfg.char}${item.value ?? item.label}`

      const trailing = doc.createTextNode(suffix.startsWith(' ') ? suffix : ` ${suffix}`)
      if (prefix) {
        this.textNode.data = prefix
        this.textNode.after(el, trailing)
      }
      else {
        this.textNode.replaceWith(el, trailing)
      }

      const next = doc.createRange()
      next.setStart(trailing, 1)
      next.collapse(true)
      setSelectionRange(this.editor.surface, next)
    }

    const onSelect = cfg?.onSelect
    this.close()
    onSelect?.(item, this.editor)
    this.editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
  }

  private render(): void {
    const doc = this.editor.root.ownerDocument
    this.menuEl.replaceChildren()
    this.menuEl.hidden = false

    this.items.forEach((item, index) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-trigger-item'
      if (index === this.activeIndex) btn.classList.add('is-active')
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', String(index === this.activeIndex))
      btn.setAttribute('data-trigger-id', item.id)

      const label = doc.createElement('span')
      label.className = 'wysiwyg-trigger-label'
      label.textContent = `${this.activeConfig?.char || ''}${item.label}`
      btn.appendChild(label)

      if (item.description) {
        const desc = doc.createElement('span')
        desc.className = 'wysiwyg-trigger-desc'
        desc.textContent = item.description
        btn.appendChild(desc)
      }

      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        this.select(item)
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
    this.items = []
    this.activeConfig = null
    this.textNode = null
    this.menuEl.hidden = true
  }

  public destroy(): void {
    this.close()
    this.menuEl.remove()
  }
}
