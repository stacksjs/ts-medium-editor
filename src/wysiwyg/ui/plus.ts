import type { WysiwygEditorInstance } from '../types'
import { findBlockElement, getSelectionRange } from '../dom/transaction'
import { ZERO_WIDTH_ANCHOR } from '../../markdown'

interface PlusAction {
  id: string
  label: string
  icon: string
  run: (editor: WysiwygEditorInstance) => void
}

const PLUS_ACTIONS: PlusAction[] = [
  { id: 'h2', label: 'Heading', icon: 'H', run: e => e.setBlock('h2') },
  { id: 'blockquote', label: 'Quote', icon: '“', run: e => e.setBlock('blockquote') },
  { id: 'codeBlock', label: 'Code block', icon: '</>', run: e => e.insertCodeBlock() },
  { id: 'hr', label: 'Divider', icon: '—', run: e => e.insertHr() },
  { id: 'table', label: 'Table', icon: '⊞', run: e => e.insertTable(3, 3) },
  { id: 'bulletList', label: 'List', icon: '•', run: e => e.toggleList('ul') },
]

/**
 * Medium.com-style left-gutter circular `(+)` block inserter shown on empty
 * paragraphs in `mode: 'medium'`.
 */
export class MediumPlusMenu {
  private editor: WysiwygEditorInstance
  private rootEl: HTMLDivElement
  private toggleBtn: HTMLButtonElement
  private actionsEl: HTMLDivElement
  private expanded = false

  constructor(editor: WysiwygEditorInstance) {
    this.editor = editor
    const doc = editor.root.ownerDocument

    this.rootEl = doc.createElement('div')
    this.rootEl.className = 'wysiwyg-medium-plus'
    this.rootEl.hidden = true

    this.toggleBtn = doc.createElement('button')
    this.toggleBtn.type = 'button'
    this.toggleBtn.className = 'wysiwyg-medium-plus-btn'
    this.toggleBtn.setAttribute('aria-label', 'Add a block')
    this.toggleBtn.setAttribute('aria-expanded', 'false')
    this.toggleBtn.textContent = '+'
    this.toggleBtn.addEventListener('mousedown', e => e.preventDefault())
    this.toggleBtn.addEventListener('click', () => {
      this.setExpanded(!this.expanded)
    })

    this.actionsEl = doc.createElement('div')
    this.actionsEl.className = 'wysiwyg-medium-plus-actions'
    this.actionsEl.hidden = true

    for (const item of PLUS_ACTIONS) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-medium-plus-action'
      btn.setAttribute('data-plus-action', item.id)
      btn.setAttribute('aria-label', item.label)
      btn.title = item.label
      btn.textContent = item.icon
      btn.addEventListener('mousedown', e => e.preventDefault())
      btn.addEventListener('click', () => {
        this.setExpanded(false)
        item.run(this.editor)
      })
      this.actionsEl.appendChild(btn)
    }

    this.rootEl.append(this.toggleBtn, this.actionsEl)
    editor.root.appendChild(this.rootEl)
  }

  private setExpanded(open: boolean): void {
    this.expanded = open
    this.rootEl.classList.toggle('is-open', open)
    this.toggleBtn.setAttribute('aria-expanded', String(open))
    this.actionsEl.hidden = !open
  }

  public sync(): void {
    const range = getSelectionRange(this.editor.surface)
    if (!range || !range.collapsed) {
      this.hide()
      return
    }

    const block = findBlockElement(range.startContainer, this.editor.surface)
    if (!block || block.tagName !== 'P') {
      this.hide()
      return
    }

    const text = (block.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim()
    if (text.length > 0) {
      this.hide()
      return
    }

    const rootRect = this.editor.root.getBoundingClientRect()
    const blockRect = block.getBoundingClientRect()
    const top = Math.max(0, Math.round(blockRect.top - rootRect.top))
    this.rootEl.style.top = `${top}px`
    this.rootEl.hidden = false
  }

  public hide(): void {
    this.setExpanded(false)
    this.rootEl.hidden = true
  }

  public destroy(): void {
    this.hide()
    this.rootEl.remove()
  }
}
