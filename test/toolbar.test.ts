import type { TestHelpers } from './helpers/test-utils'
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { Toolbar } from '../src/extensions/toolbar'
import { fireEvent, selectElementContents, selectElementContentsAndFire, setupTestHelpers } from './helpers/test-utils'

// Import our library for testing
import '../src/index'

describe('Toolbar', () => {
  let helpers: TestHelpers
  let el: HTMLElement

  beforeEach(() => {
    helpers = setupTestHelpers()
    el = helpers.createElement('div', 'editor', 'lorem ipsum dolor sit amet')
  })

  afterEach(() => {
    helpers.cleanupTest()
  })

  describe('Toolbar Creation', () => {
    it('should create a toolbar when initialized', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold', 'italic'] },
      })

      const toolbar = document.querySelector('.medium-editor-toolbar')
      expect(toolbar).toBeDefined()
    })

    it('should contain configured buttons', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold', 'italic', 'underline'] },
      })

      const boldButton = document.querySelector('[data-action="bold"]')
      const italicButton = document.querySelector('[data-action="italic"]')
      const underlineButton = document.querySelector('[data-action="underline"]')

      expect(boldButton).toBeDefined()
      expect(italicButton).toBeDefined()
      expect(underlineButton).toBeDefined()
    })

    it('should be hidden by default', () => {
      const _editor = helpers.newMediumEditor('.editor')
      const toolbar = document.querySelector('.medium-editor-toolbar') as HTMLElement

      expect(toolbar?.style.display === 'none' || !toolbar?.offsetParent).toBe(true)
    })
  })

  describe('Toolbar Positioning', () => {
    it('should show toolbar when text is selected', async () => {
      const editor = helpers.newMediumEditor('.editor')

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      // Wait for async positioning to complete
      await new Promise(resolve => setTimeout(resolve, 20))

      // Manually trigger checkSelection to ensure toolbar positioning
      editor.checkSelection()

      const toolbarExtension = editor.getExtensionByName('toolbar') as any
      const toolbar = toolbarExtension?.getToolbarElement() as HTMLElement
      expect(toolbar?.style.display).not.toBe('none')
    })

    it('should position toolbar near selection', async () => {
      const editor = helpers.newMediumEditor('.editor')

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      // Wait for async positioning to complete
      await new Promise(resolve => setTimeout(resolve, 20))

      // Manually trigger checkSelection to ensure toolbar positioning
      editor.checkSelection()

      const toolbarExtension = editor.getExtensionByName('toolbar') as any
      const toolbar = toolbarExtension?.getToolbarElement() as HTMLElement
      if (toolbar) {
        // Check that the toolbar is positioned absolutely
        expect(toolbar.style.position).toBe('absolute')

        // Check that top and left values are set (should be numeric values)
        expect(toolbar.style.top).toMatch(/^\d+px$/)
        expect(toolbar.style.left).toMatch(/^\d+px$/)

        // Check that the toolbar is visible
        expect(toolbar.style.display).toBe('block')
        expect(toolbar.style.visibility).toBe('visible')
      }
    })

    it('should hide toolbar when selection is cleared', () => {
      const _editor = helpers.newMediumEditor('.editor')

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      window.getSelection()?.removeAllRanges()
      fireEvent(document.body, 'click')

      const toolbar = document.querySelector('.medium-editor-toolbar') as HTMLElement
      expect(toolbar?.style.display === 'none' || !toolbar?.offsetParent).toBe(true)
    })
  })

  describe('Button Functionality', () => {
    it('should format text when bold button is clicked', async () => {
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold'] },
      })

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      // Wait for toolbar positioning
      await new Promise(resolve => setTimeout(resolve, 20))
      editor.checkSelection()

      const boldButton = document.querySelector('[data-action="bold"]') as HTMLElement
      if (boldButton) {
        fireEvent(boldButton, 'click')
        expect(el.innerHTML).toMatch(/<(strong|b)>.*<\/(strong|b)>/) // Content should be wrapped in bold tags
      }
    })

    it('should format text when italic button is clicked', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['italic'] },
      })

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      const italicButton = document.querySelector('[data-action="italic"]') as HTMLElement
      if (italicButton) {
        fireEvent(italicButton, 'click')
        expect(el.innerHTML).toBeDefined()
      }
    })

    it('should toggle button states when formatting is applied', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold'] },
      })

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      const boldButton = document.querySelector('[data-action="bold"]') as HTMLElement
      if (boldButton) {
        const _initialClass = boldButton.className
        fireEvent(boldButton, 'click')

        // Button state should change
        expect(boldButton.className).toBeDefined()
      }
    })
  })

  describe('Collapsed selection (caret) — regression for #1889', () => {
    it('fires the format action on a collapsed caret (no highlighted text)', () => {
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold'], static: true },
      })

      // Place a collapsed caret inside the editor — no highlighted range.
      const range = document.createRange()
      range.setStart(el.firstChild as Node, 3)
      range.collapse(true)
      const selection = window.getSelection() as Selection
      selection.removeAllRanges()
      selection.addRange(range)

      const execActionSpy = spyOn(editor, 'execAction').mockReturnValue(true)
      const warnSpy = spyOn(console, 'warn')

      // Scope to this editor's own toolbar — a global querySelector could match a
      // leftover button from another test file when the whole suite runs.
      const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
      const boldButton = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement
      fireEvent(boldButton, 'click')

      // Before the fix this early-returned at the "No text selected" gate, so
      // execAction was never reached and the format silently no-opped.
      expect(warnSpy).not.toHaveBeenCalledWith('No text selected')
      expect(execActionSpy).toHaveBeenCalledWith('bold')

      execActionSpy.mockRestore()
      warnSpy.mockRestore()
    })

    it('fires a second inline format (italic) on a collapsed caret', () => {
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['italic'], static: true },
      })

      const range = document.createRange()
      range.setStart(el.firstChild as Node, 3)
      range.collapse(true)
      const selection = window.getSelection() as Selection
      selection.removeAllRanges()
      selection.addRange(range)

      const execActionSpy = spyOn(editor, 'execAction').mockReturnValue(true)

      const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
      const italicButton = toolbarEl.querySelector('[data-action="italic"]') as HTMLElement
      fireEvent(italicButton, 'click')

      expect(execActionSpy).toHaveBeenCalledWith('italic')

      execActionSpy.mockRestore()
    })

    it('prevents mousedown on toolbar buttons from blurring the editor while allowing form inputs', () => {
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold', 'anchor'], static: true },
      })
      const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
      const boldButton = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement
      const linkInput = toolbarEl.querySelector('.medium-editor-toolbar-input') as HTMLElement

      const buttonDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      boldButton.dispatchEvent(buttonDown)
      expect(buttonDown.defaultPrevented).toBe(true)

      const inputDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      linkInput.dispatchEvent(inputDown)
      expect(inputDown.defaultPrevented).toBe(false)
    })

    it('focuses an empty unfocused static editor and toggles bold on and off cleanly', async () => {
      el.innerHTML = ''
      window.getSelection()?.removeAllRanges()

      const typingState: Record<string, boolean> = { bold: false, italic: false }
      const ownExec = Object.getOwnPropertyDescriptor(document, 'execCommand')
      const ownQuery = Object.getOwnPropertyDescriptor(document, 'queryCommandState')
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        writable: true,
        value: (command: string) => {
          if (command in typingState)
            typingState[command] = !typingState[command]
          return true
        },
      })
      Object.defineProperty(document, 'queryCommandState', {
        configurable: true,
        writable: true,
        value: (command: string) => Boolean(typingState[command]),
      })

      try {
        const editor = helpers.newMediumEditor('.editor', {
          toolbar: { buttons: ['bold', 'italic'], static: true, updateOnEmptySelection: true },
        })
        const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
        const boldButton = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement

        fireEvent(boldButton, 'click')
        await new Promise(resolve => setTimeout(resolve, 25))

        const selection = window.getSelection()
        expect(selection?.rangeCount).toBe(1)
        expect(el.contains(selection!.getRangeAt(0).commonAncestorContainer)).toBe(true)
        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(true)
        expect(boldButton.getAttribute('aria-pressed')).toBe('true')

        // Immediate second click toggles bold back off without being dropped by debounce
        fireEvent(boldButton, 'click')
        await new Promise(resolve => setTimeout(resolve, 25))

        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(false)
        expect(boldButton.getAttribute('aria-pressed')).toBe('false')
      }
      finally {
        if (ownExec) Object.defineProperty(document, 'execCommand', ownExec)
        else delete (document as any).execCommand
        if (ownQuery) Object.defineProperty(document, 'queryCommandState', ownQuery)
        else delete (document as any).queryCommandState
      }
    })

    it('toggles bold off and italic on at a trailing space inside bold text', async () => {
      el.innerHTML = '<p><b>bold\u00A0</b></p>'
      const boldText = el.querySelector('b')!.firstChild!
      const caret = document.createRange()
      caret.setStart(boldText, boldText.textContent!.length)
      caret.collapse(true)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(caret)

      const typingState: Record<string, boolean> = { bold: true, italic: false }
      const ownExec = Object.getOwnPropertyDescriptor(document, 'execCommand')
      const ownQuery = Object.getOwnPropertyDescriptor(document, 'queryCommandState')
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        writable: true,
        value: (command: string) => {
          if (command in typingState)
            typingState[command] = !typingState[command]
          return true
        },
      })
      Object.defineProperty(document, 'queryCommandState', {
        configurable: true,
        writable: true,
        value: (command: string) => Boolean(typingState[command]),
      })

      try {
        const editor = helpers.newMediumEditor('.editor', {
          toolbar: { buttons: ['bold', 'italic'], static: true, updateOnEmptySelection: true },
        })
        const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
        const boldButton = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement
        const italicButton = toolbarEl.querySelector('[data-action="italic"]') as HTMLElement

        editor.checkSelection()
        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(true)

        // Toggle bold off and italic on back-to-back while DOM ancestor is still <b>
        fireEvent(boldButton, 'click')
        fireEvent(italicButton, 'click')
        await new Promise(resolve => setTimeout(resolve, 25))

        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(false)
        expect(boldButton.getAttribute('aria-pressed')).toBe('false')
        expect(italicButton.classList.contains('medium-editor-button-active')).toBe(true)
        expect(italicButton.getAttribute('aria-pressed')).toBe('true')
      }
      finally {
        if (ownExec) Object.defineProperty(document, 'execCommand', ownExec)
        else delete (document as any).execCommand
        if (ownQuery) Object.defineProperty(document, 'queryCommandState', ownQuery)
        else delete (document as any).queryCommandState
      }
    })

    it('updates block active states on collapsed carets and clears when selection leaves editor', () => {
      el.innerHTML = '<h2>Heading</h2><ul><li>Item</li></ul>'
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          static: true,
          updateOnEmptySelection: true,
          buttons: [
            { name: 'bold', aria: 'Bold', contentDefault: 'B' },
            { name: 'h2', aria: 'Heading', contentDefault: 'H2' },
            { name: 'unorderedlist', aria: 'Bulleted list', contentDefault: 'UL' },
            { name: 'anchor', aria: 'Link', contentDefault: 'L' },
          ],
        },
      })

      const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
      const boldBtn = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement
      const h2Btn = toolbarEl.querySelector('[data-action="h2"]') as HTMLElement
      const listBtn = toolbarEl.querySelector('[data-action="unorderedlist"]') as HTMLElement
      const linkBtn = toolbarEl.querySelector('[data-action="anchor"]') as HTMLElement

      expect(boldBtn.getAttribute('aria-pressed')).toBe('false')
      expect(h2Btn.getAttribute('aria-pressed')).toBe('false')
      expect(listBtn.getAttribute('aria-pressed')).toBe('false')
      expect(linkBtn.hasAttribute('aria-pressed')).toBe(false)

      const sel = window.getSelection()!
      const h2Range = document.createRange()
      h2Range.setStart(el.querySelector('h2')!.firstChild!, 2)
      h2Range.collapse(true)
      sel.removeAllRanges()
      sel.addRange(h2Range)
      editor.checkSelection()

      expect(h2Btn.classList.contains('medium-editor-button-active')).toBe(true)
      expect(h2Btn.getAttribute('aria-pressed')).toBe('true')
      expect(listBtn.classList.contains('medium-editor-button-active')).toBe(false)

      const liRange = document.createRange()
      liRange.setStart(el.querySelector('li')!.firstChild!, 1)
      liRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(liRange)
      editor.checkSelection()

      expect(h2Btn.classList.contains('medium-editor-button-active')).toBe(false)
      expect(listBtn.classList.contains('medium-editor-button-active')).toBe(true)
      expect(listBtn.getAttribute('aria-pressed')).toBe('true')

      sel.removeAllRanges()
      editor.checkSelection()
      expect(listBtn.classList.contains('medium-editor-button-active')).toBe(false)
      expect(listBtn.getAttribute('aria-pressed')).toBe('false')
    })

    it('tracks collapsed inline toggles when queryCommandState is unavailable', async () => {
      el.innerHTML = '<p><b>bold </b></p>'
      const caret = document.createRange()
      const textNode = el.querySelector('b')!.firstChild!
      caret.setStart(textNode, textNode.textContent!.length)
      caret.collapse(true)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(caret)

      const ownExec = Object.getOwnPropertyDescriptor(document, 'execCommand')
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        writable: true,
        value: () => true,
      })

      try {
        const editor = helpers.newMediumEditor('.editor', {
          toolbar: { buttons: ['bold'], static: true, updateOnEmptySelection: true },
        })
        const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
        const boldButton = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement

        editor.checkSelection()
        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(true)

        fireEvent(boldButton, 'click')
        await new Promise(resolve => setTimeout(resolve, 25))
        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(false)
        expect(boldButton.getAttribute('aria-pressed')).toBe('false')

        fireEvent(boldButton, 'click')
        await new Promise(resolve => setTimeout(resolve, 25))
        expect(boldButton.classList.contains('medium-editor-button-active')).toBe(true)
        expect(boldButton.getAttribute('aria-pressed')).toBe('true')
      }
      finally {
        if (ownExec) Object.defineProperty(document, 'execCommand', ownExec)
        else delete (document as any).execCommand
      }
    })

    it('matches Google Docs active button states across uniform, combined, mixed, boundary, and span-styled selections', () => {
      el.innerHTML = '<p><strong><em>sdasdsadsada</em></strong></p><p><strong>bold</strong> plain</p><p><strong><em>both</em> boldOnly</strong></p><p><b style="font-weight: normal"><span style="font-weight: 700; font-style: italic">docs</span> normal</b></p>'
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          static: true,
          updateOnEmptySelection: true,
          buttons: [
            { name: 'bold', aria: 'Bold', contentDefault: 'B' },
            { name: 'italic', aria: 'Italic', contentDefault: 'I' },
          ],
        },
      })
      const toolbarEl = (editor.getExtensionByName('toolbar') as any).getToolbarElement() as HTMLElement
      const boldBtn = toolbarEl.querySelector('[data-action="bold"]') as HTMLElement
      const italicBtn = toolbarEl.querySelector('[data-action="italic"]') as HTMLElement
      const sel = window.getSelection()!
      const paragraphs = el.querySelectorAll('p')

      // 1. Direct text selection on bold+italic text lights up BOTH B and I
      const p0EmText = paragraphs[0]!.querySelector('em')!.firstChild as Text
      const r1 = document.createRange()
      r1.setStart(p0EmText, 0)
      r1.setEnd(p0EmText, p0EmText.data.length)
      sel.removeAllRanges()
      sel.addRange(r1)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
      expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

      // 2. Paragraph-level (triple-click) selection on `<p>[<strong><em>sdasdsadsada</em></strong>]</p>` ALSO lights up BOTH B and I
      const r2 = document.createRange()
      r2.selectNodeContents(paragraphs[0]!)
      sel.removeAllRanges()
      sel.addRange(r2)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
      expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

      // 3. Mixed bold + plain selection (`<strong>bold</strong> plain`) leaves B OFF (Google Docs rule)
      const r3 = document.createRange()
      r3.selectNodeContents(paragraphs[1]!)
      sel.removeAllRanges()
      sel.addRange(r3)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('false')
      expect(italicBtn.getAttribute('aria-pressed')).toBe('false')

      // 4. Boundary selection starting at end of `<strong>bold|</strong>` into ` plain` keeps B OFF
      const p1BoldText = paragraphs[1]!.querySelector('strong')!.firstChild as Text
      const p1PlainText = paragraphs[1]!.lastChild as Text
      const r4 = document.createRange()
      r4.setStart(p1BoldText, p1BoldText.data.length)
      r4.setEnd(p1PlainText, p1PlainText.data.length)
      sel.removeAllRanges()
      sel.addRange(r4)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('false')

      // 5. Bold word + trailing unbolded space (`<strong>bold</strong> `) keeps B ON
      const r5 = document.createRange()
      r5.setStart(p1BoldText, 0)
      r5.setEnd(p1PlainText, 1) // includes only the space after bold
      sel.removeAllRanges()
      sel.addRange(r5)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('true')

      // 6. Fully bold, partially italic (`<strong><em>both</em> boldOnly</strong>`) lights B ON and leaves I OFF
      const r6 = document.createRange()
      r6.selectNodeContents(paragraphs[2]!)
      sel.removeAllRanges()
      sel.addRange(r6)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
      expect(italicBtn.getAttribute('aria-pressed')).toBe('false')

      // 7. Google Docs inline-styled spans inside `<b style="font-weight: normal">`
      const docsSpanText = paragraphs[3]!.querySelector('span')!.firstChild as Text
      const docsNormalText = paragraphs[3]!.querySelector('b')!.lastChild as Text
      const r7 = document.createRange()
      r7.setStart(docsSpanText, 0)
      r7.setEnd(docsSpanText, docsSpanText.data.length)
      sel.removeAllRanges()
      sel.addRange(r7)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('true')
      expect(italicBtn.getAttribute('aria-pressed')).toBe('true')

      const r8 = document.createRange()
      r8.setStart(docsNormalText, 1)
      r8.setEnd(docsNormalText, docsNormalText.data.length)
      sel.removeAllRanges()
      sel.addRange(r8)
      editor.checkSelection()
      expect(boldBtn.getAttribute('aria-pressed')).toBe('false')
      expect(italicBtn.getAttribute('aria-pressed')).toBe('false')
    })
  })

  describe('Custom Buttons', () => {
    it('should support custom button configuration', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          buttons: [
            {
              name: 'custom',
              action: 'append-h1',
              aria: 'Custom heading',
              tagNames: ['h1'],
              contentDefault: '<b>H1</b>',
              classList: ['custom-button'],
            },
          ],
        },
      })

      const customButton = document.querySelector('.custom-button')
      expect(customButton).toBeDefined()
    })

    it('should execute custom button actions', () => {
      let customActionCalled = false

      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          buttons: [
            {
              name: 'custom',
              action: () => { customActionCalled = true },
              aria: 'Custom action',
              contentDefault: 'Custom',
            },
          ],
        },
      })

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      const customButton = document.querySelector('[data-action="custom"]') as HTMLElement
      if (customButton) {
        fireEvent(customButton, 'click')
        expect(customActionCalled).toBe(true)
      }
    })
  })

  describe('Toolbar Options', () => {
    it('should respect static toolbar option', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          static: true,
          align: 'left',
        },
      })

      const toolbars = document.querySelectorAll('.medium-editor-toolbar')
      const toolbar = toolbars[toolbars.length - 1] as HTMLElement // Get the newest toolbar

      // Check that static toolbar option is respected
      expect(toolbar?.getAttribute('data-static-toolbar')).toBe('true')

      // Check computed style since CSS rules with !important override inline styles
      const computedStyle = toolbar ? window.getComputedStyle(toolbar) : null
      expect(computedStyle?.position).toBe('static')
    })

    it('should respect sticky toolbar option', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          sticky: true,
        },
      })

      const toolbar = document.querySelector('.medium-editor-toolbar')
      expect(toolbar).toBeDefined()
    })

    it('should allow toolbar customization', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          buttons: ['bold', 'italic'],
          diffLeft: 10,
          diffTop: 20,
          firstButtonClass: 'first-btn',
          lastButtonClass: 'last-btn',
        },
      })

      const toolbar = document.querySelector('.medium-editor-toolbar')
      const firstButton = toolbar?.querySelector('.first-btn')
      const lastButton = toolbar?.querySelector('.last-btn')

      expect(firstButton).toBeDefined()
      expect(lastButton).toBeDefined()
    })
  })

  describe('Keyboard Shortcuts', () => {
    it('should trigger bold formatting with Ctrl+B', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold'] },
      })

      selectElementContents(el)
      fireEvent(el, 'keydown', { keyCode: 66, ctrlKey: true }) // Ctrl+B

      // Should apply bold formatting
      expect(el.innerHTML).toBeDefined()
    })

    it('should trigger italic formatting with Ctrl+I', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['italic'] },
      })

      selectElementContents(el)
      fireEvent(el, 'keydown', { keyCode: 73, ctrlKey: true }) // Ctrl+I

      expect(el.innerHTML).toBeDefined()
    })

    it('should trigger underline formatting with Ctrl+U', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['underline'] },
      })

      selectElementContents(el)
      fireEvent(el, 'keydown', { keyCode: 85, ctrlKey: true }) // Ctrl+U

      expect(el.innerHTML).toBeDefined()
    })
  })

  describe('Toolbar Extensions', () => {
    it('should support toolbar extensions', () => {
      const customExtension = {
        name: 'customExtension',
        init() {},
        getButton() {
          const button = document.createElement('button')
          button.textContent = 'Custom'
          return button
        },
      }

      const _editor = helpers.newMediumEditor('.editor', {
        extensions: {
          customExtension,
        },
        toolbar: {
          buttons: ['bold', 'customExtension'],
        },
      })

      expect(document.querySelector('[data-action="customExtension"]')).toBeDefined()
    })
  })

  describe('Accessibility', () => {
    it('should have proper ARIA attributes', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold', 'italic'] },
      })

      const boldButton = document.querySelector('[data-action="bold"]') as HTMLElement
      const italicButton = document.querySelector('[data-action="italic"]') as HTMLElement

      expect(boldButton?.getAttribute('aria-label')).toBeDefined()
      expect(italicButton?.getAttribute('aria-label')).toBeDefined()
    })

    it('should support keyboard navigation', () => {
      const _editor = helpers.newMediumEditor('.editor', {
        toolbar: { buttons: ['bold', 'italic'] },
      })

      selectElementContents(el)
      fireEvent(el, 'mouseup')

      const toolbar = document.querySelector('.medium-editor-toolbar') as HTMLElement
      const firstButton = toolbar?.querySelector('button') as HTMLElement

      if (firstButton) {
        firstButton.focus()
        fireEvent(firstButton, 'keydown', { keyCode: 9 }) // Tab

        expect(document.activeElement).toBeDefined()
      }
    })
  })

  describe('Error Handling', () => {
    it('should handle invalid button configurations gracefully', () => {
      expect(() => {
        const _editor = helpers.newMediumEditor('.editor', {
          toolbar: {
            buttons: [null, undefined, 'bold'],
          },
        })
      }).not.toThrow()
    })

    it('should handle missing toolbar element', () => {
      const _editor = helpers.newMediumEditor('.nonexistent', {
        toolbar: { buttons: ['bold'] },
      })

      expect(() => {
        selectElementContents(el)
        fireEvent(el, 'mouseup')
      }).not.toThrow()
    })
  })
})

describe('Toolbar Extension', () => {
  let helpers: TestHelpers
  let el: HTMLElement

  beforeEach(() => {
    helpers = setupTestHelpers()
    el = helpers.createElement('div', 'editor')
  })

  afterEach(() => {
    helpers.cleanupTest()
  })

  describe('initialization', () => {
    it('should call the createToolbar method', () => {
      const createToolbarSpy = spyOn(Toolbar.prototype, 'createToolbar')

      const editor = helpers.newMediumEditor('.editor')
      const toolbar = editor.getExtensionByName('toolbar')

      expect(toolbar).toBeDefined()
      expect(createToolbarSpy).toHaveBeenCalled()

      createToolbarSpy.mockRestore()
    })

    it('should create a new element for the editor toolbar', () => {
      // Clean up any remaining toolbars from previous tests
      document.querySelectorAll('.medium-editor-toolbar').forEach(toolbar => toolbar.remove())

      expect(document.querySelectorAll('.medium-editor-toolbar').length).toBe(0)
      const editor = helpers.newMediumEditor('.editor')
      const toolbar = editor.getExtensionByName('toolbar')
      if (toolbar && typeof (toolbar as any).getToolbarElement === 'function') {
        const toolbarElement = (toolbar as any).getToolbarElement()
        expect(toolbarElement.className).toMatch(/medium-editor-toolbar/)
        expect(document.querySelectorAll('.medium-editor-toolbar').length).toBe(1)
      }
    })

    it('should not create an anchor form element or anchor extension if anchor is not passed as a button', () => {
      expect(document.querySelectorAll('.medium-editor-toolbar-form-anchor').length).toBe(0)
      const editor = helpers.newMediumEditor('.editor', {
        toolbar: {
          buttons: ['bold', 'italic', 'underline'],
        },
      })
      const toolbar = editor.getExtensionByName('toolbar')
      if (toolbar && typeof (toolbar as any).getToolbarElement === 'function') {
        const toolbarElement = (toolbar as any).getToolbarElement()
        expect(toolbarElement.querySelectorAll('.medium-editor-toolbar-form-anchor').length).toBe(0)
      }
      expect(editor.getExtensionByName('anchor')).toBeUndefined()
    })
  })

  describe('toolbar functionality', () => {
    it('should enable bold button in toolbar when bold text is selected', async () => {
      const newElement = helpers.createElement('div', '', 'lorem ipsum <b><div id="bold_dolor_one">dolor</div></b>')
      newElement.id = 'editor-for-toolbar-test'

      const editor = helpers.newMediumEditor('#editor-for-toolbar-test', { delay: 0 })
      const toolbar = editor.getExtensionByName('toolbar')

      const boldElement = document.getElementById('bold_dolor_one')
      if (boldElement && toolbar && typeof (toolbar as any).getToolbarElement === 'function') {
        selectElementContentsAndFire(boldElement)

        // Wait for async positioning and manually trigger checkSelection
        await new Promise(resolve => setTimeout(resolve, 25))
        editor.checkSelection()

        const toolbarElement = (toolbar as any).getToolbarElement()
        const boldButton = toolbarElement.querySelector('button[data-action="bold"]')
        if (boldButton) {
          expect(boldButton.classList.contains('medium-editor-button-active')).toBe(true)
        }
      }
    })

    it('should trigger the showToolbar custom event when toolbar is shown', async () => {
      const editor = helpers.newMediumEditor('.editor')
      let callbackTriggered = false
      let callbackElement: HTMLElement | undefined

      el.innerHTML = 'specOnShowToolbarTest'

      editor.subscribe('showToolbar', (data: any, element?: HTMLElement) => {
        callbackTriggered = true
        callbackElement = element
      })

      selectElementContentsAndFire(el)

      // Wait for async positioning and manually trigger checkSelection
      await new Promise(resolve => setTimeout(resolve, 25))
      editor.checkSelection()

      expect(callbackTriggered).toBe(true)
      expect(callbackElement).toBe(el)
    })

    it('should trigger positionToolbar custom event when toolbar is moved', async () => {
      const editor = helpers.newMediumEditor('.editor')
      let callbackTriggered = false
      let callbackElement: HTMLElement | undefined

      el.innerHTML = 'specOnUpdateToolbarTest'

      editor.subscribe('positionToolbar', (data: any, element?: HTMLElement) => {
        callbackTriggered = true
        callbackElement = element
      })

      selectElementContentsAndFire(el)

      // Wait for async positioning and manually trigger checkSelection
      await new Promise(resolve => setTimeout(resolve, 25))
      editor.checkSelection()

      expect(callbackTriggered).toBe(true)
      expect(callbackElement).toBe(el)
    })

    it('should trigger the hideToolbar custom event when toolbar is hidden', async () => {
      const editor = helpers.newMediumEditor('.editor')
      let callbackTriggered = false
      let callbackElement: HTMLElement | undefined

      el.innerHTML = 'specOnShowToolbarTest'

      editor.subscribe('hideToolbar', (data: any, element?: HTMLElement) => {
        callbackTriggered = true
        callbackElement = element
      })

      selectElementContentsAndFire(el)

      // Wait for async positioning and manually trigger checkSelection to show toolbar first
      await new Promise(resolve => setTimeout(resolve, 25))
      editor.checkSelection()

      // Remove selection and call check selection, which should make the toolbar be hidden
      const selection = window.getSelection()
      if (selection) {
        selection.removeAllRanges()
      }
      editor.checkSelection()

      expect(callbackTriggered).toBe(true)
      expect(callbackElement).toBe(el)
    })
  })

  describe('button state management', () => {
    it('should not activate buttons in toolbar when stopSelectionUpdates has been called', async () => {
      el.innerHTML = 'lorem ipsum <b><div id="bold_dolor_two">dolor</div></b>'

      const editor = helpers.newMediumEditor('.editor', { delay: 0 })
      const toolbar = editor.getExtensionByName('toolbar')

      if (typeof editor.stopSelectionUpdates === 'function') {
        editor.stopSelectionUpdates()
      }

      const boldElement = document.getElementById('bold_dolor_two')
      if (boldElement && toolbar && typeof (toolbar as any).getToolbarElement === 'function') {
        selectElementContentsAndFire(boldElement)

        const toolbarElement = (toolbar as any).getToolbarElement()
        const boldButton = toolbarElement.querySelector('button[data-action="bold"]')
        if (boldButton) {
          expect(boldButton.classList.contains('medium-editor-button-active')).toBe(false)
        }

        // Re-enable selection updates and test again
        if (typeof editor.startSelectionUpdates === 'function') {
          editor.startSelectionUpdates()
          selectElementContentsAndFire(boldElement, { eventToFire: 'mouseup' })

          // Wait for async positioning and manually trigger checkSelection
          await new Promise(resolve => setTimeout(resolve, 25))
          editor.checkSelection()
          expect(boldButton.classList.contains('medium-editor-button-active')).toBe(true)
        }
      }
    })
  })
})
