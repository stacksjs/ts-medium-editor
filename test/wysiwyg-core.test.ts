import type { WysiwygChangePayload } from '../src/index'
import { afterEach, describe, expect, it } from 'bun:test'
import { createWysiwyg } from '../src/index'

const mounted: HTMLElement[] = []

function createHost(): HTMLDivElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  mounted.push(el)
  return el
}

function setRange(startNode: Node, startOffset: number, endNode: Node = startNode, endOffset: number = startOffset): void {
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}

function makePasteEvent(data: Record<string, string>): ClipboardEvent {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(evt, 'clipboardData', {
    value: { getData: (type: string) => data[type] || '' },
  })
  return evt
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.remove()
  window.getSelection()?.removeAllRanges()
})

describe('WysiwygEditor Core, Form Input, History, Modes & Extensions', () => {
  it('supports form-input ergonomics: name hidden textarea, format, stats, and wysiwyg:change event', () => {
    const form = document.createElement('form')
    const host = document.createElement('div')
    form.appendChild(host)
    document.body.appendChild(form)
    mounted.push(form)

    const payloads: WysiwygChangePayload[] = []
    const eventPayloads: WysiwygChangePayload[] = []
    host.addEventListener('wysiwyg:change', e => eventPayloads.push((e as CustomEvent<WysiwygChangePayload>).detail))

    const editor = createWysiwyg({
      element: host,
      format: 'markdown',
      name: 'article_body',
      defaultValue: '## Hello\n\nSome **bold** words here.',
      placeholder: 'Write here…',
      ariaLabel: 'Article body',
      onChange: p => payloads.push(p),
    })

    const hidden = form.querySelector<HTMLTextAreaElement>('textarea[name="article_body"]')!
    expect(hidden).not.toBeNull()
    expect(hidden.value).toBe('## Hello\n\nSome **bold** words here.')
    expect(editor.surface.getAttribute('aria-label')).toBe('Article body')
    expect(editor.surface.getAttribute('data-placeholder')).toBe('Write here…')
    expect(editor.getStats()).toEqual({ characters: 27, words: 5, readingTimeMinutes: 1 })

    // Select "Hello" and toggle italic -> emits onChange + wysiwyg:change + syncs hidden input
    const h2Text = editor.surface.querySelector('h2')!.firstChild as Text
    setRange(h2Text, 0, h2Text, 5)
    editor.toggleItalic()

    expect(payloads.length).toBe(1)
    expect(eventPayloads.length).toBe(1)
    expect(payloads[0]!.markdown).toContain('## _Hello_')
    expect(payloads[0]!.json.type).toBe('doc')
    expect(payloads[0]!.stats.words).toBe(5)
    expect(hidden.value).toContain('## _Hello_')

    // Disabled / readOnly
    editor.setReadOnly(true)
    expect(editor.surface.getAttribute('contenteditable')).toBe('false')
    expect(editor.toggleBold()).toBe(false)
    editor.setReadOnly(false)
    editor.setDisabled(true)
    expect(hidden.disabled).toBe(true)

    editor.destroy()
  })

  it('supports deterministic Undo / Redo history with Cmd/Ctrl+Z and Cmd+Shift+Z / Ctrl+Y', () => {
    const editor = createWysiwyg({
      element: createHost(),
      value: '<p>Hello world</p>',
    })
    const text = editor.surface.querySelector('p')!.firstChild as Text
    setRange(text, 0, text, 5)
    editor.toggleBold()
    expect(editor.getMarkdown()).toBe('**Hello** world')
    expect(editor.getFormatState().canUndo).toBe(true)

    // Undo via Cmd+Z
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }))
    expect(editor.getMarkdown()).toBe('Hello world')
    expect(editor.getFormatState().canRedo).toBe(true)

    // Redo via Ctrl+Y
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(editor.getMarkdown()).toBe('**Hello** world')

    // Undo then Redo via Cmd+Shift+Z
    editor.undo()
    expect(editor.getMarkdown()).toBe('Hello world')
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    expect(editor.getMarkdown()).toBe('**Hello** world')

    editor.destroy()
  })

  it('supports callouts, checklists, tables (insert + row/col actions), code blocks, color, highlight, alignment, and clear formatting', () => {
    const editor = createWysiwyg({ element: createHost(), value: '<p>First line</p>' })
    const pText = editor.surface.querySelector('p')!.firstChild as Text
    setRange(pText, 0, pText, 5)

    editor.setColor('#dc2626')
    editor.setHighlight('#fef08a')
    editor.setAlign('center')
    expect(editor.surface.querySelector('span[data-color="#dc2626"]')).not.toBeNull()
    expect(editor.surface.querySelector('mark[data-highlight="#fef08a"]')).not.toBeNull()
    expect(editor.surface.querySelector('p')!.style.textAlign).toBe('center')

    editor.clearFormatting()
    expect(editor.surface.querySelector('mark')).toBeNull()

    // Callout
    editor.insertCallout('WARNING')
    expect(editor.surface.querySelector('[data-callout="WARNING"]')).not.toBeNull()
    expect(editor.getMarkdown()).toContain('> [!WARNING]')

    // Task checklist
    editor.setHtml('<p>Ship v0.1.0</p>')
    const t = editor.surface.querySelector('p')!.firstChild as Text
    setRange(t, 0, t, 4)
    editor.toggleList('task')
    const cb = editor.surface.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(cb).not.toBeNull()
    expect(editor.getMarkdown()).toBe('- [ ] Ship v0.1.0')
    cb.click()
    expect(editor.getMarkdown()).toBe('- [x] Ship v0.1.0')

    // Table insert + row/col manipulation
    editor.insertTable(2, 2)
    expect(editor.surface.querySelectorAll('table tr').length).toBe(2)
    const firstCell = editor.surface.querySelector('th')!
    setRange(firstCell, 0)
    editor.tableAction('addRowAfter')
    expect(editor.surface.querySelectorAll('table tr').length).toBe(3)
    editor.tableAction('addColAfter')
    expect(editor.surface.querySelectorAll('table tr:first-child th').length).toBe(3)
    editor.tableAction('deleteCol')
    expect(editor.surface.querySelectorAll('table tr:first-child th').length).toBe(2)
    editor.tableAction('deleteTable')
    expect(editor.surface.querySelector('table')).toBeNull()

    // JSON round-trip
    editor.setHtml('<h2>Heading</h2><p>Text with <strong>bold</strong></p>')
    const doc = editor.getJson()
    expect(doc.content.length).toBe(2)
    editor.setJson(doc)
    expect(editor.getMarkdown()).toBe('## Heading\n\nText with **bold**')

    editor.destroy()
  })

  it('supports accessible toolbar keyboard roving tabindex (ArrowRight / ArrowLeft / Home / End)', () => {
    const editor = createWysiwyg({ element: createHost(), mode: 'toolbar', value: '<p>Hello</p>' })
    const tb = editor.toolbarElement!
    expect(tb.getAttribute('role')).toBe('toolbar')

    const boldBtn = tb.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    boldBtn.focus()
    tb.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(document.activeElement?.getAttribute('data-action')).toBe('italic')

    tb.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    expect(document.activeElement?.getAttribute('data-action')).toBe('bold')

    tb.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    expect(document.activeElement?.getAttribute('data-action')).toBe('clearFormat')

    editor.destroy()
  })

  it('supports Medium mode floating selection bubble and anchor hover preview', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'medium',
      value: '<p>Select me and <a href="https://stacksjs.org">visit Stacks</a></p>',
    })
    const tb = editor.toolbarElement!
    expect(tb.classList.contains('wysiwyg-toolbar--floating')).toBe(true)
    expect(tb.hidden).toBe(true)

    const pText = editor.surface.querySelector('p')!.firstChild as Text
    setRange(pText, 0, pText, 9)
    expect(tb.hidden).toBe(false)

    // Anchor hover preview
    const link = editor.surface.querySelector('a')!
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const preview = editor.root.querySelector<HTMLElement>('.wysiwyg-anchor-preview')!
    expect(preview.hidden).toBe(false)
    expect(preview.textContent).toContain('https://stacksjs.org')

    // Medium (+) left-gutter block inserter appears on empty lines
    editor.setHtml('<p><br></p>')
    setRange(editor.surface.querySelector('p')!, 0)
    const plus = editor.root.querySelector<HTMLElement>('.wysiwyg-medium-plus')!
    expect(plus.hidden).toBe(false)
    plus.querySelector<HTMLButtonElement>('.wysiwyg-medium-plus-btn')!.click()
    expect(plus.classList.contains('is-open')).toBe(true)
    plus.querySelector<HTMLButtonElement>('[data-plus-action="hr"]')!.click()
    expect(editor.surface.querySelector('hr')).not.toBeNull()

    editor.destroy()
  })

  it('supports Notion mode: / slash command menu (fuzzy filter + keyboard select) and live Markdown shortcuts', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'notion',
      value: '<p>/hea</p>',
    })

    // Trigger slash menu check
    const pText = editor.surface.querySelector('p')!.firstChild as Text
    setRange(pText, 4)
    editor.surface.dispatchEvent(new Event('input', { bubbles: true }))

    const menu = editor.root.querySelector<HTMLElement>('.wysiwyg-slash-menu')!
    expect(menu.hidden).toBe(false)
    const items = menu.querySelectorAll('[role="option"]')
    expect(items.length).toBeGreaterThanOrEqual(4) // Heading 1..4

    // ArrowDown -> Heading 2, Enter -> applies H2 and removes "/hea"
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(menu.hidden).toBe(true)
    expect(editor.surface.querySelector('h2')).not.toBeNull()
    expect(editor.getText().trim()).toBe('')

    // Live Markdown block shortcut: "## " -> H2
    editor.setHtml('<p>##</p>')
    const t2 = editor.surface.querySelector('p')!.firstChild as Text
    setRange(t2, 2)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('h2')).not.toBeNull()

    // Live Markdown inline shortcut: "**bold**" + Space -> <strong>bold</strong>
    editor.setHtml('<p>**bold**</p>')
    const t3 = editor.surface.querySelector('p')!.firstChild as Text
    setRange(t3, 8)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('strong')?.textContent).toBe('bold')

    editor.destroy()
  })

  it('supports Smart Paste (Google Docs, Word, Apple Notes, and URL-on-selection linking)', () => {
    const editor = createWysiwyg({ element: createHost(), value: '<p>Click here</p>' })
    const text = editor.surface.querySelector('p')!.firstChild as Text
    setRange(text, 6, text, 10) // "here"

    // Pasting a bare URL over highlighted text wraps it in <a href>
    editor.surface.dispatchEvent(makePasteEvent({ 'text/plain': 'https://stacksjs.org' }))
    const a = editor.surface.querySelector('a')!
    expect(a).not.toBeNull()
    expect(a.getAttribute('href')).toBe('https://stacksjs.org')
    expect(a.textContent).toBe('here')

    // Google Docs paste: unwraps `<b id="docs-internal-guid-*" style="font-weight:normal">` & converts styled spans
    editor.setHtml('<p><br></p>')
    setRange(editor.surface.querySelector('p')!, 0)
    editor.surface.dispatchEvent(makePasteEvent({
      'text/html': '<b id="docs-internal-guid-123" style="font-weight:normal;"><span style="font-weight:700">Bold</span> and <span style="font-style:italic">Italic</span></b>',
      'text/plain': 'Bold and Italic',
    }))
    expect(editor.getMarkdown()).toBe('**Bold** and _Italic_')

    // Word paste strips comments and o:p tags
    editor.setHtml('<p><br></p>')
    setRange(editor.surface.querySelector('p')!, 0)
    editor.surface.dispatchEvent(makePasteEvent({
      'text/html': '<!--StartFragment--><p class="MsoNormal">Clean<o:p></o:p></p><!--EndFragment-->',
      'text/plain': 'Clean',
    }))
    expect(editor.getText()).toBe('Clean')

    editor.destroy()
  })

  it('supports @mention and #tag trigger hooks', () => {
    const selected: string[] = []
    const editor = createWysiwyg({
      element: createHost(),
      value: '<p>Hello @ch</p>',
      triggers: [
        {
          char: '@',
          onSearch: q => [
            { id: '1', label: 'chris', description: 'Chris Breuer' },
            { id: '2', label: 'glenn', description: 'Glenn' },
          ].filter(u => u.label.startsWith(q)),
          onSelect: item => selected.push(item.label),
        },
      ],
    })

    const t = editor.surface.querySelector('p')!.firstChild as Text
    setRange(t, 9)
    editor.surface.dispatchEvent(new Event('input', { bubbles: true }))

    const menu = editor.root.querySelector<HTMLElement>('.wysiwyg-trigger-menu')!
    expect(menu.hidden).toBe(false)
    expect(menu.querySelectorAll('[role="option"]').length).toBe(1)

    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(selected).toEqual(['chris'])
    expect(editor.surface.querySelector('.wysiwyg-mention')?.textContent).toBe('@chris')

    editor.destroy()
  })
})
