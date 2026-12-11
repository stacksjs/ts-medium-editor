/**
 * Medium.com Floating Selection-Bubble Preset (`mode: 'medium'` with dark
 * floating selection pill, anchor hover preview, and left-gutter `(+)` block
 * inserter) plus `MediumEditor` export.
 *
 * @module ts-medium-editor/medium
 */

import type { WysiwygOptions } from '../wysiwyg/types'
import { WysiwygEditor } from '../wysiwyg/editor'

export { MediumEditor } from '../core'
export { MediumEditor as default } from '../core'
export { WysiwygEditor } from '../wysiwyg/editor'
export type { WysiwygOptions } from '../wysiwyg/types'

/**
 * Create a `WysiwygEditor` preconfigured in Medium.com editorial mode
 * (`mode: 'medium'`: borderless serif canvas, dark floating selection bubble,
 * anchor hover preview, and left-gutter `(+)` block inserter).
 */
export function createMediumEditor(options: Omit<WysiwygOptions, 'mode'> = {}): WysiwygEditor {
  return new WysiwygEditor({
    ...options,
    mode: 'medium',
    floatingToolbar: options.floatingToolbar ?? true,
    anchorPreview: options.anchorPreview ?? true,
  })
}
