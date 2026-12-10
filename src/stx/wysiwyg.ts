/**
 * STX Integration & Controlled `<textarea>` Binding for `WysiwygEditor`.
 *
 * @module ts-medium-editor/stx
 */

import type { ContentFormat, WysiwygChangePayload, WysiwygEditorInstance, WysiwygOptions } from '../wysiwyg/types'
import { WysiwygEditor } from '../wysiwyg/editor'

export interface MountWysiwygOptions extends Omit<WysiwygOptions, 'element' | 'onChange'> {
  /** Host element to mount into. Optional when `textarea` is provided (a sibling container is created). */
  element?: HTMLElement
  /** Optional `<textarea>` to transparently upgrade into a controlled WYSIWYG input. */
  textarea?: HTMLTextAreaElement
  /** Optional `localStorage` key for debounced draft persistence. Pass `false` or omit to disable. */
  storageKey?: string | false
  /** Debounce window in ms for `localStorage` draft writes. Default `500`. */
  saveDebounceMs?: number
  /** Custom event dispatched on the host / textarea on every change. Pass `false` to disable. Default `'wysiwyg:change'`. */
  changeEvent?: string | false
  /** Custom event listened on `textarea` / `element` for programmatic model updates (`detail: string`). Default `'wysiwyg:set-value'`. */
  modelEvent?: string | false
  /** Called whenever editor content changes (and once on mount if a draft was restored). */
  onChange?: (payload: WysiwygChangePayload) => void
}

export interface MountedWysiwyg {
  readonly editor: WysiwygEditorInstance
  setValue: (value: string, format?: ContentFormat) => void
  getValue: (format?: ContentFormat) => string
  clearDraft: () => void
  teardown: () => void
}

function getStorage(doc: Document): Storage | null {
  try {
    return doc.defaultView?.localStorage ?? (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null)
  }
  catch {
    return null
  }
}

function readDraft(storage: Storage | null, key: string): string {
  try {
    return storage?.getItem(key) || ''
  }
  catch {
    return ''
  }
}

function writeDraft(storage: Storage | null, key: string, value: string, isEmpty: boolean): void {
  try {
    if (!storage) return
    if (isEmpty || !value.trim()) storage.removeItem(key)
    else storage.setItem(key, value)
  }
  catch {
    // Storage unavailable (private mode / quota)
  }
}

function removeDraft(storage: Storage | null, key: string): void {
  try {
    storage?.removeItem(key)
  }
  catch {}
}

/**
 * Mount a `WysiwygEditor` onto a DOM host or transparently upgrade a `<textarea>`
 * into a controlled rich-text form input.
 */
export function mountWysiwyg(options: MountWysiwygOptions): MountedWysiwyg {
  const {
    element,
    textarea,
    storageKey,
    saveDebounceMs = 500,
    changeEvent = 'wysiwyg:change',
    modelEvent = 'wysiwyg:set-value',
    onChange,
    ...editorOpts
  } = options

  if (!element && !textarea) {
    throw new Error('ts-medium-editor/stx: mountWysiwyg requires either `element` or `textarea`')
  }

  const format: ContentFormat = editorOpts.format ?? (textarea ? 'markdown' : 'html')
  const doc = (element || textarea)!.ownerDocument
  const storage = getStorage(doc)
  let createdHost = false
  let host: HTMLElement

  if (element) {
    host = element
  }
  else {
    host = doc.createElement('div')
    host.className = 'wysiwyg-textarea-host'
    textarea!.after(host)
    createdHost = true
  }

  const prevTextareaHidden = textarea ? textarea.hidden : false
  const hadFocus = textarea ? doc.activeElement === textarea : false

  if (textarea) {
    textarea.hidden = true
  }

  const restoredDraft = storageKey ? readDraft(storage, storageKey) : ''
  const initialValue = restoredDraft || editorOpts.value || editorOpts.defaultValue || textarea?.value || ''

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let applyingExternal = false

  const syncToTextarea = (payload: WysiwygChangePayload): void => {
    if (!textarea || applyingExternal || textarea.readOnly) return
    const nextValue = format === 'markdown'
      ? payload.markdown
      : (format === 'json' ? JSON.stringify(payload.json) : payload.html)
    if (textarea.value !== nextValue) {
      textarea.value = nextValue
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      textarea.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  const editor = new WysiwygEditor({
    ...editorOpts,
    element: host,
    format,
    value: initialValue,
    placeholder: editorOpts.placeholder ?? textarea?.getAttribute('placeholder') ?? undefined,
    ariaLabel: editorOpts.ariaLabel ?? textarea?.getAttribute('aria-label') ?? undefined,
    readOnly: editorOpts.readOnly ?? textarea?.readOnly ?? false,
    disabled: editorOpts.disabled ?? textarea?.disabled ?? false,
    onChange(payload) {
      if (applyingExternal) return
      syncToTextarea(payload)

      if (storageKey) {
        if (saveTimer) clearTimeout(saveTimer)
        const serialized = format === 'markdown'
          ? payload.markdown
          : (format === 'json' ? JSON.stringify(payload.json) : payload.html)
        saveTimer = setTimeout(() => writeDraft(storage, storageKey, serialized, payload.isEmpty), saveDebounceMs)
      }

      if (changeEvent && changeEvent !== 'wysiwyg:change') {
        host.dispatchEvent(new CustomEvent(changeEvent, { bubbles: true, detail: payload }))
      }
      if (textarea && changeEvent !== false) {
        textarea.dispatchEvent(new CustomEvent(changeEvent, { bubbles: true, detail: payload }))
      }

      onChange?.(payload)
    },
  })

  let attrObserver: MutationObserver | null = null
  const ObserverCtor = doc.defaultView?.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined)
  if (textarea && ObserverCtor) {
    attrObserver = new ObserverCtor(() => {
      editor.setReadOnly(textarea.readOnly)
      editor.setDisabled(textarea.disabled)
    })
    attrObserver.observe(textarea, { attributes: true, attributeFilter: ['readonly', 'disabled'] })
  }

  const setValue = (value: string, targetFormat: ContentFormat = format): void => {
    applyingExternal = true
    try {
      editor.setValue(value, targetFormat)
      if (textarea) textarea.value = editor.getValue(format)
    }
    finally {
      applyingExternal = false
    }
  }

  const onModelEvent = (event: Event): void => {
    const detail: unknown = (event as CustomEvent).detail
    if (typeof detail === 'string') setValue(detail)
  }

  const eventTarget = textarea || host
  if (modelEvent !== false) {
    eventTarget.addEventListener(modelEvent, onModelEvent)
  }

  if (hadFocus) editor.focus()

  if (restoredDraft) {
    const payload: WysiwygChangePayload = {
      html: editor.getHtml(),
      markdown: editor.getMarkdown(),
      json: editor.getJson(),
      text: editor.getText(),
      isEmpty: editor.isEmpty(),
      stats: editor.getStats(),
    }
    syncToTextarea(payload)
    onChange?.(payload)
  }

  const teardown = (): void => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    attrObserver?.disconnect()
    if (modelEvent !== false) {
      eventTarget.removeEventListener(modelEvent, onModelEvent)
    }
    editor.destroy()
    if (createdHost) host.remove()
    if (textarea) {
      textarea.hidden = prevTextareaHidden
    }
  }

  return {
    editor,
    setValue,
    getValue: (fmt: ContentFormat = format) => editor.getValue(fmt),
    clearDraft: () => {
      if (storageKey) removeDraft(storage, storageKey)
    },
    teardown,
  }
}
