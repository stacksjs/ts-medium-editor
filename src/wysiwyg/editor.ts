import type {
  BlockType,
  CalloutType,
  ContentFormat,
  InlineMark,
  ListType,
  SelectionFormatState,
  SlashCommandItem,
  TableAction,
  TextAlign,
  WysiwygChangePayload,
  WysiwygDocument,
  WysiwygEditorInstance,
  WysiwygExtension,
  WysiwygMode,
  WysiwygOptions,
  WysiwygStats,
} from './types'
import { HistoryStack } from './dom/history'
import {
  applyColor,
  applyFontSize,
  applyHighlight,
  applyLink,
  clearFormatting as clearFormattingDom,
  createBookmark,
  ensureSurfaceBlock,
  findAncestorTag,
  findBlockElement,
  getSelectionRange,
  insertHorizontalRule,
  insertTable as insertTableDom,
  isRangeInSurface,
  performTableAction,
  readSelectionFormatState,
  removeLink as removeLinkDom,
  restoreBookmark,
  setAlignment,
  setBlockType,
  setSelectionRange,
  stripEmptyAnchors,
  toggleList as toggleListDom,
  toggleMark,
} from './dom/transaction'
import { htmlToJson, jsonToHtml } from './json'
import { DEFAULT_FONT_SIZE, FONT_SIZES, fromMarkdown, isEmptyHtml, toMarkdown, ZERO_WIDTH_ANCHOR } from '../markdown'
import { cleanPastedHtml, isBareUrl, normalizeUrl, sanitizeHtml } from './sanitize'
import { handleMarkdownShortcut } from './shortcuts'
import { MediumPlusMenu } from './ui/plus'
import { createDefaultSlashCommands, SlashCommandMenu } from './ui/slash'
import { DEFAULT_FLOATING_TOOLBAR, DEFAULT_STATIC_TOOLBAR, WysiwygToolbar } from './ui/toolbar'
import { TriggerMenu } from './ui/triggers'

function computeStats(text: string): WysiwygStats {
  const trimmed = text.trim()
  const characters = text.length
  const words = trimmed ? trimmed.split(/\s+/).length : 0
  const readingTimeMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200))
  return { characters, words, readingTimeMinutes }
}

/**
 * Core `ts-wysiwyg` rich-text editor with Google Docs toolbar, Medium floating
 * bubble, and Notion slash-block modes.
 */
export class WysiwygEditor implements WysiwygEditorInstance {
  public readonly root: HTMLElement
  public readonly surface: HTMLElement
  public readonly mode: WysiwygMode
  public readonly format: ContentFormat

  private options: WysiwygOptions
  private fontSizes: readonly number[]
  private defaultFontSize: number
  private markdownFontSizes: boolean
  private inlineStyles: boolean
  private markdownShortcutsEnabled: boolean
  private readOnly: boolean
  private disabled: boolean
  private maxLength: number | null
  private hiddenInput: HTMLTextAreaElement | null = null
  private toolbar: WysiwygToolbar | null = null
  private slashMenu: SlashCommandMenu | null = null
  private triggerMenu: TriggerMenu | null = null
  private plusMenu: MediumPlusMenu | null = null
  private extensions: WysiwygExtension[]
  private customCommands = new Map<string, (editor: WysiwygEditorInstance, value?: unknown) => void>()
  private history: HistoryStack
  private savedRange: Range | null = null
  private destroyed = false
  private suppressingChange = false

  // Bound listeners for clean teardown
  private onDocSelectionChange: () => void
  private onSurfaceInput: () => void
  private onSurfaceBeforeInput: (e: InputEvent) => void
  private onSurfaceKeyDown: (e: KeyboardEvent) => void
  private onSurfaceKeyUp: () => void
  private onSurfaceMouseUp: () => void
  private onSurfacePaste: (e: ClipboardEvent) => void
  private onSurfaceFocus: () => void
  private onSurfaceBlur: () => void
  private onSurfaceClick: (e: MouseEvent) => void
  private onSurfaceChange: (e: Event) => void

  constructor(options: WysiwygOptions = {}) {
    this.options = options
    this.mode = options.mode ?? 'toolbar'
    this.format = options.format ?? 'html'
    this.fontSizes = options.fontSizes ?? FONT_SIZES
    this.defaultFontSize = options.defaultFontSize ?? DEFAULT_FONT_SIZE
    this.markdownFontSizes = options.markdownFontSizes !== false
    this.inlineStyles = options.inlineStyles !== false
    this.markdownShortcutsEnabled = options.markdownShortcuts !== false
    this.readOnly = Boolean(options.readOnly)
    this.disabled = Boolean(options.disabled)
    this.maxLength = typeof options.maxLength === 'number' && options.maxLength > 0 ? options.maxLength : null
    this.extensions = options.extensions ? options.extensions.slice() : []
    this.history = new HistoryStack(options.historyLimit ?? 100)

    // Resolve host element
    let host: HTMLElement
    if (typeof options.element === 'string') {
      const found = document.querySelector<HTMLElement>(options.element)
      if (!found) throw new Error(`ts-wysiwyg: element "${options.element}" not found`)
      host = found
    }
    else if (options.element) {
      host = options.element
    }
    else {
      host = document.createElement('div')
    }

    const doc = host.ownerDocument
    this.root = host
    this.root.classList.add('wysiwyg-root', `wysiwyg-mode-${this.mode}`)
    this.root.setAttribute('data-wysiwyg-editor', '')
    this.root.setAttribute('data-wysiwyg-mode', this.mode)

    // Create editing surface
    const surface = doc.createElement('div')
    surface.className = 'wysiwyg-surface'
    surface.setAttribute('role', 'textbox')
    surface.setAttribute('aria-multiline', 'true')
    surface.setAttribute('aria-label', options.ariaLabel || 'Rich text editor')
    surface.setAttribute('spellcheck', String(options.spellcheck !== false))
    if (options.placeholder) surface.setAttribute('data-placeholder', options.placeholder)
    this.surface = surface
    this.root.appendChild(surface)

    // Optional hidden form field for native `<form>` submission
    if (options.name) {
      const hidden = doc.createElement('textarea')
      hidden.name = options.name
      hidden.hidden = true
      hidden.tabIndex = -1
      hidden.setAttribute('aria-hidden', 'true')
      hidden.className = 'wysiwyg-form-input'
      hidden.disabled = this.disabled
      this.hiddenInput = hidden
      this.root.appendChild(hidden)
    }

    // Toolbar (static for 'toolbar', floating bubble for 'medium' & 'notion')
    const wantFloating = options.floatingToolbar ?? (this.mode === 'medium' || this.mode === 'notion')
    if (options.toolbar !== false) {
      const items = options.toolbar ?? (wantFloating ? DEFAULT_FLOATING_TOOLBAR : DEFAULT_STATIC_TOOLBAR)
      this.toolbar = new WysiwygToolbar(this, {
        floating: wantFloating,
        items,
        ariaLabel: options.toolbarAriaLabel || 'Formatting toolbar',
        fontSizes: this.fontSizes,
        defaultFontSize: this.defaultFontSize,
        anchorPreview: options.anchorPreview ?? (this.mode === 'medium'),
        onSaveSelection: () => this.captureSelection(),
      })
    }

    // Collect extension slash commands & custom commands
    const extSlash: SlashCommandItem[] = []
    for (const ext of this.extensions) {
      if (ext.slashCommands) extSlash.push(...ext.slashCommands)
      if (ext.commands) {
        for (const [k, fn] of Object.entries(ext.commands)) this.customCommands.set(k, fn)
      }
    }

    // Slash menu (enabled by default in 'notion' mode or when explicitly requested)
    const slashOpt = options.slashCommands ?? (this.mode === 'notion')
    if (slashOpt) {
      const cmds = Array.isArray(slashOpt) ? [...slashOpt, ...extSlash] : [...createDefaultSlashCommands(), ...extSlash]
      this.slashMenu = new SlashCommandMenu(this, cmds)
    }

    // Trigger menu (`@mention`, `#tag`)
    if (options.triggers && options.triggers.length > 0) {
      this.triggerMenu = new TriggerMenu(this, options.triggers)
    }

    // Medium.com left-gutter `(+)` block inserter on empty lines
    if (this.mode === 'medium') {
      this.plusMenu = new MediumPlusMenu(this)
    }

    // Hydrate initial content
    const initial = options.value ?? options.defaultValue ?? ''
    this.applyContentSilently(initial, this.format)
    this.history.init(this.surface.innerHTML, null)
    this.updateEditableAttributes()
    this.syncEmptyClass()
    this.syncHiddenInput()

    // Bind events
    this.onDocSelectionChange = () => this.handleSelectionChange()
    this.onSurfaceInput = () => this.handleInput()
    this.onSurfaceBeforeInput = e => this.handleBeforeInput(e)
    this.onSurfaceKeyDown = e => this.handleKeyDown(e)
    this.onSurfaceKeyUp = () => this.handleSelectionChange()
    this.onSurfaceMouseUp = () => this.handleSelectionChange()
    this.onSurfacePaste = e => this.handlePaste(e)
    this.onSurfaceFocus = () => {
      this.root.classList.add('is-focused')
      this.handleSelectionChange()
      this.options.onFocus?.(this)
    }
    this.onSurfaceBlur = () => {
      this.root.classList.remove('is-focused')
      this.options.onBlur?.(this)
    }
    this.onSurfaceClick = e => this.handleSurfaceCheckbox(e)
    this.onSurfaceChange = e => this.handleSurfaceCheckbox(e)

    doc.addEventListener('selectionchange', this.onDocSelectionChange)
    surface.addEventListener('input', this.onSurfaceInput)
    surface.addEventListener('beforeinput', this.onSurfaceBeforeInput as EventListener)
    surface.addEventListener('keydown', this.onSurfaceKeyDown)
    surface.addEventListener('keyup', this.onSurfaceKeyUp)
    surface.addEventListener('mouseup', this.onSurfaceMouseUp)
    surface.addEventListener('paste', this.onSurfacePaste)
    surface.addEventListener('focus', this.onSurfaceFocus)
    surface.addEventListener('blur', this.onSurfaceBlur)
    surface.addEventListener('click', this.onSurfaceClick)
    surface.addEventListener('change', this.onSurfaceChange)

    // Initialize extensions
    for (const ext of this.extensions) ext.onInit?.(this)

    this.syncToolbarState()
    if (options.autofocus && !this.disabled) {
      this.focus()
    }
  }

  public get toolbarElement(): HTMLElement | null {
    return this.toolbar?.element ?? null
  }

  // -------------------------------------------------------------------------
  // Content Getters / Setters
  // -------------------------------------------------------------------------

  public getHtml(): string {
    const cleaned = stripEmptyAnchors(this.surface.innerHTML)
    return isEmptyHtml(cleaned) ? '' : cleaned
  }

  public setHtml(html: string): void {
    this.applyContentSilently(html, 'html')
    this.history.push(this.surface.innerHTML, null, true)
    this.syncEmptyClass()
    this.syncHiddenInput()
    this.syncToolbarState()
  }

  public getMarkdown(): string {
    return toMarkdown(this.surface, {
      fontSizes: this.markdownFontSizes,
      defaultFontSize: this.defaultFontSize,
    })
  }

  public setMarkdown(markdown: string): void {
    this.applyContentSilently(markdown, 'markdown')
    this.history.push(this.surface.innerHTML, null, true)
    this.syncEmptyClass()
    this.syncHiddenInput()
    this.syncToolbarState()
  }

  public getJson(): WysiwygDocument {
    return htmlToJson(this.surface)
  }

  public setJson(doc: WysiwygDocument): void {
    this.setHtml(jsonToHtml(doc))
  }

  public getValue(format: ContentFormat = this.format): string {
    if (format === 'markdown') return this.getMarkdown()
    if (format === 'json') return JSON.stringify(this.getJson())
    return this.getHtml()
  }

  public setValue(value: string, format: ContentFormat = this.format): void {
    this.applyContentSilently(value, format)
    this.history.push(this.surface.innerHTML, null, true)
    this.syncEmptyClass()
    this.syncHiddenInput()
    this.syncToolbarState()
  }

  public getText(): string {
    const blocks = Array.from(this.surface.children)
    if (blocks.length === 0) {
      return (this.surface.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '')
    }
    return blocks
      .map(el => (el.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, ''))
      .join('\n')
  }

  public isEmpty(): boolean {
    return isEmptyHtml(this.surface.innerHTML)
  }

  public getStats(): WysiwygStats {
    return computeStats(this.getText())
  }

  public getFormatState(): SelectionFormatState {
    const live = getSelectionRange(this.surface)
    const active = live ?? (isRangeInSurface(this.savedRange, this.surface) ? this.savedRange : null)
    return readSelectionFormatState(this.surface, active, {
      defaultFontSize: this.defaultFontSize,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
    })
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  public exec(command: string, value?: unknown): boolean {
    if (this.readOnly || this.disabled) return false

    const custom = this.customCommands.get(command)
    if (custom) {
      custom(this, value)
      return true
    }

    switch (command) {
      case 'bold': return this.toggleBold()
      case 'italic': return this.toggleItalic()
      case 'underline': return this.toggleUnderline()
      case 'strike': return this.toggleStrike()
      case 'code': return this.toggleCode()
      case 'fontSize': return typeof value === 'number' ? this.setFontSize(value) : false
      case 'stepFontSize': return value === -1 || value === 1 ? this.stepFontSize(value) : false
      case 'block': return typeof value === 'string' ? this.setBlock(value as BlockType) : false
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'p':
      case 'blockquote':
      case 'pre':
        return this.setBlock(command)
      case 'bulletList': return this.toggleList('ul')
      case 'orderedList': return this.toggleList('ol')
      case 'taskList': return this.toggleList('task')
      case 'align': return typeof value === 'string' ? this.setAlign(value as TextAlign) : false
      case 'link': return typeof value === 'string' ? this.setLink(value) : false
      case 'unlink': return this.removeLink()
      case 'color': return this.setColor(typeof value === 'string' ? value : null)
      case 'highlight': return this.setHighlight(typeof value === 'string' ? value : null)
      case 'callout': return this.insertCallout((value as CalloutType) || 'NOTE')
      case 'codeBlock': return this.insertCodeBlock(typeof value === 'string' ? value : undefined)
      case 'hr': return this.insertHr()
      case 'table': return this.insertTable()
      case 'clearFormat': return this.clearFormatting()
      case 'undo': return this.undo()
      case 'redo': return this.redo()
      default: return false
    }
  }

  private runMarkCommand(mark: InlineMark): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changedContent = toggleMark(this.surface, range, mark)
    this.captureSelection()
    if (changedContent) {
      this.commitChange(true)
    }
    else {
      this.syncEmptyClass()
      this.syncToolbarState()
    }
    return true
  }

  public toggleBold(): boolean {
    return this.runMarkCommand('bold')
  }

  public toggleItalic(): boolean {
    return this.runMarkCommand('italic')
  }

  public toggleUnderline(): boolean {
    return this.runMarkCommand('underline')
  }

  public toggleStrike(): boolean {
    return this.runMarkCommand('strike')
  }

  public toggleCode(): boolean {
    return this.runMarkCommand('code')
  }

  public setFontSize(size: number): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changedContent = applyFontSize(this.surface, range, size, this.defaultFontSize, this.inlineStyles)
    this.captureSelection()
    if (changedContent) {
      this.commitChange(true)
    }
    else {
      this.syncEmptyClass()
      this.syncToolbarState()
    }
    return true
  }

  public stepFontSize(delta: -1 | 1): boolean {
    const state = this.getFormatState()
    const idx = this.fontSizes.indexOf(state.fontSizeStepBase)
    const fallbackIdx = idx === -1 ? this.fontSizes.indexOf(this.defaultFontSize) : idx
    const nextIdx = Math.max(0, Math.min(this.fontSizes.length - 1, fallbackIdx + delta))
    const nextSize = this.fontSizes[nextIdx]
    return typeof nextSize === 'number' ? this.setFontSize(nextSize) : false
  }

  public setBlock(block: BlockType, calloutType: CalloutType = 'NOTE'): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = setBlockType(this.surface, range, block, calloutType)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public toggleList(type: ListType): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = toggleListDom(this.surface, range, type)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public setAlign(align: TextAlign): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = setAlignment(this.surface, range, align)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public setLink(href: string, targetBlank: boolean = false): boolean {
    if (this.readOnly || this.disabled) return false
    const clean = normalizeUrl(href)
    if (!clean) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = applyLink(this.surface, range, clean, targetBlank)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public removeLink(): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = removeLinkDom(this.surface, range)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public setColor(color: string | null): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = applyColor(this.surface, range, color)
    this.captureSelection()
    if (changed) this.commitChange(true)
    else this.syncToolbarState()
    return true
  }

  public setHighlight(color: string | null): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = applyHighlight(this.surface, range, color)
    this.captureSelection()
    if (changed) this.commitChange(true)
    else this.syncToolbarState()
    return true
  }

  public insertCallout(type: CalloutType = 'NOTE'): boolean {
    return this.setBlock('callout', type)
  }

  public insertCodeBlock(language?: string): boolean {
    if (this.readOnly || this.disabled) return false
    const changed = this.setBlock('pre')
    if (changed && language) {
      const range = getSelectionRange(this.surface)
      const pre = findAncestorTag(range?.startContainer ?? null, this.surface, 'PRE')
      if (pre) {
        pre.setAttribute('data-language', language)
        const code = pre.querySelector('code')
        if (code) code.className = `language-${language}`
      }
    }
    return changed
  }

  public insertHr(): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = insertHorizontalRule(this.surface, range)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public insertTable(rows: number = 3, cols: number = 3): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = insertTableDom(this.surface, range, rows, cols)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public tableAction(action: TableAction): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = performTableAction(this.surface, range, action)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public clearFormatting(): boolean {
    if (this.readOnly || this.disabled) return false
    const range = this.ensureActiveRange()
    if (!range) return false
    const changed = clearFormattingDom(this.surface, range)
    this.captureSelection()
    if (changed) this.commitChange(true)
    return changed
  }

  public undo(): boolean {
    if (this.readOnly || this.disabled) return false
    const entry = this.history.undo()
    if (!entry) return false
    this.suppressingChange = true
    try {
      this.surface.innerHTML = entry.html
      restoreBookmark(this.surface, entry.bookmark)
      this.captureSelection()
    }
    finally {
      this.suppressingChange = false
    }
    this.syncEmptyClass()
    this.syncHiddenInput()
    this.syncToolbarState()
    this.emitChange()
    return true
  }

  public redo(): boolean {
    if (this.readOnly || this.disabled) return false
    const entry = this.history.redo()
    if (!entry) return false
    this.suppressingChange = true
    try {
      this.surface.innerHTML = entry.html
      restoreBookmark(this.surface, entry.bookmark)
      this.captureSelection()
    }
    finally {
      this.suppressingChange = false
    }
    this.syncEmptyClass()
    this.syncHiddenInput()
    this.syncToolbarState()
    this.emitChange()
    return true
  }

  // -------------------------------------------------------------------------
  // State / Lifecycle
  // -------------------------------------------------------------------------

  public setReadOnly(readOnly: boolean): void {
    this.readOnly = readOnly
    this.updateEditableAttributes()
    this.toolbar?.setReadOnly(readOnly)
  }

  public setDisabled(disabled: boolean): void {
    this.disabled = disabled
    this.updateEditableAttributes()
    if (this.hiddenInput) this.hiddenInput.disabled = disabled
    this.toolbar?.setDisabled(disabled)
  }

  public focus(): void {
    if (this.disabled) return
    this.surface.focus()
    if (!getSelectionRange(this.surface)) {
      if (isRangeInSurface(this.savedRange, this.surface)) {
        setSelectionRange(this.surface, this.savedRange.cloneRange())
      }
      else {
        const block = ensureSurfaceBlock(this.surface)
        const r = this.surface.ownerDocument.createRange()
        r.selectNodeContents(block)
        r.collapse(false)
        setSelectionRange(this.surface, r)
      }
      this.captureSelection()
    }
    this.syncToolbarState()
  }

  public blur(): void {
    this.surface.blur()
  }

  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true

    const doc = this.root.ownerDocument
    doc.removeEventListener('selectionchange', this.onDocSelectionChange)
    this.surface.removeEventListener('input', this.onSurfaceInput)
    this.surface.removeEventListener('beforeinput', this.onSurfaceBeforeInput as EventListener)
    this.surface.removeEventListener('keydown', this.onSurfaceKeyDown)
    this.surface.removeEventListener('keyup', this.onSurfaceKeyUp)
    this.surface.removeEventListener('mouseup', this.onSurfaceMouseUp)
    this.surface.removeEventListener('paste', this.onSurfacePaste)
    this.surface.removeEventListener('focus', this.onSurfaceFocus)
    this.surface.removeEventListener('blur', this.onSurfaceBlur)
    this.surface.removeEventListener('click', this.onSurfaceClick)
    this.surface.removeEventListener('change', this.onSurfaceChange)

    for (const ext of this.extensions) ext.onDestroy?.(this)
    this.toolbar?.destroy()
    this.slashMenu?.destroy()
    this.triggerMenu?.destroy()
    this.plusMenu?.destroy()
    this.hiddenInput?.remove()
    this.surface.remove()
    this.root.classList.remove('wysiwyg-root', `wysiwyg-mode-${this.mode}`, 'is-focused', 'is-disabled', 'is-readonly')
    this.root.removeAttribute('data-wysiwyg-editor')
    this.root.removeAttribute('data-wysiwyg-mode')
  }

  // -------------------------------------------------------------------------
  // Internal Helpers & Event Handlers
  // -------------------------------------------------------------------------

  private applyContentSilently(value: string, format: ContentFormat): void {
    this.suppressingChange = true
    try {
      let html = ''
      if (value) {
        if (format === 'markdown') {
          html = fromMarkdown(value, {
            fontSizes: this.markdownFontSizes,
            defaultFontSize: this.defaultFontSize,
            inlineStyles: this.inlineStyles,
          })
        }
        else if (format === 'json') {
          try {
            html = jsonToHtml(JSON.parse(value) as WysiwygDocument)
          }
          catch {
            html = ''
          }
        }
        else {
          html = sanitizeHtml(value)
        }
      }
      this.surface.innerHTML = html || '<p><br></p>'
      this.savedRange = null
    }
    finally {
      this.suppressingChange = false
    }
  }

  private updateEditableAttributes(): void {
    const editable = !this.readOnly && !this.disabled
    this.surface.setAttribute('contenteditable', String(editable))
    this.surface.setAttribute('aria-readonly', String(this.readOnly))
    this.surface.setAttribute('aria-disabled', String(this.disabled))
    this.surface.tabIndex = this.disabled ? -1 : 0
    this.root.classList.toggle('is-readonly', this.readOnly)
    this.root.classList.toggle('is-disabled', this.disabled)
  }

  private syncEmptyClass(): void {
    this.surface.classList.toggle('is-empty', this.isEmpty())
  }

  private syncHiddenInput(): void {
    if (this.hiddenInput) {
      this.hiddenInput.value = this.getValue(this.format)
    }
  }

  private captureSelection(): void {
    const range = getSelectionRange(this.surface)
    if (range) this.savedRange = range.cloneRange()
  }

  private ensureActiveRange(): Range | null {
    const doc = this.surface.ownerDocument
    const live = getSelectionRange(this.surface)
    if (live) {
      if (doc.activeElement !== this.surface) {
        const keep = live.cloneRange()
        this.surface.focus()
        setSelectionRange(this.surface, keep)
      }
      return getSelectionRange(this.surface) ?? live
    }

    this.surface.focus()
    if (isRangeInSurface(this.savedRange, this.surface)) {
      const restored = this.savedRange.cloneRange()
      setSelectionRange(this.surface, restored)
      return restored
    }

    const block = ensureSurfaceBlock(this.surface)
    const end = doc.createRange()
    end.selectNodeContents(block)
    end.collapse(false)
    setSelectionRange(this.surface, end)
    return end
  }

  private cleanTypedZeroWidthAnchors(): void {
    const range = getSelectionRange(this.surface)
    if (!range || range.startContainer.nodeType !== 3) return
    const textNode = range.startContainer as Text
    if (!textNode.data.includes(ZERO_WIDTH_ANCHOR) || textNode.data === ZERO_WIDTH_ANCHOR) return

    const origOffset = range.startOffset
    const beforeCaret = textNode.data.slice(0, origOffset)
    const removedBefore = (beforeCaret.match(/\u200B/g) || []).length
    textNode.data = textNode.data.replaceAll(ZERO_WIDTH_ANCHOR, '')
    const nextOffset = Math.max(0, Math.min(textNode.data.length, origOffset - removedBefore))
    const next = this.surface.ownerDocument.createRange()
    next.setStart(textNode, nextOffset)
    next.collapse(true)
    setSelectionRange(this.surface, next)
  }

  private commitChange(forceHistory: boolean): void {
    if (this.suppressingChange) return
    const range = getSelectionRange(this.surface)
    const bookmark = createBookmark(this.surface, range)
    this.history.push(this.surface.innerHTML, bookmark, forceHistory)
    this.syncEmptyClass()
    this.syncHiddenInput()
    this.syncToolbarState()
    this.emitChange()
  }

  private emitChange(): void {
    const html = this.getHtml()
    const markdown = this.getMarkdown()
    const json = this.getJson()
    const text = this.getText()
    const isEmpty = isEmptyHtml(html)
    const stats = computeStats(text)

    const payload: WysiwygChangePayload = { html, markdown, json, text, isEmpty, stats }
    this.options.onChange?.(payload)
    this.root.dispatchEvent(new CustomEvent<WysiwygChangePayload>('wysiwyg:change', {
      bubbles: true,
      detail: payload,
    }))
  }

  private syncToolbarState(): void {
    const state = this.getFormatState()
    this.toolbar?.syncState(state)
    this.plusMenu?.sync()
    this.options.onSelectionChange?.(state)
    for (const ext of this.extensions) ext.onSelectionChange?.(state, this)
  }

  private handleSelectionChange(): void {
    if (this.destroyed) return
    this.captureSelection()
    this.syncToolbarState()
  }

  private handleBeforeInput(event: InputEvent): void {
    if (!this.maxLength) return
    const type = event.inputType || ''
    if (!type.startsWith('insert')) return
    const incoming = event.data || ''
    if (!incoming) return
    const selLen = getSelectionRange(this.surface)?.toString().length ?? 0
    const nextLen = this.getText().length - selLen + incoming.length
    if (nextLen > this.maxLength) {
      event.preventDefault()
    }
  }

  private handleInput(): void {
    if (this.suppressingChange) return
    this.cleanTypedZeroWidthAnchors()
    if (this.markdownShortcutsEnabled) {
      handleMarkdownShortcut(this, 'input')
    }
    this.slashMenu?.check()
    this.triggerMenu?.check()
    for (const ext of this.extensions) ext.onInput?.(this)
    this.commitChange(false)
  }

  private handleSurfaceCheckbox(event: Event): void {
    const target = event.target as HTMLElement | null
    if (target && target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox') {
      const li = target.closest('li')
      if (li) {
        const checked = (target as HTMLInputElement).checked
        li.setAttribute('data-checked', String(checked))
        if (checked) target.setAttribute('checked', '')
        else target.removeAttribute('checked')
        this.commitChange(true)
      }
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.readOnly || this.disabled) return

    if (this.slashMenu?.handleKeyDown(event)) return
    if (this.triggerMenu?.handleKeyDown(event)) return

    for (const ext of this.extensions) {
      if (ext.onKeyDown?.(event, this) === true) return
    }

    const mod = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()

    if (mod && key === 'z') {
      event.preventDefault()
      if (event.shiftKey) this.redo()
      else this.undo()
      return
    }
    if (mod && key === 'y') {
      event.preventDefault()
      this.redo()
      return
    }
    if (mod && key === 'b') {
      event.preventDefault()
      this.toggleBold()
      return
    }
    if (mod && key === 'i') {
      event.preventDefault()
      this.toggleItalic()
      return
    }
    if (mod && key === 'u') {
      event.preventDefault()
      this.toggleUnderline()
      return
    }
    if (mod && event.shiftKey && key === 'x') {
      event.preventDefault()
      this.toggleStrike()
      return
    }
    if (mod && key === 'e') {
      event.preventDefault()
      this.toggleCode()
      return
    }
    if (mod && key === 'k') {
      event.preventDefault()
      this.toolbar?.toggleLinkPopover()
      return
    }

    if (event.key === ' ' && this.markdownShortcutsEnabled) {
      if (handleMarkdownShortcut(this, 'space')) {
        event.preventDefault()
        this.commitChange(true)
        return
      }
    }

    if (event.key === 'Enter') {
      if (!event.shiftKey && this.markdownShortcutsEnabled && handleMarkdownShortcut(this, 'enter')) {
        event.preventDefault()
        this.commitChange(true)
        return
      }
      if (this.handleEnterKey(event)) return
    }

    if (event.key === 'Tab') {
      if (this.handleTabKey(event)) return
    }
  }

  private handleEnterKey(event: KeyboardEvent): boolean {
    const range = getSelectionRange(this.surface)
    if (!range) return false
    const doc = this.surface.ownerDocument

    if (event.shiftKey) {
      event.preventDefault()
      range.deleteContents()
      const br = doc.createElement('br')
      range.insertNode(br)
      const next = doc.createRange()
      next.setStartAfter(br)
      next.collapse(true)
      setSelectionRange(this.surface, next)
      this.commitChange(true)
      return true
    }

    const pre = findAncestorTag(range.startContainer, this.surface, 'PRE')
    if (pre) {
      event.preventDefault()
      range.deleteContents()
      const nl = doc.createTextNode('\n')
      range.insertNode(nl)
      const next = doc.createRange()
      next.setStart(nl, 1)
      next.collapse(true)
      setSelectionRange(this.surface, next)
      this.commitChange(true)
      return true
    }

    const block = findBlockElement(range.startContainer, this.surface)
    const blockEmpty = block && (block.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim() === ''

    // Exit empty blockquote, callout, or list item back to a normal paragraph
    if (blockEmpty && block) {
      const li = block.tagName === 'LI' ? block : findAncestorTag(block, this.surface, 'LI')
      const list = li?.parentElement
      if (li && list && (list.tagName === 'UL' || list.tagName === 'OL')) {
        event.preventDefault()
        const p = doc.createElement('p')
        p.appendChild(doc.createElement('br'))
        if (list.children.length === 1) list.replaceWith(p)
        else {
          li.remove()
          list.after(p)
        }
        const next = doc.createRange()
        next.setStart(p, 0)
        next.collapse(true)
        setSelectionRange(this.surface, next)
        this.commitChange(true)
        return true
      }

      const bq = findAncestorTag(block, this.surface, 'BLOCKQUOTE')
      const callout = block.closest('[data-callout]') as HTMLElement | null
      const container = bq || (callout && this.surface.contains(callout) ? callout : null)
      if (container) {
        event.preventDefault()
        const p = doc.createElement('p')
        p.appendChild(doc.createElement('br'))
        if (container.children.length <= 1) container.replaceWith(p)
        else {
          block.remove()
          container.after(p)
        }
        const next = doc.createRange()
        next.setStart(p, 0)
        next.collapse(true)
        setSelectionRange(this.surface, next)
        this.commitChange(true)
        return true
      }
    }

    return false
  }

  private handleTabKey(event: KeyboardEvent): boolean {
    const range = getSelectionRange(this.surface)
    if (!range) return false

    const cell = findAncestorTag(range.startContainer, this.surface, 'TD') || findAncestorTag(range.startContainer, this.surface, 'TH')
    const table = findAncestorTag(range.startContainer, this.surface, 'TABLE')
    if (cell && table) {
      event.preventDefault()
      const cells = Array.from(table.querySelectorAll('th, td'))
      const idx = cells.indexOf(cell)
      const nextIdx = event.shiftKey ? idx - 1 : idx + 1
      if (nextIdx >= 0 && nextIdx < cells.length) {
        const target = cells[nextIdx]!
        const next = this.surface.ownerDocument.createRange()
        next.selectNodeContents(target)
        setSelectionRange(this.surface, next)
        this.syncToolbarState()
      }
      else if (!event.shiftKey && nextIdx >= cells.length) {
        this.tableAction('addRowAfter')
      }
      return true
    }
    return false
  }

  private handlePaste(event: ClipboardEvent): void {
    if (this.readOnly || this.disabled) return

    for (const ext of this.extensions) {
      if (ext.onPaste?.(event, this) === true) return
    }

    const dt = event.clipboardData
    if (!dt) return

    const plain = dt.getData('text/plain') || ''
    const html = dt.getData('text/html') || ''

    event.preventDefault()
    const range = this.ensureActiveRange()
    if (!range) return

    // Smart URL paste: pasting a URL over highlighted text turns it into a link!
    if (plain && isBareUrl(plain.trim())) {
      const url = normalizeUrl(plain.trim())
      if (url) {
        if (!range.collapsed) {
          this.setLink(url, true)
          return
        }
        const a = this.surface.ownerDocument.createElement('a')
        a.href = url
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.textContent = url
        range.insertNode(a)
        const next = this.surface.ownerDocument.createRange()
        next.setStartAfter(a)
        next.collapse(true)
        setSelectionRange(this.surface, next)
        this.commitChange(true)
        return
      }
    }

    // Enforce maxLength on paste
    const selLen = range.toString().length
    const curLen = this.getText().length
    const allowed = this.maxLength ? Math.max(0, this.maxLength - (curLen - selLen)) : Number.POSITIVE_INFINITY

    if (html) {
      const cleaned = cleanPastedHtml(html)
      const temp = this.surface.ownerDocument.createElement('div')
      temp.innerHTML = cleaned
      if (allowed < Number.POSITIVE_INFINITY && (temp.textContent || '').length > allowed) {
        this.insertPlainText(range, (temp.textContent || '').slice(0, allowed))
      }
      else {
        this.insertHtmlFragment(range, temp)
      }
      this.commitChange(true)
      return
    }

    if (plain) {
      const text = allowed < Number.POSITIVE_INFINITY ? plain.slice(0, allowed) : plain
      this.insertPlainText(range, text)
      this.commitChange(true)
    }
  }

  private insertHtmlFragment(range: Range, container: HTMLElement): void {
    const doc = this.surface.ownerDocument
    range.deleteContents()
    // Remove placeholder <br> inside an empty block before inserting
    const block = findBlockElement(range.startContainer, this.surface)
    if (block && block.childNodes.length === 1 && block.firstChild?.nodeName === 'BR') {
      block.firstChild.remove()
      range.setStart(block, 0)
      range.collapse(true)
    }
    // If pasting a single <p> inline into an existing non-empty block, unwrap it
    const nodes = Array.from(container.childNodes)
    let toInsert: Node[] = nodes
    if (
      block
      && (block.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim() !== ''
      && nodes.length === 1
      && nodes[0]!.nodeType === 1
      && (nodes[0] as HTMLElement).tagName === 'P'
    ) {
      toInsert = Array.from(nodes[0]!.childNodes)
    }

    const frag = doc.createDocumentFragment()
    let lastNode: Node | null = null
    for (const n of toInsert) {
      lastNode = n
      frag.appendChild(n)
    }
    range.insertNode(frag)
    if (lastNode) {
      const next = doc.createRange()
      next.setStartAfter(lastNode)
      next.collapse(true)
      setSelectionRange(this.surface, next)
    }
  }

  private insertPlainText(range: Range, text: string): void {
    const doc = this.surface.ownerDocument
    range.deleteContents()
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    const frag = doc.createDocumentFragment()
    let lastNode: Node | null = null
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx]!
      if (idx > 0) {
        const br = doc.createElement('br')
        frag.appendChild(br)
        lastNode = br
      }
      if (line) {
        const t = doc.createTextNode(line)
        frag.appendChild(t)
        lastNode = t
      }
    }
    range.insertNode(frag)
    if (lastNode) {
      const next = doc.createRange()
      if (lastNode.nodeType === 3) next.setStart(lastNode, (lastNode as Text).data.length)
      else next.setStartAfter(lastNode)
      next.collapse(true)
      setSelectionRange(this.surface, next)
    }
  }
}

/**
 * Factory function to create a `WysiwygEditor` instance.
 */
export function createWysiwyg(options: WysiwygOptions = {}): WysiwygEditor {
  return new WysiwygEditor(options)
}
