import { afterEach, describe, expect, it } from 'bun:test'
import { createMediumEditor, MediumEditor } from '../src/medium/index'

const mounted: HTMLElement[] = []

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.remove()
  window.getSelection()?.removeAllRanges()
})

describe('ts-medium-editor/medium', () => {
  it('createMediumEditor mounts WysiwygEditor in Medium editorial mode with floating bubble and (+) gutter', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    mounted.push(host)

    const editor = createMediumEditor({
      element: host,
      placeholder: 'Tell your story…',
      defaultValue: '<p>Medium editorial mode</p>',
    })

    expect(editor.mode).toBe('medium')
    expect(editor.toolbarElement?.classList.contains('wysiwyg-toolbar--floating')).toBe(true)
    expect(editor.root.querySelector('.wysiwyg-medium-plus')).not.toBeNull()

    const text = editor.surface.querySelector('p')!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 6)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))

    expect(editor.toolbarElement?.hidden).toBe(false)
    editor.toggleBold()
    expect(editor.getMarkdown()).toBe('**Medium** editorial mode')

    editor.destroy()
  })

  it('re-exports MediumEditor for drop-in compatibility', () => {
    expect(typeof MediumEditor).toBe('function')
  })
})
