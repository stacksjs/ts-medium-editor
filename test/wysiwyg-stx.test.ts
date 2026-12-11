import { afterEach, describe, expect, it } from 'bun:test'
import { fromMarkdown, stripFontSizeMarkers, toMarkdown, ZERO_WIDTH_ANCHOR } from '../src/markdown'
import { mountWysiwyg } from '../src/stx/index'

const mounted: HTMLElement[] = []

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.remove()
  window.localStorage.clear()
})

describe('ts-wysiwyg/stx mountWysiwyg', () => {
  it('upgrades a <textarea> with two-way Markdown sync, readonly observation, draft persistence, and teardown', async () => {
    const container = document.createElement('div')
    const textarea = document.createElement('textarea')
    textarea.name = 'post_body'
    textarea.value = 'Initial **draft**'
    container.appendChild(textarea)
    document.body.appendChild(container)
    mounted.push(container)

    let inputEvents = 0
    textarea.addEventListener('input', () => inputEvents++)

    const handle = mountWysiwyg({
      textarea,
      format: 'markdown',
      storageKey: 'test:wysiwyg:draft',
      saveDebounceMs: 10,
    })

    expect(textarea.hidden).toBe(true)
    expect(handle.getValue()).toBe('Initial **draft**')

    const text = handle.editor.surface.querySelector('p')!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 7)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    handle.editor.toggleItalic()

    expect(textarea.value).toBe('_Initial_ **draft**')
    expect(inputEvents).toBeGreaterThanOrEqual(1)

    await new Promise(resolve => setTimeout(resolve, 30))
    expect(window.localStorage.getItem('test:wysiwyg:draft')).toBe('_Initial_ **draft**')

    textarea.dispatchEvent(new CustomEvent('wysiwyg:set-value', { detail: '## Updated' }))
    expect(handle.getValue()).toBe('## Updated')
    expect(textarea.value).toBe('## Updated')

    textarea.setAttribute('readonly', '')
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(handle.editor.surface.getAttribute('aria-readonly')).toBe('true')

    handle.teardown()
    expect(textarea.hidden).toBe(false)
    expect(container.querySelector('.wysiwyg-textarea-host')).toBeNull()
  })

  it('round-trips fromMarkdown/toMarkdown with GFM tables, checklists, callouts, and {size:N} markers', () => {
    const md = [
      '# Title',
      '',
      '{size:24}**BigBold**{/size} normal',
      '',
      '- [ ] Todo one',
      '- [x] Done item',
      '',
      '> [!TIP]',
      '> Use `ts-wysiwyg` everywhere.',
      '',
      '| Name | Role |',
      '| --- | --- |',
      '| Chris | Founder |',
    ].join('\n')

    const html = fromMarkdown(md)
    expect(toMarkdown(html)).toBe(md)
    expect(stripFontSizeMarkers('{size:24}**BigBold**{/size}')).toBe('**BigBold**')
    expect(toMarkdown(`<p><strong>${ZERO_WIDTH_ANCHOR}Clean</strong></p>`)).toBe('**Clean**')
  })
})
