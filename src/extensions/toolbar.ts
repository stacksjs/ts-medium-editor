import type { MediumEditorExtension, ToolbarOptions } from '../types'

// Built-in actions that represent a toggleable formatting state. Buttons
// for these actions get `aria-pressed`, kept in sync with the active class
// in updateButtonStates(). One-shot actions (anchor, image, html,
// removeFormat, outdent, indent) intentionally don't get aria-pressed —
// announcing "not pressed" on a button that just inserts a link is
// confusing for screen-reader users.
const TOGGLE_ACTIONS = new Set([
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'h2',
  'h3',
  'quote',
  'pre',
  'orderedlist',
  'unorderedlist',
  'superscript',
  'subscript',
  'justifyLeft',
  'justifyCenter',
  'justifyRight',
  'justifyFull',
])

// Inline formatting commands whose pending collapsed-caret state lives in
// the browser's `TypingStyle` (`document.queryCommandState`) before any DOM
// wrapper tag is created or split.
const INLINE_QUERY_ACTIONS = new Set([
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'superscript',
  'subscript',
])

const ACTION_TAG_NAMES: Record<string, readonly string[]> = {
  bold: ['STRONG', 'B'],
  italic: ['EM', 'I'],
  underline: ['U'],
  strikethrough: ['S', 'STRIKE', 'DEL'],
  superscript: ['SUP'],
  subscript: ['SUB'],
  anchor: ['A'],
  h2: ['H2'],
  h3: ['H3'],
  quote: ['BLOCKQUOTE'],
  pre: ['PRE'],
  unorderedlist: ['UL'],
  orderedlist: ['OL'],
}

export class Toolbar implements MediumEditorExtension {
  name = 'toolbar'
  options: ToolbarOptions
  toolbar?: HTMLElement
  buttons: HTMLElement[] = []
  container: HTMLElement
  editor?: any // Reference to the MediumEditor instance
  private customActions: Map < string, () => void> = new Map() // Store function actions
  private isFormattingInProgress = false // Flag to prevent flickering during formatting
  private lastSavedRange: Range | null = null
  private pendingInlineState: {
    container: Node
    offset: number
    html: string
    states: Map<string, boolean>
  } | null = null
  // Bound handlers for window-level reposition listeners (visualViewport
  // changes when the iOS keyboard opens/closes or the user pinch-zooms,
  // and touchend after the user finishes dragging the iOS selection
  // handles). Held on the instance so destroy() can remove them.
  private boundReposition?: () => void
  private boundTouchReposition?: () => void
  private boundSelectionChange?: () => void

  constructor(options: ToolbarOptions = {}, container: HTMLElement = document.body, editor?: any) {
    this.options = {
      buttons: ['bold', 'italic', 'underline', 'anchor', 'h2', 'h3', 'quote'],
      static: false,
      align: 'center',
      sticky: false,
      updateOnEmptySelection: false,
      allowMultiParagraphSelection: true,
      standardizeSelectionStart: false,
      relativeContainer: null,
      diffLeft: 0,
      diffTop: 0,
      firstButtonClass: 'medium-editor-button-first',
      lastButtonClass: 'medium-editor-button-last',
      ...options,
    }
    this.container = options.relativeContainer || container
    this.editor = editor
  }

  init(): void {
    this.createToolbar()
    this.attachEventListeners()
  }

  destroy(): void {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    if (vv && this.boundReposition) {
      vv.removeEventListener('resize', this.boundReposition)
      vv.removeEventListener('scroll', this.boundReposition)
    }
    if (this.boundTouchReposition && typeof document !== 'undefined') {
      document.removeEventListener('touchend', this.boundTouchReposition, true)
    }
    if (this.boundSelectionChange) {
      this.getOwnerDocument().removeEventListener('selectionchange', this.boundSelectionChange)
    }
    this.lastSavedRange = null
    this.pendingInlineState = null
    if (this.toolbar) {
      this.toolbar.remove()
    }
    this.buttons = []
  }

  createToolbar(): void {
    // eslint-disable-next-line no-console
    // console.log('Creating toolbar with options:', this.options)

    this.toolbar = document.createElement('div')
    this.toolbar.className = 'medium-editor-toolbar'
    this.toolbar.setAttribute('data-static-toolbar', this.options.static ? 'true' : 'false')
    // ARIA toolbar pattern — gives the group of formatting buttons a
    // meaningful name and tells assistive tech to expose them as a single
    // navigable widget. Consumers can override the label via options.
    this.toolbar.setAttribute('role', 'toolbar')
    this.toolbar.setAttribute('aria-label', this.options.ariaLabel || 'Text formatting')

    // Set initial styles based on static option
    if (this.options.static) {
      this.toolbar.style.position = 'static'
      this.toolbar.style.display = 'block' // Static toolbars are always visible
      this.toolbar.style.visibility = 'visible'
    }
    else {
      // Initially hide the toolbar for non-static mode
      this.toolbar.style.display = 'none'
      this.toolbar.style.visibility = 'hidden'
      this.toolbar.style.position = 'absolute'
      this.toolbar.style.zIndex = '1000'
    }

    // eslint-disable-next-line no-console
    // console.log('Toolbar element created:', this.toolbar)

    this.createButtons()
    this.addExtensionForms()
    this.container.appendChild(this.toolbar)

    // eslint-disable-next-line no-console
    // console.log('Toolbar appended to container:', this.container)
    // eslint-disable-next-line no-console
    // console.log('Final toolbar HTML:', this.toolbar.outerHTML)
  }

  createButtons(): void {
    if (!this.options.buttons || !this.toolbar) {
      // eslint-disable-next-line no-console
      console.warn('Cannot create buttons: missing options.buttons or toolbar')
      return
    }

    // eslint-disable-next-line no-console
    // console.log('Creating buttons for:', this.options.buttons)

    this.options.buttons.forEach((buttonConfig, index) => {
      // Skip null or undefined button configurations
      if (!buttonConfig) {
        // eslint-disable-next-line no-console
        console.warn(`Skipping null/undefined button config at index ${index}`)
        return
      }

      const buttonName = typeof buttonConfig === 'string' ? buttonConfig : buttonConfig.name
      // eslint-disable-next-line no-console
      // console.log(`Creating button ${index}: "${buttonName}"`)

      const button = typeof buttonConfig === 'string'
      ? this.createButton(buttonName)
      : this.createCustomButton(buttonConfig)

      if (button) {
        // eslint-disable-next-line no-console
        // console.log(`Button created successfully:`, {
          //   name: buttonName,
          //   tagName: button.tagName,
          //   className: button.className,
          //   dataAction: button.getAttribute('data-action'),
          //   innerHTML: button.innerHTML,
          // })

          // Add first/last button classes
          if (index === 0 && this.options.firstButtonClass) {
            button.classList.add(this.options.firstButtonClass)
          }
          if (index === this.options.buttons!.length - 1 && this.options.lastButtonClass) {
            button.classList.add(this.options.lastButtonClass)
          }

          this.toolbar!.appendChild(button)
          this.buttons.push(button)
          // eslint-disable-next-line no-console
          // console.log(`Button "${buttonName}" added to toolbar`)
        }
        else {
          // eslint-disable-next-line no-console
          console.warn(`Failed to create button for: "${buttonName}"`)
        }
      })

      // First button is the toolbar's tab-stop. Arrow keys (handled in
      // attachEventListeners) move focus to siblings and migrate the
      // tab-stop with them — the standard "roving tabindex" pattern.
      if (this.buttons.length > 0) {
        this.buttons[0].tabIndex = 0
      }
    }

    addExtensionForms(): void {
      if (!this.editor || !this.toolbar) {
        return
      }

      // Check each button to see if there's a corresponding extension with a form
      this.options.buttons?.forEach((buttonConfig) => {
        // Skip null or undefined button configurations
        if (!buttonConfig) {
          return
        }

        const buttonName = typeof buttonConfig === 'string' ? buttonConfig : buttonConfig.name

        // First, ensure the extension exists by calling addBuiltInExtension
        // The Link form is built here, so it needs the editor's `anchor` options here.
        this.editor.addBuiltInExtension(buttonName, buttonName === 'anchor' && this.editor.options?.anchor ? this.editor.options.anchor : undefined)

        // Now get the extension and add its form if it has one
        const extension = this.editor.getExtensionByName(buttonName)

        if (extension && typeof extension.getForm === 'function') {
          // eslint-disable-next-line no-console
          // console.log(`Preparing form for extension: ${buttonName}`)
          const form = extension.getForm()
          if (form) {
            // Add the form to the toolbar but ensure it's hidden by default
            this.toolbar!.appendChild(form)
            // Make sure the form is hidden initially (remove any active class)
            form.classList.remove('medium-editor-toolbar-form-active')
            // Force hide the form with inline style as backup
            form.style.display = 'none'
            // eslint-disable-next-line no-console
            // console.log(`Form added for ${buttonName} (hidden by default)`)
          }
        }
      })
    }

    createButton(name: string): HTMLElement | null {
      const button = document.createElement('button')
      button.type = 'button' // Avoid accidental form submission when toolbar lives inside a <form>
      // Roving tabindex — every button starts at -1; createButtons() sets
      // the first one to 0 so Tab into the toolbar lands there, then
      // arrow keys move focus between siblings (handled in keydown listener).
      button.tabIndex = -1
      button.className = `medium-editor-action medium-editor-action-${name}`
      button.setAttribute('data-action', name)

      // Check if FontAwesome icons should be used
      const useFontAwesome = this.editor?.options?.buttonLabels === 'fontawesome'

      switch (name) {
        case 'bold':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-bold"></i>' : '<b>B</b>'
        button.title = 'Bold'
        break
        case 'italic':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-italic"></i>' : '<i>I</i>'
        button.title = 'Italic'
        break
        case 'underline':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-underline"></i>' : '<u>U</u>'
        button.title = 'Underline'
        break
        case 'strikethrough':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-strikethrough"></i>' : '<s>S</s>'
        button.title = 'Strikethrough'
        break
        case 'anchor':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-link"></i>' : '🔗'
        button.title = 'Link'
        break
        case 'image':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-picture-o"></i>' : '📷'
        button.title = 'Image'
        break
        case 'h2':
        button.innerHTML = 'H2'
        button.title = 'Heading 2'
        break
        case 'h3':
        button.innerHTML = 'H3'
        button.title = 'Heading 3'
        break
        case 'quote':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-quote-left"></i>' : '""'
        button.title = 'Quote'
        break
        case 'orderedlist':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-list-ol"></i>' : '1.'
        button.title = 'Numbered List'
        break
        case 'unorderedlist':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-list-ul"></i>' : '•'
        button.title = 'Bullet List'
        break
        case 'pre':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-code"></i>' : '&lt;/&gt;'
        button.title = 'Code'
        break
        case 'justifyLeft':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-align-left"></i>' : '⬅'
        button.title = 'Align Left'
        break
        case 'justifyCenter':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-align-center"></i>' : '↔'
        button.title = 'Align Center'
        break
        case 'justifyRight':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-align-right"></i>' : '➡'
        button.title = 'Align Right'
        break
        case 'justifyFull':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-align-justify"></i>' : '↕'
        button.title = 'Justify'
        break
        case 'superscript':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-superscript"></i>' : 'x²'
        button.title = 'Superscript'
        break
        case 'subscript':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-subscript"></i>' : 'x₂'
        button.title = 'Subscript'
        break
        case 'removeFormat':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-eraser"></i>' : '⌫'
        button.title = 'Remove Format'
        break
        case 'outdent':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-outdent"></i>' : '⬅'
        button.title = 'Outdent'
        break
        case 'indent':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-indent"></i>' : '➡'
        button.title = 'Indent'
        break
        case 'html':
        button.innerHTML = useFontAwesome ? '<i class="fa fa-code"></i>' : '&lt;HTML&gt;'
        button.title = 'Edit HTML'
        break
        default:
        return null
      }

      // Mirror the title onto aria-label — title alone isn't reliably
      // announced by screen readers, especially mobile (VoiceOver, TalkBack).
      // Hide the visual content from assistive tech so the label isn't
      // announced twice (e.g. "Bold B" or "Link link emoji").
      button.setAttribute('aria-label', button.title)
      button.innerHTML = `<span aria-hidden="true">${button.innerHTML}</span>`

      // Toggleable actions get aria-pressed so the active formatting state
      // is exposed semantically; one-shot actions don't.
      if (TOGGLE_ACTIONS.has(name)) {
        button.setAttribute('aria-pressed', 'false')
      }

      return button
    }

    createCustomButton(buttonConfig: any): HTMLElement | null {
      const button = document.createElement('button')
      button.type = 'button'
      button.tabIndex = -1
      button.className = `medium-editor-action medium-editor-action-${buttonConfig.name}`
      button.setAttribute('data-action', buttonConfig.name)

      // Store function action if provided
      if (typeof buttonConfig.action === 'function') {
        this.customActions.set(buttonConfig.name, buttonConfig.action)
      }

      // Set custom content. Wrapped in an aria-hidden span so screen
      // readers announce only the aria-label, not the visual glyph.
      if (buttonConfig.contentDefault) {
        button.innerHTML = `<span aria-hidden="true">${buttonConfig.contentDefault}</span>`
      }

      // Set title/aria label
      if (buttonConfig.aria) {
        button.title = buttonConfig.aria
        button.setAttribute('aria-label', buttonConfig.aria)
      }

      // Built-in toggle actions default to `aria-pressed="false"` even when
      // customized with project icons; non-built-in custom buttons opt in
      // via `buttonConfig.toggle = true` (or opt out via `toggle = false`).
      if (buttonConfig.toggle ?? TOGGLE_ACTIONS.has(buttonConfig.name)) {
        button.setAttribute('aria-pressed', 'false')
      }

      // Add custom classes
      if (buttonConfig.classList) {
        buttonConfig.classList.forEach((className: string) => {
          button.classList.add(className)
        })
      }

      // Add custom attributes
      if (buttonConfig.attrs) {
        Object.entries(buttonConfig.attrs).forEach(([key, value]) => {
          button.setAttribute(key, value as string)
        })
      }

      return button
    }

    attachEventListeners(): void {
      if (!this.toolbar) {
        // eslint-disable-next-line no-console
        console.warn('No toolbar found when attaching event listeners')
        return
      }

      // eslint-disable-next-line no-console
      // console.log('Attaching event listeners to toolbar:', this.toolbar)
      // eslint-disable-next-line no-console
      // console.log('Toolbar buttons found:', this.buttons.length)

      // Prevent clicking a toolbar button from shifting focus out of the
      // contenteditable surface, which would discard a collapsed caret's
      // pending typing style in WebKit/Blink. Form controls (e.g. the link
      // URL input) still need native focus on mousedown.
      this.toolbar.addEventListener('mousedown', (event) => {
        const target = event.target as HTMLElement | null
        if (target && typeof target.closest === 'function' && target.closest('input, textarea, select, [contenteditable="true"]')) {
          return
        }
        event.preventDefault()
      })

      this.toolbar.addEventListener('click', (event) => {
        this.handleToolbarClick(event)
      })

      // ARIA toolbar keyboard pattern: arrow keys cycle focus between
      // buttons, Home/End jump to ends, and the tab-stop (tabindex=0)
      // moves with focus so Tab still exits the toolbar in one step.
      this.toolbar.addEventListener('keydown', (event) => {
        this.handleToolbarKeydown(event as KeyboardEvent)
      })

      if (this.options.static || this.options.updateOnEmptySelection) {
        const syncState = () => {
          this.checkState()
        }
        this.boundSelectionChange = syncState
        this.getOwnerDocument().addEventListener('selectionchange', syncState)
        if (this.editor && typeof this.editor.subscribe === 'function') {
          this.editor.subscribe('editableKeyup', syncState)
          this.editor.subscribe('editableClick', syncState)
          this.editor.subscribe('focus', syncState)
          this.editor.subscribe('blur', syncState)
        }
      }

      // Static toolbars don't need viewport-aware repositioning — they sit
      // in normal flow and never use absolute coordinates.
      if (!this.options.static) {
        // Reposition while the visual viewport changes. iOS soft keyboard
        // opening/closing and pinch-zoom both fire these events, and without
        // them the toolbar can end up under the keyboard or off-screen.
        const reposition = () => {
          if (this.toolbar && this.toolbar.style.display !== 'none') {
            this.positionToolbar()
          }
        }
        this.boundReposition = reposition
        const vv = typeof window !== 'undefined' ? window.visualViewport : null
        if (vv) {
          vv.addEventListener('resize', reposition)
          vv.addEventListener('scroll', reposition)
        }

        // After a user drags the native iOS selection handles, the
        // selectionchange / mouseup events alone don't reliably re-trigger
        // toolbar repositioning. Re-running on touchend (deferred one frame
        // so the selection has settled) closes that gap.
        const touchReposition = () => {
          if (this.toolbar && this.toolbar.style.display !== 'none') {
            requestAnimationFrame(() => this.positionToolbar())
          }
        }
        this.boundTouchReposition = touchReposition
        if (typeof document !== 'undefined') {
          document.addEventListener('touchend', touchReposition, true)
        }
      }
    }

    handleToolbarKeydown(event: KeyboardEvent): void {
      // Implements WAI-ARIA Authoring Practices toolbar pattern:
      // https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/
      const buttons = this.buttons.filter(b => !b.hasAttribute('disabled'))
      if (buttons.length === 0) {
        return
      }

      const currentIndex = buttons.indexOf(event.target as HTMLElement)
      if (currentIndex === -1) {
        return
      }

      let nextIndex: number | null = null
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
          nextIndex = (currentIndex + 1) % buttons.length
          break
        case 'ArrowLeft':
        case 'ArrowUp':
          nextIndex = (currentIndex - 1 + buttons.length) % buttons.length
          break
        case 'Home':
          nextIndex = 0
          break
        case 'End':
          nextIndex = buttons.length - 1
          break
        default:
          return
      }

      if (nextIndex === null || nextIndex === currentIndex) {
        return
      }

      event.preventDefault()
      // Migrate the tab-stop so future Tab key presses leave the toolbar
      // from wherever the user last had focus.
      buttons[currentIndex].tabIndex = -1
      buttons[nextIndex].tabIndex = 0
      buttons[nextIndex].focus()
    }

    handleToolbarClick(event: Event): void {
      event.preventDefault()
      event.stopImmediatePropagation()

      const target = event.target as HTMLElement
      // eslint-disable-next-line no-console
      // console.log('🎯 Toolbar click event received:', {
        //   target,
        //   tagName: target.tagName,
        //   className: target.className,
        //   dataAction: target.getAttribute('data-action'),
        // })

        // Find the actual button element (in case user clicked on icon inside button)
        let buttonElement: HTMLElement | null = target
        let action: string | null = null

        // Traverse up the DOM to find the button with data-action
        let attempts = 0
        const maxAttempts = 5 // Prevent infinite loops

        while (buttonElement && !action && attempts < maxAttempts) {
          // eslint-disable-next-line no-console
          // console.log(`🔍 Checking element ${attempts + 1}:`, {
            //   tagName: buttonElement.tagName,
            //   className: buttonElement.className,
            //   dataAction: buttonElement.getAttribute('data-action'),
            //   isButton: buttonElement.tagName === 'BUTTON',
            // })

            action = buttonElement.getAttribute('data-action')
            if (!action) {
              buttonElement = buttonElement.parentElement
            }
            attempts++
          }

          // eslint-disable-next-line no-console
          // console.log('Final results:', {
            //   action,
            //   buttonElement: buttonElement?.tagName,
            //   buttonClass: buttonElement?.className,
            //   attempts,
            // })

            if (!action || !buttonElement) {
              // eslint-disable-next-line no-console
              console.warn('No valid action found for click target after DOM traversal')
              return
            }

            // eslint-disable-next-line no-console
            // console.log(`✅ Successfully found action "${action}", calling handleButtonClick`)

            // Call the button click handler with the correct action
            this.handleButtonClick(action, event)
          }

          handleButtonClick(action: string, event: Event): void {
            event.preventDefault()
            event.stopPropagation()

            // Check for custom function action first
            const customAction = this.customActions.get(action)
            if (customAction) {
              customAction()
              return
            }

            // Ensure the editor holds focus and a valid selection (focusing and
            // placing a collapsed caret when a static toolbar button is clicked
            // before the user has clicked inside the editable surface).
            this.ensureSelectionInEditor()

            const preSelection = this.getContentWindow().getSelection()
            const preRange = preSelection && preSelection.rangeCount > 0 && this.isSelectionInEditor(preSelection)
              ? preSelection.getRangeAt(0)
              : null
            const wasCollapsed = Boolean(preRange?.collapsed)
            const wasActiveBefore = wasCollapsed && preRange ? this.isSelectionFormatted(preRange, action) : false

            // Check if there's a specific extension for this action
            if (this.editor) {
              const extension = this.editor.getExtensionByName(action)
              if (extension && typeof extension.handleClick === 'function') {
                try {
                  extension.handleClick(event)
                  this.syncCollapsedInlineToggle(action, wasCollapsed, wasActiveBefore)
                  this.updateButtonStates()
                  return
                }
                catch (error) {
                  // eslint-disable-next-line no-console
                  console.error(`Error in ${action} extension handleClick:`, error)
                  // Continue to fallback handling
                }
              }
            }

            // Get current selection and validate it
            const selection = this.getContentWindow().getSelection()
            if (!selection || selection.rangeCount === 0) {
              // eslint-disable-next-line no-console
              console.warn('No selection available')
              return
            }

            const range = selection.getRangeAt(0)

            // Ensure the selection is within our editor
            if (!this.isSelectionInEditor(selection)) {
              // eslint-disable-next-line no-console
              console.warn('Selection not in editor')
              return
            }

            // A collapsed caret (no highlighted range) is a valid click target:
            // inline formats toggle the pending-format bit and block commands
            // (justify/list/indent) act on the caret's paragraph. selectedText is
            // only used for logging/restore below — it must not gate the action.
            const selectedText = range.toString().trim()

            // Find the editor element that contains this selection
            let editorElement: HTMLElement | null = null
            if (this.editor && this.editor.elements) {
              for (const element of this.editor.elements) {
                if (element.contains(range.commonAncestorContainer)) {
                  editorElement = element
                  break
                }
              }
            }

            if (!editorElement) {
              // eslint-disable-next-line no-console
              console.warn('Could not find editor element')
              return
            }

            // Apply formatting using multiple strategies
            const htmlBefore = editorElement.innerHTML
            const hasExistingFormatting = this.hasExistingFormatting(range)
            editorElement.focus()

            // Set flag to prevent button state flickering during formatting
            this.isFormattingInProgress = true

            // Try the editor's execAction method first, which handles the complete flow including checkSelection
            let commandSuccess = false
            if (this.editor && typeof this.editor.execAction === 'function') {
              commandSuccess = this.editor.execAction(action)

              if (commandSuccess) {
                this.syncCollapsedInlineToggle(action, wasCollapsed, wasActiveBefore)
                this.isFormattingInProgress = false
                this.updateButtonStates()

                // Re-sync after editor execAction's async checkSelection tick
                setTimeout(() => {
                  this.updateButtonStates()
                }, 10)

                return
              }
            }

            // Small delay to ensure focus is properly set
            setTimeout(() => {
              commandSuccess = document.execCommand(action, false, undefined)
              const wasActuallyFormatted = this.isTextActuallyFormatted(range, action)

              if (!wasActuallyFormatted) {
                const htmlAfterExecCommand = editorElement.innerHTML
                const execCommandChangedHTML = htmlBefore !== htmlAfterExecCommand

                if (execCommandChangedHTML) {
                  const selection = window.getSelection()
                  if (selection && selection.rangeCount > 0) {
                    const currentRange = selection.getRangeAt(0)
                    const currentFormatting = this.hasExistingFormatting(currentRange)
                    const currentlyHasFormatting = currentFormatting[action as keyof typeof currentFormatting]

                    if (hasExistingFormatting[action as keyof typeof hasExistingFormatting] === currentlyHasFormatting) {
                      this.applyFormattingDirectly(action, currentRange, selectedText, editorElement)
                    }
                  }
                }
                else {
                  this.applyFormattingDirectly(action, range, selectedText, editorElement)
                }
              }

              // Always update button states after any formatting operation
              setTimeout(() => {
                const currentSelection = window.getSelection()
                if (!currentSelection || currentSelection.rangeCount === 0) {
                  this.restoreSelectionOnFormattedText(editorElement, selectedText, action)
                }

                this.isFormattingInProgress = false
                this.updateButtonStates()
              }, 10)
            }, 10)
          }

          private applyFormattingDirectly(action: string, range: Range, _selectedText: string, _editorElement: HTMLElement): boolean {
            try {
              const hasExistingFormatting = this.hasExistingFormatting(range)
              const shouldRemove = hasExistingFormatting[action as keyof typeof hasExistingFormatting]

              if (shouldRemove) {
                return this.removeFormattingFromRange(range, action)
              }

              const contents = range.extractContents()
              let formattingElement: HTMLElement

              switch (action) {
                case 'bold':
                formattingElement = document.createElement('strong')
                break
                case 'italic':
                formattingElement = document.createElement('em')
                break
                case 'underline':
                formattingElement = document.createElement('u')
                break
                default:
                // eslint-disable-next-line no-console
                console.warn(`Unsupported direct formatting action: ${action}`)
                return false
              }

              formattingElement.appendChild(contents)
              range.insertNode(formattingElement)

              const selection = window.getSelection()
              if (selection) {
                selection.removeAllRanges()
              }

              return true
            }
            catch (error) {
              // eslint-disable-next-line no-console
              console.error(`Direct DOM manipulation failed for "${action}":`, error)
              return false
            }
          }

          applyFormattingFallback(action: string): void {
            // In test environments, we'll simulate formatting by wrapping selected content
            // This is a simplified implementation for testing purposes
            const selection = window.getSelection()
            if (!selection || selection.rangeCount === 0) {
              return
            }

            const range = selection.getRangeAt(0)
            const selectedText = range.toString()

            if (!selectedText) {
              return
            }

            // Check if we should remove existing formatting (toggle behavior)
            if (this.editor && this.editor.elements && this.editor.elements.length > 0) {
              const editorElement = this.editor.elements[0]
              const content = editorElement.innerHTML

              // Check if content is already formatted and toggle (remove) it
              switch (action) {
                case 'bold':
                if (content === `<strong>${selectedText}</strong>`) {
                  editorElement.innerHTML = selectedText
                  return
                }
                if (content === `<b>${selectedText}</b>`) {
                  editorElement.innerHTML = selectedText
                  return
                }
                break
                case 'italic':
                if (content === `<em>${selectedText}</em>`) {
                  editorElement.innerHTML = selectedText
                  return
                }
                if (content === `<i>${selectedText}</i>`) {
                  editorElement.innerHTML = selectedText
                  return
                }
                break
                case 'underline':
                if (content === `<u>${selectedText}</u>`) {
                  editorElement.innerHTML = selectedText
                  return
                }
                break
              }
            }

            // Apply new formatting
            let wrappedContent = ''
            switch (action) {
              case 'bold':
              wrappedContent = `<strong>${selectedText}</strong>`
              break
              case 'italic':
              wrappedContent = `<em>${selectedText}</em>`
              break
              case 'underline':
              wrappedContent = `<u>${selectedText}</u>`
              break
              case 'h2':
              wrappedContent = `<h2>${selectedText}</h2>`
              break
              case 'h3':
              wrappedContent = `<h3>${selectedText}</h3>`
              break
              case 'quote':
              wrappedContent = `<blockquote>${selectedText}</blockquote>`
              break
              default:
              return
            }

            // Replace the selected content
            try {
              range.deleteContents()
              const fragment = document.createRange().createContextualFragment(wrappedContent)
              range.insertNode(fragment)

              // After inserting the formatted content, select it to maintain selection
              if (fragment.firstChild) {
                const newRange = document.createRange()
                newRange.selectNodeContents(fragment.firstChild)
                selection.removeAllRanges()
                selection.addRange(newRange)
              }
            }
            catch {
              // If range manipulation fails, just modify the parent element's innerHTML
              const container = range.commonAncestorContainer
              if (container.nodeType === Node.TEXT_NODE && container.parentElement) {
                const parent = container.parentElement
                parent.innerHTML = parent.innerHTML.replace(selectedText, wrappedContent)

                // Try to re-select the formatted content
                try {
                  const newRange = document.createRange()
                  newRange.selectNodeContents(parent)
                  selection.removeAllRanges()
                  selection.addRange(newRange)
                }
                catch {
                  // Ignore selection errors
                }
              }
            }

            // Trigger checkSelection after formatting in test environments
            if (this.editor && typeof this.editor.checkSelection === 'function') {
              setTimeout(() => {
                this.editor.checkSelection()
              }, 10)
            }
          }

          createLink(): void {
            // eslint-disable-next-line no-alert
            const url = window.prompt('Enter URL:')
            if (url) {
              document.execCommand('createLink', false, url)
            }
          }

          showToolbar(): void {
            if (this.toolbar) {
              this.toolbar.style.display = 'block'
              this.toolbar.style.visibility = 'visible'
              this.toolbar.classList.add('medium-editor-toolbar-active')

              // Preserve static position for static toolbars
              if (this.options.static && this.toolbar.style.position !== 'static') {
                this.toolbar.style.position = 'static'
              }

              // Trigger showToolbar event
              if (this.editor && typeof this.editor.trigger === 'function') {
                // Find the element that has selection
                const selection = window.getSelection()
                let element = null
                if (selection && selection.rangeCount > 0) {
                  const range = selection.getRangeAt(0)
                  element = range.commonAncestorContainer
                  if (element.nodeType === Node.TEXT_NODE) {
                    element = element.parentElement
                  }
                  // Walk up to find the editor element
                  while (element && this.editor.elements && !this.editor.elements.includes(element)) {
                    element = element.parentElement
                  }
                }
                this.editor.trigger('showToolbar', {}, element)
              }
            }
          }

          hideToolbar(): void {
            if (this.toolbar) {
              // Don't hide static toolbars
              if (this.options.static) {
                return
              }

              this.toolbar.style.display = 'none'
              this.toolbar.style.visibility = 'hidden'
              this.toolbar.classList.remove('medium-editor-toolbar-active')

              // Trigger hideToolbar event
              if (this.editor && typeof this.editor.trigger === 'function') {
                // Find the element that had selection (or use the first editor element)
                let element = null
                if (this.editor.elements && this.editor.elements.length > 0) {
                  element = this.editor.elements[0]
                }
                this.editor.trigger('hideToolbar', {}, element)
              }
            }
          }

          getInteractionElements(): HTMLElement[] {
            return this.toolbar ? [this.toolbar] : []
          }

          getToolbarElement(): HTMLElement | null {
            return this.toolbar || null
          }

          hideToolbarDefaultActions(): void {
            if (!this.toolbar)
            return

            // Hide all buttons when showing a form
            this.buttons.forEach((button) => {
              button.style.display = 'none'
            })
          }

          showToolbarDefaultActions(): void {
            if (!this.toolbar)
            return

            // Show all buttons when hiding a form
            this.buttons.forEach((button) => {
              button.style.display = ''
            })
          }

          setToolbarPosition(): void {
            // This method is called by extensions to reposition the toolbar
            // The positioning logic is already handled in positionToolbar()
            this.positionToolbar()
          }

          checkState(): void {
            // Don't update if selection updates are prevented
            if (this.editor && this.editor.preventSelectionUpdates) {
              return
            }

            // Preserve static position for static toolbars
            if (this.options.static && this.toolbar && this.toolbar.style.position !== 'static') {
              this.toolbar.style.position = 'static'
            }

            const selection = this.getContentWindow().getSelection()
            if (!selection || selection.rangeCount === 0 || !this.isSelectionInEditor(selection)) {
              this.pendingInlineState = null
              if (this.options.static || this.options.updateOnEmptySelection) {
                this.clearButtonStates()
              }
              if (!this.options.static) {
                this.hideToolbar()
              }
              return
            }

            const range = selection.getRangeAt(0)
            this.lastSavedRange = range.cloneRange()
            this.prunePendingInlineState(range)

            if (range.collapsed || selection.toString().trim() === '') {
              if (!this.options.static && !this.options.updateOnEmptySelection) {
                this.hideToolbar()
                return
              }
              if (this.options.static) {
                this.updateButtonStates()
                return
              }
              this.showToolbar()
              this.updateButtonStates()
              this.positionToolbar()
              return
            }

            // Show the toolbar since we have a valid selection in this editor
            this.showToolbar()

            // This method will be called by the core editor to update button states
            this.updateButtonStates()

            // Position the toolbar based on current selection
            this.positionToolbar()
          }

          private getOwnerDocument(): Document {
            return this.editor?.options?.ownerDocument || document
          }

          private getContentWindow(): Window {
            return this.editor?.options?.contentWindow || window
          }

          private findEditorElementForNode(node: Node | null): HTMLElement | null {
            if (!node || !this.editor?.elements?.length) {
              return null
            }
            for (const element of this.editor.elements as HTMLElement[]) {
              if (element === node || element.contains(node)) {
                return element
              }
            }
            return null
          }

          private ensureSelectionInEditor(): void {
            const win = this.getContentWindow()
            const doc = this.getOwnerDocument()
            const selection = win.getSelection()
            if (!selection) {
              return
            }

            if (selection.rangeCount > 0 && this.isSelectionInEditor(selection)) {
              const currentRange = selection.getRangeAt(0)
              const editorElement = this.findEditorElementForNode(currentRange.commonAncestorContainer)
              if (editorElement && doc.activeElement !== editorElement) {
                const saved = currentRange.cloneRange()
                editorElement.focus()
                if (selection.rangeCount === 0 || !this.isSelectionInEditor(selection)) {
                  selection.removeAllRanges()
                  selection.addRange(saved)
                }
              }
              return
            }

            if (!this.options.static || !this.editor?.elements?.length) {
              return
            }

            const savedTarget = this.lastSavedRange
              ? this.findEditorElementForNode(this.lastSavedRange.commonAncestorContainer)
              : null
            if (savedTarget && this.lastSavedRange && savedTarget.getAttribute('contenteditable') !== 'false') {
              const restored = this.lastSavedRange.cloneRange()
              savedTarget.focus()
              selection.removeAllRanges()
              selection.addRange(restored)
              return
            }

            const firstEditable = (this.editor.elements as HTMLElement[]).find(
              el => el.getAttribute('contenteditable') !== 'false',
            )
            if (!firstEditable) {
              return
            }

            firstEditable.focus()
            if (selection.rangeCount === 0 || !this.isSelectionInEditor(selection)) {
              const end = doc.createRange()
              end.selectNodeContents(firstEditable)
              end.collapse(false)
              selection.removeAllRanges()
              selection.addRange(end)
            }
            if (selection.rangeCount > 0) {
              this.lastSavedRange = selection.getRangeAt(0).cloneRange()
            }
          }

          syncCollapsedInlineToggle(action: string, wasCollapsed: boolean, wasActiveBefore: boolean): void {
            if (!wasCollapsed || !INLINE_QUERY_ACTIONS.has(action)) {
              return
            }
            const doc = this.getOwnerDocument()
            const selection = this.getContentWindow().getSelection()
            if (!selection || selection.rangeCount === 0 || !this.isSelectionInEditor(selection)) {
              return
            }
            const range = selection.getRangeAt(0)
            if (!range.collapsed) {
              this.pendingInlineState = null
              return
            }
            const editorElement = this.findEditorElementForNode(range.startContainer)
            if (this.canUseQueryCommandState(doc, editorElement)) {
              return
            }
            const html = editorElement?.innerHTML ?? ''
            if (
              !this.pendingInlineState
              || this.pendingInlineState.container !== range.startContainer
              || this.pendingInlineState.offset !== range.startOffset
              || this.pendingInlineState.html !== html
            ) {
              this.pendingInlineState = {
                container: range.startContainer,
                offset: range.startOffset,
                html,
                states: new Map(),
              }
            }
            this.pendingInlineState.states.set(action, !wasActiveBefore)
          }

          private prunePendingInlineState(range: Range): void {
            if (!this.pendingInlineState) {
              return
            }
            const editorElement = this.findEditorElementForNode(range.startContainer)
            const html = editorElement?.innerHTML ?? ''
            if (
              !range.collapsed
              || this.pendingInlineState.container !== range.startContainer
              || this.pendingInlineState.offset !== range.startOffset
              || this.pendingInlineState.html !== html
            ) {
              this.pendingInlineState = null
            }
          }

          private clearButtonStates(): void {
            this.buttons.forEach((button) => {
              button.classList.remove('medium-editor-button-active')
              if (button.hasAttribute('aria-pressed')) {
                button.setAttribute('aria-pressed', 'false')
              }
            })
          }

          private isSelectionInEditor(selection: Selection): boolean {
            if (!this.editor || !this.editor.elements || this.editor.elements.length === 0) {
              return false
            }

            const range = selection.getRangeAt(0)
            const container = range.commonAncestorContainer
            let element = container.nodeType === Node.TEXT_NODE ? container.parentElement : container as HTMLElement

            // Walk up the DOM tree to see if we're inside one of this editor's elements
            while (element) {
              if (this.editor.elements.includes(element)) {
                return true
              }
              element = element.parentElement
            }

            return false
          }

          positionToolbar(): void {
            if (!this.toolbar) {
              return
            }

            // Skip positioning for static toolbars
            if (this.options.static) {
              // Ensure static position is preserved
              this.toolbar.style.position = 'static'
              return
            }

            const selection = window.getSelection()
            if (!selection || selection.rangeCount === 0) {
              // No selection, don't position the toolbar
              return
            }

            // Check if multi-paragraph selection is allowed
            if (!this.options.allowMultiParagraphSelection && this.hasMultiParagraphSelection(selection)) {
              this.hideToolbar()
              return
            }

            // Show the toolbar when positioning is requested and we have a selection
            this.showToolbar()

            try {
              // Get the range and its bounding rect
              const range = selection.getRangeAt(0)
              let rect = range.getBoundingClientRect()

              // Standardize selection start if enabled
              if (this.options.standardizeSelectionStart) {
                this.standardizeSelection(selection, range)
                rect = selection.getRangeAt(0).getBoundingClientRect()
              }

              // If rect has no dimensions, try to get rect from the range's container
              if (rect.width === 0 && rect.height === 0) {
                const container = range.commonAncestorContainer
                if (container.nodeType === Node.ELEMENT_NODE) {
                  rect = (container as Element).getBoundingClientRect()
                }
                else if (container.parentElement) {
                  rect = container.parentElement.getBoundingClientRect()
                }

                // If still no dimensions, use default positioning
                if (rect.width === 0 && rect.height === 0) {
                  rect = { top: 50, left: 50, width: 100, height: 20 } as DOMRect
                }
              }

              // Get container offset if using relative container
              let containerOffset = { top: 0, left: 0 }
              if (this.options.relativeContainer && this.options.relativeContainer !== document.body) {
                const containerRect = this.options.relativeContainer.getBoundingClientRect()
                containerOffset = { top: containerRect.top, left: containerRect.left }
              }

              // Position the toolbar above the selection
              const toolbarHeight = this.toolbar.offsetHeight || 40 // Default height
              const scrollTop = window.scrollY || document.documentElement.scrollTop || 0
              const scrollLeft = window.scrollX || document.documentElement.scrollLeft || 0

              // Use visualViewport (where supported) so positioning tracks the iOS
              // soft keyboard, pinch-zoom, and any other visual-vs-layout viewport
              // divergence. Falls back to the layout viewport on older engines.
              const vv = typeof window !== 'undefined' ? window.visualViewport : null
              const viewportOffsetTop = vv ? vv.offsetTop : 0
              const viewportOffsetLeft = vv ? vv.offsetLeft : 0
              const viewportWidth = vv ? vv.width : window.innerWidth
              const viewportHeight = vv ? vv.height : window.innerHeight
              const viewportDocTop = scrollTop + viewportOffsetTop
              const viewportDocBottom = viewportDocTop + viewportHeight

              // Calculate base position relative to the document. Prefer placing
              // the toolbar above the selection; flip below when there isn't
              // enough room (e.g. selection near top of screen, or the keyboard
              // has shrunk the visible area on mobile).
              const gap = 10
              const aboveTop = rect.top + scrollTop - toolbarHeight - gap
              const belowTop = rect.bottom + scrollTop + gap
              let top: number
              if (aboveTop >= viewportDocTop + gap) {
                top = aboveTop
              }
              else if (belowTop + toolbarHeight <= viewportDocBottom - gap) {
                top = belowTop
              }
              else {
                // Neither above nor below fits cleanly — clamp to whichever side
                // has more room so the toolbar at least stays on-screen.
                top = aboveTop >= viewportDocTop ? aboveTop : Math.max(viewportDocTop + gap, viewportDocBottom - toolbarHeight - gap)
              }
              let left: number

              // Apply alignment
              switch (this.options.align) {
                case 'left':
                left = rect.left + scrollLeft
                break
                case 'right':
                left = rect.right + scrollLeft - this.toolbar.offsetWidth
                break
                case 'center':
                default:
                left = rect.left + scrollLeft + (rect.width / 2) - (this.toolbar.offsetWidth / 2)
                break
              }

              // Apply diff offsets
              top += this.options.diffTop || 0
              left += this.options.diffLeft || 0

              // Handle relative container positioning
              if (this.options.relativeContainer && this.options.relativeContainer !== document.body) {
                // For relative containers, position within the container
                const containerRect = this.options.relativeContainer.getBoundingClientRect()
                const containerStyle = window.getComputedStyle(this.options.relativeContainer)
                const containerPadding = {
                  top: Number.parseInt(containerStyle.paddingTop, 10) || 0,
                  left: Number.parseInt(containerStyle.paddingLeft, 10) || 0,
                  right: Number.parseInt(containerStyle.paddingRight, 10) || 0,
                  bottom: Number.parseInt(containerStyle.paddingBottom, 10) || 0,
                }

                // Position relative to container, centered horizontally
                const containerWidth = containerRect.width - containerPadding.left - containerPadding.right
                const _containerHeight = containerRect.height - containerPadding.top - containerPadding.bottom

                this.toolbar.style.position = 'absolute'
                this.toolbar.style.top = `${containerPadding.top + 10}px`
                this.toolbar.style.left = `${containerPadding.left + Math.max(10, (containerWidth - this.toolbar.offsetWidth) / 2)}px`
                this.toolbar.style.zIndex = '1001'
                this.toolbar.style.maxWidth = `${containerWidth - 20}px`
              }
              else {
                // Standard positioning for non-relative containers
                top -= containerOffset.top
                left -= containerOffset.left

                // Ensure toolbar stays within the visual viewport. Using
                // visualViewport metrics keeps the toolbar on-screen when the
                // page is pinch-zoomed (where window.innerWidth no longer
                // matches the visible width).
                const visualLeftEdge = scrollLeft + viewportOffsetLeft
                const visualRightEdge = visualLeftEdge + viewportWidth
                left = Math.max(visualLeftEdge + gap, Math.min(
                left,
                visualRightEdge - this.toolbar.offsetWidth - gap,
                ))

                this.toolbar.style.position = 'absolute'
                this.toolbar.style.top = `${top}px`
                this.toolbar.style.left = `${left}px`
                this.toolbar.style.zIndex = '1000'
                this.toolbar.style.maxWidth = 'none'
              }

              // Trigger positionToolbar event
              if (this.editor && typeof this.editor.trigger === 'function') {
                // Find the element that has selection
                const selection = window.getSelection()
                let element = null
                if (selection && selection.rangeCount > 0) {
                  const range = selection.getRangeAt(0)
                  element = range.commonAncestorContainer
                  if (element.nodeType === Node.TEXT_NODE) {
                    element = element.parentElement
                  }
                  // Walk up to find the editor element
                  while (element && this.editor.elements && !this.editor.elements.includes(element)) {
                    element = element.parentElement
                  }
                }
                this.editor.trigger('positionToolbar', {}, element)
              }
            }
            catch {
              // Fallback positioning if something goes wrong
              this.toolbar.style.position = 'absolute'
              this.toolbar.style.top = '50px'
              this.toolbar.style.left = '50px'
              this.toolbar.style.zIndex = '1000'
            }
          }

          private hasMultiParagraphSelection(selection: Selection): boolean {
            if (!selection || selection.rangeCount === 0) {
              return false
            }

            const range = selection.getRangeAt(0)
            const container = range.commonAncestorContainer

            // Check if selection spans multiple block elements
            const walker = document.createTreeWalker(
            container,
            NodeFilter.SHOW_ELEMENT,
            {
              acceptNode: (node) => {
                const element = node as HTMLElement
                const tagName = element.tagName.toLowerCase()
                return ['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'li'].includes(tagName)
                ? NodeFilter.FILTER_ACCEPT
                : NodeFilter.FILTER_SKIP
              },
            },
            )

            let blockCount = 0
            let node: Node | null = walker.nextNode()
            while (node) {
              if (range.intersectsNode(node)) {
                blockCount++
                if (blockCount > 1) {
                  return true
                }
              }
              node = walker.nextNode()
            }

            return false
          }

          private standardizeSelection(selection: Selection, range: Range): void {
            // Move selection start to the beginning of the first word if it's in the middle
            const startContainer = range.startContainer
            const startOffset = range.startOffset

            if (startContainer.nodeType === Node.TEXT_NODE) {
              const textContent = startContainer.textContent || ''
              let newStartOffset = startOffset

              // Move backwards to find the start of the word
              while (newStartOffset > 0 && /\S/.test(textContent[newStartOffset - 1])) {
                newStartOffset--
              }

              if (newStartOffset !== startOffset) {
                const newRange = document.createRange()
                newRange.setStart(startContainer, newStartOffset)
                newRange.setEnd(range.endContainer, range.endOffset)
                selection.removeAllRanges()
                selection.addRange(newRange)
              }
            }
          }

          updateButtonStates(): void {
            if (!this.toolbar) {
              return
            }

            // Skip button state updates during active formatting to prevent flickering
            if (this.isFormattingInProgress) {
              // eslint-disable-next-line no-console
              // console.log('🔄 Skipping button state update - formatting in progress')
              return
            }

            // eslint-disable-next-line no-console
            // console.log('🔄 Updating button states...')

            const selection = this.getContentWindow().getSelection()
            if (!selection || selection.rangeCount === 0 || !this.isSelectionInEditor(selection)) {
              this.clearButtonStates()
              return
            }

            const range = selection.getRangeAt(0)
            this.prunePendingInlineState(range)

            // Check each button and update its active state based on current selection
            this.buttons.forEach((button) => {
              const action = button.getAttribute('data-action')
              if (action) {
                const isActive = this.isSelectionFormatted(range, action)
                if (isActive) {
                  button.classList.add('medium-editor-button-active')
                  if (button.hasAttribute('aria-pressed')) {
                    button.setAttribute('aria-pressed', 'true')
                  }
                }
                else {
                  button.classList.remove('medium-editor-button-active')
                  if (button.hasAttribute('aria-pressed')) {
                    button.setAttribute('aria-pressed', 'false')
                  }
                }
              }
            })
          }

          private canUseQueryCommandState(doc: Document, editorElement: HTMLElement | null): boolean {
            if (typeof doc.queryCommandState !== 'function') {
              return false
            }
            if (Object.prototype.hasOwnProperty.call(doc, 'queryCommandState')) {
              return true
            }
            const active = doc.activeElement
            return Boolean(editorElement && active && (active === editorElement || editorElement.contains(active)))
          }

          private getSelectedTextSlices(range: Range): Array<{ node: Text, text: string }> {
            if (range.collapsed) {
              return []
            }
            if (range.startContainer === range.endContainer && range.startContainer.nodeType === Node.TEXT_NODE) {
              const textNode = range.startContainer as Text
              const slice = textNode.data.slice(range.startOffset, range.endOffset)
              return slice.length > 0 ? [{ node: textNode, text: slice }] : []
            }

            const slices: Array<{ node: Text, text: string }> = []
            const state = { started: false, ended: false }

            const visit = (node: Node): void => {
              if (state.ended) {
                return
              }
              if (node.nodeType === Node.TEXT_NODE) {
                const textNode = node as Text
                if (textNode === range.startContainer) {
                  state.started = true
                  const slice = textNode.data.slice(range.startOffset)
                  if (slice.length > 0) {
                    slices.push({ node: textNode, text: slice })
                  }
                  return
                }
                if (textNode === range.endContainer) {
                  const slice = textNode.data.slice(0, range.endOffset)
                  if (slice.length > 0) {
                    slices.push({ node: textNode, text: slice })
                  }
                  state.ended = true
                  return
                }
                if (state.started && textNode.data.length > 0) {
                  slices.push({ node: textNode, text: textNode.data })
                }
                return
              }

              const children = node.childNodes
              for (let i = 0; i <= children.length; i++) {
                if (node === range.startContainer && i === range.startOffset) {
                  state.started = true
                }
                if (node === range.endContainer && i === range.endOffset) {
                  state.ended = true
                  return
                }
                if (i < children.length) {
                  visit(children[i]!)
                  if (state.ended) {
                    return
                  }
                }
              }
            }

            visit(range.commonAncestorContainer)
            return slices
          }

          private checkElementStyleFormat(element: HTMLElement, action: string): 'on' | 'off' | null {
            const styleAttr = element.getAttribute('style')
            if (!styleAttr) {
              return null
            }
            if (action === 'bold') {
              const weight = element.style?.fontWeight?.trim().toLowerCase()
              if (weight) {
                if (weight === 'normal' || weight === 'lighter') {
                  return 'off'
                }
                if (weight === 'bold' || weight === 'bolder') {
                  return 'on'
                }
                const numeric = Number.parseInt(weight, 10)
                if (!Number.isNaN(numeric)) {
                  return numeric >= 600 ? 'on' : 'off'
                }
              }
            }
            else if (action === 'italic') {
              const fontStyle = element.style?.fontStyle?.trim().toLowerCase()
              if (fontStyle === 'normal') {
                return 'off'
              }
              if (fontStyle === 'italic' || fontStyle === 'oblique') {
                return 'on'
              }
            }
            else if (action === 'underline') {
              const decoration = `${element.style?.textDecoration || ''} ${element.style?.textDecorationLine || ''}`.toLowerCase()
              if (decoration.includes('underline')) {
                return 'on'
              }
            }
            else if (action === 'strikethrough') {
              const decoration = `${element.style?.textDecoration || ''} ${element.style?.textDecorationLine || ''}`.toLowerCase()
              if (decoration.includes('line-through')) {
                return 'on'
              }
            }
            return null
          }

          private isNodeFormatted(node: Node | null, action: string, editorElement: HTMLElement | null): boolean {
            const expectedTags = ACTION_TAG_NAMES[action]
            if (!expectedTags) {
              return false
            }

            let currentNode: Node | null = node?.nodeType === Node.TEXT_NODE ? node.parentNode : node
            const docBody = this.getOwnerDocument().body
            let depth = 0
            while (currentNode && currentNode !== docBody && currentNode.nodeType === Node.ELEMENT_NODE && depth < 30) {
              const element = currentNode as HTMLElement
              if (element === editorElement || this.editor?.elements?.includes(element)) {
                break
              }
              const styleVerdict = this.checkElementStyleFormat(element, action)
              if (styleVerdict === 'off') {
                return false
              }
              if (styleVerdict === 'on' || expectedTags.includes(element.tagName)) {
                return true
              }
              currentNode = currentNode.parentNode
              depth++
            }
            return false
          }

          private isSelectionFormatted(range: Range, action: string): boolean {
            const doc = this.getOwnerDocument()
            const editorElement = this.findEditorElementForNode(range.commonAncestorContainer)

            if (!ACTION_TAG_NAMES[action]) {
              if (this.canUseQueryCommandState(doc, editorElement)) {
                try {
                  return doc.queryCommandState(action)
                }
                catch {
                  return false
                }
              }
              return false
            }

            if (range.collapsed) {
              if (INLINE_QUERY_ACTIONS.has(action)) {
                if (this.canUseQueryCommandState(doc, editorElement)) {
                  try {
                    return doc.queryCommandState(action)
                  }
                  catch {
                    // Fall through to pending state or DOM inspection
                  }
                }
                if (this.pendingInlineState?.states.has(action)) {
                  return this.pendingInlineState.states.get(action)!
                }
              }

              let targetNode: Node | null = range.startContainer
              if (targetNode.nodeType === Node.ELEMENT_NODE && range.startOffset < targetNode.childNodes.length) {
                const child = targetNode.childNodes[range.startOffset]!
                if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName !== 'BR') {
                  targetNode = child
                }
              }
              return this.isNodeFormatted(targetNode, action, editorElement)
            }

            const slices = this.getSelectedTextSlices(range)
            if (slices.length > 0) {
              const nonWhitespace = slices.filter(slice => /\S/.test(slice.text))
              const targets = nonWhitespace.length > 0 ? nonWhitespace : slices
              return targets.every(slice => this.isNodeFormatted(slice.node, action, editorElement))
            }

            let fallbackNode: Node | null = range.startContainer
            if (fallbackNode.nodeType === Node.ELEMENT_NODE && range.startOffset < fallbackNode.childNodes.length) {
              fallbackNode = fallbackNode.childNodes[range.startOffset]!
            }
            return this.isNodeFormatted(fallbackNode, action, editorElement)
          }

          private isTextActuallyFormatted(range: Range, action: string): boolean {
            let currentNode: Node | null = range.commonAncestorContainer
            if (currentNode.nodeType === Node.TEXT_NODE) {
              currentNode = currentNode.parentNode
            }

            while (currentNode && currentNode.nodeType === Node.ELEMENT_NODE) {
              const element = currentNode as HTMLElement

              switch (action) {
                case 'bold':
                if (element.tagName === 'STRONG' || element.tagName === 'B') return true
                break
                case 'italic':
                if (element.tagName === 'EM' || element.tagName === 'I') return true
                break
                case 'underline':
                if (element.tagName === 'U') return true
                break
              }

              if (this.editor && this.editor.elements && this.editor.elements.includes(element)) {
                break
              }
              currentNode = currentNode.parentNode
            }

            return false
          }

          private removeFormattingFromRange(range: Range, action: string): boolean {
            let currentNode: Node | null = range.commonAncestorContainer
            if (currentNode.nodeType === Node.TEXT_NODE) {
              currentNode = currentNode.parentNode
            }

            while (currentNode && currentNode.nodeType === Node.ELEMENT_NODE) {
              const element = currentNode as HTMLElement
              let shouldRemove = false

              switch (action) {
                case 'bold':
                shouldRemove = element.tagName === 'STRONG' || element.tagName === 'B'
                break
                case 'italic':
                shouldRemove = element.tagName === 'EM' || element.tagName === 'I'
                break
                case 'underline':
                shouldRemove = element.tagName === 'U'
                break
              }

              if (shouldRemove) {
                const parent = element.parentNode
                if (parent) {
                  while (element.firstChild) {
                    parent.insertBefore(element.firstChild, element)
                  }
                  parent.removeChild(element)
                }
                return true
              }

              if (this.editor && this.editor.elements && this.editor.elements.includes(element)) {
                break
              }
              currentNode = currentNode.parentNode
            }

            return false
          }

          private hasExistingFormatting(range: Range): { bold: boolean, italic: boolean, underline: boolean } {
            const result = { bold: false, italic: false, underline: false }
            let node: Node | null = range.commonAncestorContainer
            while (node && node.nodeType !== Node.DOCUMENT_NODE) {
              if (node.nodeType === Node.ELEMENT_NODE) {
                const element = node as Element
                const tagName = element.tagName?.toLowerCase()
                const fontWeight = window.getComputedStyle(element).fontWeight
                const fontStyle = window.getComputedStyle(element).fontStyle

                if (tagName === 'b' || tagName === 'strong' || fontWeight === 'bold' || fontWeight === '700') {
                  result.bold = true
                }
                if (tagName === 'i' || tagName === 'em' || fontStyle === 'italic') {
                  result.italic = true
                }
                if (tagName === 'u') {
                  result.underline = true
                }
              }
              node = node.parentNode
            }
            return result
          }

          private restoreSelectionOnFormattedText(editorElement: HTMLElement, selectedText: string, action: string): void {
            let formattedElements: NodeListOf<HTMLElement> | null = null
            switch (action) {
              case 'bold':
              formattedElements = editorElement.querySelectorAll('strong, b')
              break
              case 'italic':
              formattedElements = editorElement.querySelectorAll('em, i')
              break
              case 'underline':
              formattedElements = editorElement.querySelectorAll('u')
              break
            }

            if (!formattedElements) return

            for (let i = 0; i < formattedElements.length; i++) {
              const formattedElement = formattedElements[i]
              if (formattedElement.textContent?.includes(selectedText)) {
                const range = document.createRange()
                const textNode = this.findTextNodeWithContent(formattedElement, selectedText)
                if (textNode) {
                  const textContent = textNode.textContent || ''
                  const startIndex = textContent.indexOf(selectedText)
                  if (startIndex !== -1) {
                    range.setStart(textNode, startIndex)
                    range.setEnd(textNode, startIndex + selectedText.length)
                    const selection = window.getSelection()
                    if (selection) {
                      selection.removeAllRanges()
                      selection.addRange(range)
                      return
                    }
                  }
                }
                else {
                  try {
                    range.selectNodeContents(formattedElement)
                    const selection = window.getSelection()
                    if (selection) {
                      selection.removeAllRanges()
                      selection.addRange(range)
                      return
                    }
                  }
                  catch {
                    // Ignore selection errors
                  }
                }
              }
            }
          }

                    private findTextNodeWithContent(element: HTMLElement, content: string): Text | null {
                      // Recursively search for a text node containing the specified content
                      for (let i = 0; i < element.childNodes.length; i++) {
                        const child = element.childNodes[i]
                        if (child.nodeType === Node.TEXT_NODE) {
                          const textNode = child as Text
                          if (textNode.textContent?.includes(content)) {
                            return textNode
                          }
                        }
                        else if (child.nodeType === Node.ELEMENT_NODE) {
                          const found = this.findTextNodeWithContent(child as HTMLElement, content)
                          if (found) {
                            return found
                          }
                        }
                      }
                      return null
                    }
                  }
