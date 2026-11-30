import type { TestHelpers } from './helpers/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { fireEvent, selectElementContentsAndFire, setupTestHelpers } from './helpers/test-utils'

/**
 * The toolbar's block buttons and the options that shape them.
 *
 * The built-in Heading, Subheading and Quote buttons send `append-h2`,
 * `append-h3` and `append-blockquote`, and `execAction` knew only `h2`, `h3`
 * and `quote`. Those three went to `execCommand` as unknown commands, which
 * browsers refuse, so clicking them left the text unchanged. A list made from
 * a paragraph stayed inside it (`<p><ul>…</ul></p>`). The `keyboardCommands`
 * option was declared and never read, and the Link form ignored the `anchor`
 * options, because the toolbar built it without them.
 */
interface ExecCall { command: string, value?: string }

/** Record `execCommand` calls, optionally doing what a browser would. */
function stubExecCommand(effect?: (command: string, value?: string) => void): { calls: ExecCall[], restore: () => void } {
  const own = Object.getOwnPropertyDescriptor(document, 'execCommand')
  const calls: ExecCall[] = []
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    writable: true,
    value: (command: string, _ui?: boolean, value?: string) => {
      calls.push({ command, value })
      effect?.(command, value)
      return true
    },
  })
  return {
    calls,
    restore: () => {
      if (own) Object.defineProperty(document, 'execCommand', own)
      else delete (document as any).execCommand
    },
  }
}

describe('block actions', () => {
  let helpers: TestHelpers
  let exec: ReturnType<typeof stubExecCommand> | undefined

  beforeEach(() => {
    helpers = setupTestHelpers()
  })

  afterEach(() => {
    exec?.restore()
    exec = undefined
    helpers.cleanupTest()
  })

  for (const [button, tag] of [['h2', 'h2'], ['h3', 'h3'], ['quote', 'blockquote']] as const) {
    it(`the ${button} toolbar button formats the block it is clicked in`, () => {
      const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p>')
      const editor = helpers.newMediumEditor(element, { toolbar: { buttons: [button] } })
      exec = stubExecCommand()

      selectElementContentsAndFire(element.querySelector('p')!)
      const toolbar = editor.getExtensionByName('toolbar') as any
      fireEvent(toolbar.getToolbarElement().querySelector(`[data-action="${button}"]`), 'click')

      expect(exec.calls).toContainEqual({ command: 'formatBlock', value: tag })
    })
  }

  it('a heading clicked again goes back to a paragraph', () => {
    const element = helpers.createElement('div', 'editor', '<h2>lorem ipsum</h2>')
    const editor = helpers.newMediumEditor(element)
    exec = stubExecCommand()

    selectElementContentsAndFire(element.querySelector('h2')!)
    editor.execAction('append-h2')

    expect(exec.calls).toContainEqual({ command: 'formatBlock', value: 'p' })
  })

  it('a quote clicked again is lifted out of the quote', () => {
    const element = helpers.createElement('div', 'editor', '<blockquote><p>lorem ipsum</p></blockquote>')
    const editor = helpers.newMediumEditor(element)
    exec = stubExecCommand()

    selectElementContentsAndFire(element.querySelector('p')!)
    editor.execAction('append-blockquote')

    expect(exec.calls.map(call => call.command)).toEqual(['outdent'])
  })

  it('text lifted out of a quote lands in a paragraph, not loose in the editor', () => {
    const element = helpers.createElement('div', 'editor', '<blockquote>lorem ipsum</blockquote>')
    const editor = helpers.newMediumEditor(element)
    // What Chrome's outdent leaves: the quote's text, directly in the editor.
    exec = stubExecCommand((name) => {
      if (name !== 'outdent') return
      const text = element.querySelector('blockquote')!.firstChild!
      element.replaceChildren(text)
      const caret = document.createRange()
      caret.setStart(text, 0)
      caret.collapse(true)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(caret)
    })

    selectElementContentsAndFire(element.querySelector('blockquote')!)
    editor.execAction('append-blockquote')

    expect(exec.calls).toEqual([{ command: 'outdent', value: undefined }, { command: 'formatBlock', value: 'p' }])
  })

  for (const command of ['insertunorderedlist', 'insertorderedlist'] as const) {
    it(`${command} does not leave the list inside the paragraph it replaced`, () => {
      const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p><p>dolor</p>')
      const editor = helpers.newMediumEditor(element)
      const list = command === 'insertorderedlist' ? 'ol' : 'ul'
      // What Chrome does to a paragraph in a contenteditable.
      exec = stubExecCommand((name) => {
        if (name === command) element.querySelector('p')!.innerHTML = `<${list}><li>lorem ipsum</li></${list}>`
      })

      selectElementContentsAndFire(element.querySelector('p')!)
      editor.execAction(command)

      expect(element.innerHTML).toBe(`<${list}><li>lorem ipsum</li></${list}><p>dolor</p>`)
    })
  }

  it('keeps the rest of a paragraph a list was made inside', () => {
    const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p>')
    const editor = helpers.newMediumEditor(element)
    exec = stubExecCommand((name) => {
      if (name === 'insertunorderedlist') element.querySelector('p')!.innerHTML = 'intro<ul><li>lorem ipsum</li></ul>'
    })

    selectElementContentsAndFire(element.querySelector('p')!)
    editor.execAction('insertunorderedlist')

    expect(element.innerHTML).toBe('<p>intro</p><ul><li>lorem ipsum</li></ul>')
  })
})

describe('keyboard commands', () => {
  let helpers: TestHelpers
  let exec: ReturnType<typeof stubExecCommand> | undefined

  beforeEach(() => {
    helpers = setupTestHelpers()
  })

  afterEach(() => {
    exec?.restore()
    exec = undefined
    helpers.cleanupTest()
  })

  function press(element: HTMLElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true })
    element.dispatchEvent(event)
    return event
  }

  it('runs the commands the option lists', () => {
    const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p>')
    helpers.newMediumEditor(element, { keyboardCommands: { commands: [{ command: 'bold', key: 'b', meta: true }] } })
    exec = stubExecCommand()

    selectElementContentsAndFire(element.querySelector('p')!)
    const event = press(element, 'b')

    expect(event.defaultPrevented).toBe(true)
    expect(exec.calls.map(call => call.command)).toEqual(['bold'])
  })

  it('a command of false swallows the chord, so the browser does not apply it either', () => {
    const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p>')
    helpers.newMediumEditor(element, { keyboardCommands: { commands: [{ command: false, key: 'u', meta: true }] } })
    exec = stubExecCommand()

    selectElementContentsAndFire(element.querySelector('p')!)
    const event = press(element, 'u')

    expect(event.defaultPrevented).toBe(true)
    expect(exec.calls).toEqual([])
  })

  it('without the option, nothing intercepts the keyboard', () => {
    const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p>')
    helpers.newMediumEditor(element)
    exec = stubExecCommand()

    selectElementContentsAndFire(element.querySelector('p')!)
    const event = press(element, 'u')

    expect(event.defaultPrevented).toBe(false)
    expect(exec.calls).toEqual([])
  })
})

describe('the link form', () => {
  let helpers: TestHelpers

  beforeEach(() => {
    helpers = setupTestHelpers()
  })

  afterEach(() => {
    helpers.cleanupTest()
  })

  it('takes its placeholder from the anchor options', () => {
    const element = helpers.createElement('div', 'editor', '<p>lorem ipsum</p>')
    const editor = helpers.newMediumEditor(element, {
      toolbar: { buttons: ['anchor'] },
      anchor: { placeholderText: 'Pega o escribe un enlace' },
    })
    const toolbar = editor.getExtensionByName('toolbar') as any

    expect(toolbar.getToolbarElement().querySelector('.medium-editor-toolbar-input')?.getAttribute('placeholder'))
      .toBe('Pega o escribe un enlace')
  })
})
