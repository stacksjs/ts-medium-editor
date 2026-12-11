import { afterEach, describe, expect, it } from 'bun:test'
import { createWysiwyg, ZERO_WIDTH_ANCHOR } from '../src/index'

const mounted: HTMLElement[] = []

function createHost(): HTMLDivElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  mounted.push(el)
  return el
}

function setRange(startNode: Node, startOffset: number, endNode: Node = startNode, endOffset: number = startOffset): Range {
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
  return range
}

function simulateType(surface: HTMLElement, text: string): void {
  const sel = window.getSelection()!
  const range = sel.getRangeAt(0)
  if (range.startContainer.nodeType === 3) {
    const t = range.startContainer as Text
    const pos = range.startOffset
    t.data = t.data.slice(0, pos) + text + t.data.slice(pos)
    range.setStart(t, pos + text.length)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
  }
  else {
    const t = document.createTextNode(text)
    range.insertNode(t)
    range.setStart(t, text.length)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
  }
  surface.dispatchEvent(new Event('input', { bubbles: true }))
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.remove()
  window.getSelection()?.removeAllRanges()
})

describe('Google-Docs Selection, Highlighting & Collapsed-Caret Invariants', () => {
  it('collapsed caret in empty unfocused editor: clicking Bold/Italic/FontSize focuses, anchors style, updates aria-pressed, and applies to typed text', () => {
    const editor = createWysiwyg({ element: createHost(), mode: 'toolbar' })
    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    const italicBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="italic"]')!
    const sizeSelect = editor.toolbarElement!.querySelector<HTMLSelectElement>('[data-fontsize-select]')!

    // Editor starts unfocused and empty
    expect(editor.isEmpty()).toBe(true)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('false')

    // Click Bold in empty unfocused editor
    boldBtn.click()
    expect(document.activeElement).toBe(editor.surface)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    // Anchor must be invisible to getHtml/getMarkdown/isEmpty
    expect(editor.isEmpty()).toBe(true)
    expect(editor.getHtml()).toBe('')
    expect(editor.getMarkdown()).toBe('')

    // Compose Italic at the same collapsed caret
    italicBtn.click()
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

    // Change Font Size to 24 at the same collapsed caret
    sizeSelect.value = '24'
    sizeSelect.dispatchEvent(new Event('change', { bubbles: true }))
    expect(sizeSelect.value).toBe('24')
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

    // Type text — should inherit bold + italic + 24px without leaking \u200B
    simulateType(editor.surface, 'Hello')
    expect(editor.isEmpty()).toBe(false)
    expect(editor.getText()).toBe('Hello')
    expect(editor.getHtml()).not.toContain(ZERO_WIDTH_ANCHOR)
    expect(editor.getMarkdown()).toBe('{size:24}**_Hello_**{/size}')

    editor.destroy()
  })

  it('collapsed caret after trailing space (**bold** |): clicking Bold lights up B and bolds next typed chars', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      value: '<p><strong>bold</strong> </p>',
    })
    const p = editor.surface.querySelector('p')!
    const trailingSpace = p.lastChild as Text
    expect(trailingSpace.data).toBe(' ')

    setRange(trailingSpace, 1)
    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    expect(boldBtn.getAttribute('aria-pressed')).toBe('false')

    boldBtn.click()
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')

    simulateType(editor.surface, 'next')
    expect(editor.getMarkdown()).toBe('**bold** **next**')
    editor.destroy()
  })

  it('mid-line inline toggles (empty -> Bold -> type "bold " -> Bold off -> Italic on -> type "italic") preserve caret offset and produce "**bold** _italic_"', () => {
    const editor = createWysiwyg({ element: createHost(), mode: 'toolbar' })
    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    const italicBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="italic"]')!

    boldBtn.click()
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    simulateType(editor.surface, 'bold ')

    boldBtn.click()
    expect(boldBtn.getAttribute('aria-pressed')).toBe('false')
    expect(boldBtn.classList.contains('is-active')).toBe(false)

    italicBtn.click()
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')
    simulateType(editor.surface, 'italic')

    expect(editor.getMarkdown()).toBe('**bold** _italic_')
    editor.destroy()
  })

  it('combined selection (drag, double-click, triple-click <p>[<strong><em>text</em></strong>]</p>, Cmd+A) lights up BOTH B and I simultaneously', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      value: '<p><strong><em>combined</em></strong></p>',
    })
    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    const italicBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="italic"]')!
    const p = editor.surface.querySelector('p')!
    const textNode = editor.surface.querySelector('em')!.firstChild as Text

    // 1. Text-level drag / double-click selection
    setRange(textNode, 0, textNode, textNode.data.length)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

    // 2. Triple-click paragraph element selection `<p>[<strong><em>combined</em></strong>]</p>`
    setRange(p, 0, p, p.childNodes.length)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

    // 3. Cmd+A surface-level selection
    setRange(editor.surface, 0, editor.surface, editor.surface.childNodes.length)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

    editor.destroy()
  })

  it('mixed formatted + plain selection keeps B OFF, bolds all on 1st click, unbolds all on 2nd click', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      value: '<p><strong>bold</strong> plain</p>',
    })
    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    const boldText = editor.surface.querySelector('strong')!.firstChild as Text
    const plainText = editor.surface.querySelector('p')!.lastChild as Text

    // Highlight across both bold and plain
    setRange(boldText, 0, plainText, plainText.data.length)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('false')

    // 1st click: bolds entire selection and lights B ON
    boldBtn.click()
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(editor.getMarkdown()).toBe('**bold plain**')
    // Selection is preserved across the click
    expect(window.getSelection()!.toString()).toBe('bold plain')

    // 2nd click: unbolds entire selection and turns B OFF
    boldBtn.click()
    expect(boldBtn.getAttribute('aria-pressed')).toBe('false')
    expect(editor.getMarkdown()).toBe('bold plain')
    expect(window.getSelection()!.toString()).toBe('bold plain')

    editor.destroy()
  })

  it('zero boundary bleed: selection starting at trailing edge of <strong>bold|</strong> covering plain does NOT report bold active', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      value: '<p><strong>bold</strong> plain</p>',
    })
    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    const boldText = editor.surface.querySelector('strong')!.firstChild as Text
    const plainText = editor.surface.querySelector('p')!.lastChild as Text

    // startOffset === boldText.length (0 chars selected inside <strong>)
    setRange(boldText, boldText.data.length, plainText, plainText.data.length)
    expect(editor.getFormatState().bold).toBe(false)
    expect(boldBtn.getAttribute('aria-pressed')).toBe('false')

    editor.destroy()
  })

  it('preserves highlighted selection across consecutive toolbar clicks (B, I, FontSize, H2, Quote, Lists) and toolbar button mousedown prevents default', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      value: '<p>Selection stays intact</p>',
    })
    const text = editor.surface.querySelector('p')!.firstChild as Text
    setRange(text, 0, text, 9) // "Selection"

    const boldBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bold"]')!
    const italicBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="italic"]')!
    const incBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-fontsize-step="1"]')!
    const decBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-fontsize-step="-1"]')!
    const sizeSelect = editor.toolbarElement!.querySelector<HTMLSelectElement>('[data-fontsize-select]')!
    const quoteBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="blockquote"]')!
    const ulBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-action="bulletList"]')!

    // Toolbar button mousedown MUST call preventDefault() so editor never blurs
    const btnMousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    boldBtn.dispatchEvent(btnMousedown)
    expect(btnMousedown.defaultPrevented).toBe(true)

    // Select element mousedown MUST NOT preventDefault() so native dropdown opens
    const selectMousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    sizeSelect.dispatchEvent(selectMousedown)
    expect(selectMousedown.defaultPrevented).toBe(false)

    // Consecutive clicks preserve the exact selected text
    boldBtn.click()
    expect(window.getSelection()!.toString()).toBe('Selection')
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')

    italicBtn.click()
    expect(window.getSelection()!.toString()).toBe('Selection')
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
    expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

    incBtn.click()
    expect(window.getSelection()!.toString()).toBe('Selection')
    expect(sizeSelect.value).toBe('20')

    decBtn.click()
    expect(window.getSelection()!.toString()).toBe('Selection')
    expect(sizeSelect.value).toBe('18')

    quoteBtn.click()
    expect(window.getSelection()!.toString()).toBe('Selection')
    expect(editor.surface.querySelector('blockquote')).not.toBeNull()

    ulBtn.click()
    expect(window.getSelection()!.toString()).toBe('Selection')
    expect(editor.surface.querySelector('ul')).not.toBeNull()

    editor.destroy()
  })

  it('displays mixed indicator (empty select value) on mixed font-size selections', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      value: '<p><span data-font-size="14" style="font-size: 14px">small</span> <span data-font-size="24" style="font-size: 24px">big</span></p>',
    })
    const sizeSelect = editor.toolbarElement!.querySelector<HTMLSelectElement>('[data-fontsize-select]')!
    const spans = editor.surface.querySelectorAll('span')
    setRange(spans[0]!.firstChild!, 0, spans[1]!.firstChild!, 3)

    expect(editor.getFormatState().fontSize).toBeNull()
    expect(sizeSelect.value).toBe('')
    expect(sizeSelect.options[0]!.textContent).toBe('—')

    // Setting uniform size resolves mixed state
    sizeSelect.value = '20'
    sizeSelect.dispatchEvent(new Event('change', { bubbles: true }))
    expect(editor.getFormatState().fontSize).toBe(20)
    expect(sizeSelect.value).toBe('20')

    editor.destroy()
  })

  it('restores second-paragraph bookmark without bleeding into paragraph 0 and steps font size cleanly', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      inlineStyles: false,
      value: '<p><strong><em>first</em></strong></p><p><strong>bold</strong> plain</p>',
    })

    const secondP = editor.surface.children[1]!
    const range = document.createRange()
    range.selectNodeContents(secondP)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)

    expect(editor.getFormatState().bold).toBe(false)
    editor.toggleBold()

    // Selection start MUST stay inside paragraph 1 (not end of paragraph 0)
    const afterBold = window.getSelection()!.getRangeAt(0)
    expect(secondP.contains(afterBold.startContainer)).toBe(true)
    expect(secondP.contains(afterBold.endContainer)).toBe(true)
    expect(editor.getMarkdown()).toContain('**bold plain**')

    const incBtn = editor.toolbarElement!.querySelector<HTMLButtonElement>('[data-fontsize-step="1"]')!
    const sizeSelect = editor.toolbarElement!.querySelector<HTMLSelectElement>('[data-fontsize-select]')!
    incBtn.click()
    incBtn.click()

    const span = secondP.querySelector('span[data-font-size="24"]')
    expect(sizeSelect.value).toBe('24')
    expect(span).not.toBeNull()
    expect(span?.getAttribute('style')).toBeNull()
    expect(editor.getMarkdown()).toContain('{size:24}**bold plain**{/size}')

    editor.destroy()
  })
})
