export type WysiwygMode = 'toolbar' | 'medium' | 'notion'

export type ContentFormat = 'markdown' | 'html' | 'json'

export type FontSize = 12 | 14 | 16 | 18 | 20 | 24 | 30 | 36

export type CalloutType = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION'

export type TextAlign = 'left' | 'center' | 'right' | 'justify'

export type InlineMark = 'bold' | 'italic' | 'underline' | 'strike' | 'code'

export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'blockquote' | 'pre' | 'callout'

export type ListType = 'ul' | 'ol' | 'task'

export type TableAction = 'addRowAfter' | 'addRowBefore' | 'deleteRow' | 'addColAfter' | 'addColBefore' | 'deleteCol' | 'deleteTable'

export interface WysiwygStats {
  characters: number
  words: number
  readingTimeMinutes: number
}

export interface WysiwygJsonMark {
  type: string
  attrs?: Record<string, string | number>
}

export interface WysiwygJsonNode {
  type: string
  attrs?: Record<string, string | number | boolean>
  text?: string
  marks?: WysiwygJsonMark[]
  content?: WysiwygJsonNode[]
}

export interface WysiwygDocument {
  type: 'doc'
  content: WysiwygJsonNode[]
}

export interface WysiwygChangePayload {
  html: string
  markdown: string
  json: WysiwygDocument
  text: string
  isEmpty: boolean
  stats: WysiwygStats
}

export interface SelectionFormatState {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  code: boolean
  block: BlockType
  calloutType: CalloutType | null
  list: ListType | null
  align: TextAlign
  link: string | null
  color: string | null
  highlight: string | null
  fontSize: number | null
  fontSizeStepBase: number
  inTable: boolean
  canUndo: boolean
  canRedo: boolean
  isCollapsed: boolean
}

export type ToolbarItemName =
  | 'undo'
  | 'redo'
  | 'heading'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'fontSize'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'code'
  | 'color'
  | 'highlight'
  | 'align'
  | 'link'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'blockquote'
  | 'callout'
  | 'codeBlock'
  | 'hr'
  | 'table'
  | 'clearFormat'
  | '|'

export interface CustomToolbarButton {
  name: string
  label: string
  icon?: string
  toggle?: boolean
  isActive?: (state: SelectionFormatState) => boolean
  action: (editor: WysiwygEditorInstance) => void
}

export interface SlashCommandItem {
  id: string
  label: string
  description?: string
  keywords?: string[]
  icon?: string
  action: (editor: WysiwygEditorInstance) => void
}

export interface TriggerItem {
  id: string
  label: string
  description?: string
  value?: string
  href?: string
}

export interface TriggerConfig {
  char: string
  minChars?: number
  maxResults?: number
  onSearch: (query: string) => TriggerItem[] | Promise<TriggerItem[]>
  onSelect?: (item: TriggerItem, editor: WysiwygEditorInstance) => void
}

export interface WysiwygExtension {
  name: string
  onInit?: (editor: WysiwygEditorInstance) => void
  onKeyDown?: (event: KeyboardEvent, editor: WysiwygEditorInstance) => boolean | void
  onInput?: (editor: WysiwygEditorInstance) => void
  onPaste?: (event: ClipboardEvent, editor: WysiwygEditorInstance) => boolean | void
  onSelectionChange?: (state: SelectionFormatState, editor: WysiwygEditorInstance) => void
  onDestroy?: (editor: WysiwygEditorInstance) => void
  commands?: Record<string, (editor: WysiwygEditorInstance, value?: unknown) => void>
  slashCommands?: SlashCommandItem[]
}

export interface WysiwygOptions {
  /** Target container element or CSS selector. */
  element?: HTMLElement | string
  /** Editor interaction mode. Default `'toolbar'`. */
  mode?: WysiwygMode
  /** Initial controlled value. */
  value?: string
  /** Initial uncontrolled value (used when `value` is omitted). */
  defaultValue?: string
  /** Content format for `value`, `defaultValue`, `getValue`, and hidden form input. Default `'html'`. */
  format?: ContentFormat
  /** Optional form field name; auto-syncs a hidden `<textarea>` for native `<form>` submission. */
  name?: string
  /** Placeholder text shown when empty. */
  placeholder?: string
  /** Read-only state (can select/copy, cannot edit). */
  readOnly?: boolean
  /** Disabled state (non-interactive, excluded from form submission). */
  disabled?: boolean
  /** Maximum plain-text character length. */
  maxLength?: number
  /** Focus the editor immediately on mount. */
  autofocus?: boolean
  /** Accessible name for the editing surface. */
  ariaLabel?: string
  /** Accessible name for the toolbar. */
  toolbarAriaLabel?: string
  /** Toolbar items or `false` to hide the toolbar. */
  toolbar?: Array<ToolbarItemName | CustomToolbarButton> | false
  /** Available font sizes in px. Default `[12, 14, 16, 18, 20, 24, 30, 36]`. */
  fontSizes?: readonly number[]
  /** Default body font size in px. Default `18`. */
  defaultFontSize?: number
  /** Round-trip `{size:N}...{/size}` in Markdown. Default `true`. */
  markdownFontSizes?: boolean
  /** Emit inline `style="font-size: ..."` on sized spans. Set `false` for strict `style-src 'self'` CSP when styling `[data-font-size]` via CSS. Default `true`. */
  inlineStyles?: boolean
  /** Enable live Markdown typing shortcuts. Default `true` in `'notion'`, `true` overall unless set `false`. */
  markdownShortcuts?: boolean
  /** Enable `/` slash commands. Default `true` in `'notion'`, `false` in `'toolbar'`/`'medium'` unless enabled. */
  slashCommands?: boolean | SlashCommandItem[]
  /** Show floating selection toolbar. Default `true` in `'medium'` and `'notion'`, `false` in `'toolbar'`. */
  floatingToolbar?: boolean
  /** Show anchor hover preview pill. Default `true` in `'medium'`, `false` otherwise. */
  anchorPreview?: boolean
  /** `@mention` / `#tag` trigger configurations. */
  triggers?: TriggerConfig[]
  /** Custom editor extensions. */
  extensions?: WysiwygExtension[]
  /** Enable browser spellcheck. Default `true`. */
  spellcheck?: boolean
  /** Maximum undo history entries. Default `100`. */
  historyLimit?: number
  /** Called whenever editor content changes. */
  onChange?: (payload: WysiwygChangePayload) => void
  /** Called when the editing surface receives focus. */
  onFocus?: (editor: WysiwygEditorInstance) => void
  /** Called when the editing surface loses focus. */
  onBlur?: (editor: WysiwygEditorInstance) => void
  /** Called whenever selection or active formatting state changes. */
  onSelectionChange?: (state: SelectionFormatState) => void
}

export interface WysiwygEditorInstance {
  readonly root: HTMLElement
  readonly surface: HTMLElement
  readonly toolbarElement: HTMLElement | null
  readonly mode: WysiwygMode
  readonly format: ContentFormat
  getValue: (format?: ContentFormat) => string
  setValue: (value: string, format?: ContentFormat) => void
  getHtml: () => string
  setHtml: (html: string) => void
  getMarkdown: () => string
  setMarkdown: (markdown: string) => void
  getJson: () => WysiwygDocument
  setJson: (doc: WysiwygDocument) => void
  getText: () => string
  isEmpty: () => boolean
  getStats: () => WysiwygStats
  getFormatState: () => SelectionFormatState
  exec: (command: string, value?: unknown) => boolean
  toggleBold: () => boolean
  toggleItalic: () => boolean
  toggleUnderline: () => boolean
  toggleStrike: () => boolean
  toggleCode: () => boolean
  setFontSize: (size: number) => boolean
  stepFontSize: (delta: -1 | 1) => boolean
  setBlock: (block: BlockType, calloutType?: CalloutType) => boolean
  toggleList: (type: ListType) => boolean
  setAlign: (align: TextAlign) => boolean
  setLink: (href: string, targetBlank?: boolean) => boolean
  removeLink: () => boolean
  setColor: (color: string | null) => boolean
  setHighlight: (color: string | null) => boolean
  insertCallout: (type?: CalloutType) => boolean
  insertCodeBlock: (language?: string) => boolean
  insertHr: () => boolean
  insertTable: (rows?: number, cols?: number) => boolean
  tableAction: (action: TableAction) => boolean
  clearFormatting: () => boolean
  undo: () => boolean
  redo: () => boolean
  setReadOnly: (readOnly: boolean) => void
  setDisabled: (disabled: boolean) => void
  focus: () => void
  blur: () => void
  destroy: () => void
}
