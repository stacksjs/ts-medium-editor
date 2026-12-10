/**
 * HTML to Markdown serialization.
 *
 * The editor produces HTML, but a great many consumers store Markdown: static
 * site generators, newsletters, git-backed publishing, anything that wants the
 * source to survive the editor it was written in. `markdownShortcuts` already
 * lets a writer *type* Markdown; this is the other half, letting the host read
 * Markdown back out.
 *
 * Deliberately narrow. It covers the constructs this editor can produce, and
 * nothing else. A general HTML-to-Markdown converter has to guess at arbitrary
 * markup, and guessing is how you get a document that round-trips into
 * something subtly different every time it is saved.
 *
 * @module ts-medium-editor/markdown
 */

export interface ToMarkdownOptions {
  /**
   * Bullet used for unordered list items. Default `-`.
   *
   * Configurable because linters disagree: `-` is the common default, but a
   * project pinned to `*` would otherwise be reformatted on every save.
   */
  bullet?: '-' | '*' | '+'

  /**
   * Emphasis delimiter for `<em>`. Default `_`.
   *
   * `*` collides with the bullet character at the start of a line, which some
   * parsers resolve as a list item. `_` avoids the ambiguity entirely.
   */
  emphasis?: '_' | '*'
}

/**
 * Stands in for a hard break's two trailing spaces until the final trim pass
 * has run. A character no writer can type, so it cannot collide with content.
 */
const HARD_BREAK = String.fromCharCode(0)

/** Characters that would otherwise be read as Markdown syntax. */
function escapeText(value: string): string {
  return value
    // Backslash first, or the escapes added below get escaped in turn.
    .replace(/\\/g, '\\\\')
    .replace(/([*_`[\]])/g, '\\$1')
    // Only at the start of a line, where they actually mean something.
    .replace(/^(\s*)([#>])/gm, '$1\\$2')
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ')
}

function isBoundarySpace(ch: string): boolean {
  return ch === HARD_BREAK || /\s/.test(ch)
}

/**
 * Wrap `text` in inline emphasis delimiters (`**` or `_`), moving any leading
 * or trailing whitespace (and hard-break sentinels) outside the markers so
 * `<b>word&nbsp;</b>next` becomes valid CommonMark `**word** next` rather than
 * literal `**word **next`.
 */
function wrapEmphasis(text: string, delimiter: string): string {
  let start = 0
  let end = text.length
  while (start < end && isBoundarySpace(text[start])) start++
  while (end > start && isBoundarySpace(text[end - 1])) end--
  // Empty emphasis marks would render as literal asterisks/underscores.
  if (start === end) return text
  return `${text.slice(0, start)}${delimiter}${text.slice(start, end)}${delimiter}${text.slice(end)}`
}

function inlineStyleFormatting(element: HTMLElement): { bold: 'on' | 'off' | null, italic: 'on' | 'off' | null } {
  const style = element.getAttribute('style')
  if (!style) return { bold: null, italic: null }

  let bold: 'on' | 'off' | null = null
  const weightMatch = /font-weight\s*:\s*([^;]+)/i.exec(style)
  if (weightMatch) {
    const weight = weightMatch[1]!.trim().toLowerCase()
    if (weight === 'normal' || weight === 'lighter') bold = 'off'
    else if (weight === 'bold' || weight === 'bolder') bold = 'on'
    else {
      const numeric = Number.parseInt(weight, 10)
      if (!Number.isNaN(numeric)) bold = numeric >= 600 ? 'on' : 'off'
    }
  }

  let italic: 'on' | 'off' | null = null
  const styleMatch = /font-style\s*:\s*([^;]+)/i.exec(style)
  if (styleMatch) {
    const fontStyle = styleMatch[1]!.trim().toLowerCase()
    if (fontStyle === 'normal') italic = 'off'
    else if (fontStyle === 'italic' || fontStyle === 'oblique') italic = 'on'
  }

  return { bold, italic }
}

/**
 * Whether rendered output carries no actual content.
 *
 * Hard-break sentinels count as blank: a `<p><br></p>` is what a browser
 * leaves in a cleared field, and treating its break as content would emit a
 * paragraph made of nothing but a line break.
 */
function isBlank(value: string): boolean {
  return !value.split(HARD_BREAK).join('').trim()
}

/**
 * Convert an HTML string, or a DOM element's contents, to Markdown.
 *
 * Returns an empty string for empty input, including the `<p><br></p>` that
 * contenteditable leaves behind when a writer clears the field, so a caller can
 * test the result for truthiness rather than comparing against placeholder
 * markup.
 *
 * @example
 * ```ts
 * toMarkdown('<h2>Title</h2><p>Some <strong>bold</strong> text.</p>')
 * // '## Title\n\nSome **bold** text.'
 * ```
 */
export function toMarkdown(source: string | HTMLElement, options: ToMarkdownOptions = {}): string {
  const bullet = options.bullet || '-'
  const emphasis = options.emphasis || '_'

  let root: HTMLElement
  if (typeof source === 'string') {
    // A detached container: parsing into one keeps this usable off the main
    // document and avoids any chance of the input being rendered.
    root = document.createElement('div')
    root.innerHTML = source
  }
  else {
    root = source
  }

  const renderChildren = (node: Node, listDepth: number): string =>
    Array.from(node.childNodes).map(child => render(child, listDepth)).join('')

  const render = (node: Node, listDepth: number): string => {
    if (node.nodeType === 3) return escapeText(collapseWhitespace(node.textContent || ''))
    if (node.nodeType !== 1) return ''

    const element = node as HTMLElement
    const tag = element.tagName
    const inner = () => renderChildren(element, listDepth)

    switch (tag) {
      case 'BR':
        // Two trailing spaces is the portable hard break. A bare newline is
        // read as a soft wrap by most parsers and disappears on render.
        //
        // Emitted as a sentinel because the final pass trims trailing
        // whitespace from every line, which would otherwise delete exactly the
        // two spaces that make this a break at all.
        return `${HARD_BREAK}\n`

      case 'HR':
        return '\n\n---\n\n'

      case 'STRONG':
      case 'B': {
        const inlineStyle = inlineStyleFormatting(element)
        let content = inner()
        if (inlineStyle.italic === 'on') content = wrapEmphasis(content, emphasis)
        return inlineStyle.bold === 'off' ? content : wrapEmphasis(content, '**')
      }

      case 'EM':
      case 'I': {
        const inlineStyle = inlineStyleFormatting(element)
        let content = inner()
        if (inlineStyle.italic !== 'off') content = wrapEmphasis(content, emphasis)
        if (inlineStyle.bold === 'on') content = wrapEmphasis(content, '**')
        return content
      }

      case 'SPAN': {
        const inlineStyle = inlineStyleFormatting(element)
        let content = inner()
        if (inlineStyle.italic === 'on') content = wrapEmphasis(content, emphasis)
        if (inlineStyle.bold === 'on') content = wrapEmphasis(content, '**')
        return content
      }

      case 'CODE': {
        // Inline code is not escaped: inside backticks, Markdown syntax is
        // already literal, and escaping would show the backslashes.
        const text = collapseWhitespace(element.textContent || '')
        return text ? `\`${text}\`` : ''
      }

      case 'PRE': {
        const text = (element.textContent || '').replace(/\n+$/, '')
        return text ? `\n\n\`\`\`\n${text}\n\`\`\`\n\n` : ''
      }

      case 'A': {
        const href = element.getAttribute('href') || ''
        const text = inner()
        if (!href) return text
        // Parentheses in a URL would close the link early.
        return `[${text}](${href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`
      }

      case 'IMG': {
        const src = element.getAttribute('src') || ''
        const alt = element.getAttribute('alt') || ''
        // A figure's caption travels as the image title, which is where
        // `renderArticle` reads it back from.
        const figure = element.closest('figure')
        const caption = figure?.querySelector(':scope > figcaption')?.textContent?.trim()
          || element.getAttribute('title') || ''
        // Double quotes unless the caption has them, then single quotes.
        const title = !caption ? '' : caption.includes('"') ? ` '${caption.replace(/'/g, '\u2019')}'` : ` "${caption}"`
        return src ? `![${alt}](${src}${title})` : ''
      }

      case 'FIGCAPTION':
        // Carried on the image above as its title.
        return ''

      case 'NOSCRIPT':
        // Only ever a fallback for something rendered next to it.
        return ''

      case 'IFRAME': {
        // An embed goes back to the bare link it was made from, which
        // `renderArticle` keeps on the figure; a foreign iframe keeps its src.
        const src = element.closest('figure')?.getAttribute('data-href') || element.getAttribute('src') || ''
        return src ? `\n\n${src}\n\n` : ''
      }

      case 'H1':
      case 'H2':
      case 'H3':
      case 'H4':
      case 'H5':
      case 'H6': {
        const level = Number(tag.slice(1))
        const text = inner().trim()
        return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : ''
      }

      case 'BLOCKQUOTE': {
        // Collapsed before prefixing: the block padding around each child
        // paragraph would otherwise become three empty `>` lines between them.
        const text = renderChildren(element, listDepth).replace(/\n{3,}/g, '\n\n').trim()
        if (!text) return ''
        return `\n\n${text.split('\n').map(line => `> ${line}`.trimEnd()).join('\n')}\n\n`
      }

      case 'UL':
      case 'OL': {
        const text = renderChildren(element, listDepth + 1).replace(/\n+$/, '')
        return text ? `\n\n${text}\n\n` : ''
      }

      case 'LI': {
        const parent = element.parentElement
        const ordered = parent?.tagName === 'OL'
        const index = parent ? Array.from(parent.children).indexOf(element) + 1 : 1
        const marker = ordered ? `${index}.` : bullet
        // Nested lists indent by two spaces per level, which every parser
        // accepts; four would be read as a code block by some.
        const indent = '  '.repeat(Math.max(0, listDepth - 1))
        const text = renderChildren(element, listDepth).trim()
        return text ? `${indent}${marker} ${text}\n` : ''
      }

      case 'P':
      case 'DIV':
      case 'FIGURE': {
        const rendered = inner()
        if (isBlank(rendered)) return ''
        return `\n\n${rendered.trim()}\n\n`
      }

      default:
        // Unknown tags contribute their children rather than disappearing. A
        // <span> wrapper should never cost the writer their sentence.
        return inner()
    }
  }

  return renderChildren(root, 0)
    // Collapse the block padding above into at most one blank line.
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    // A hard break at the very end has nothing left to break.
    .replace(new RegExp(`(?:${HARD_BREAK}\\n?)+$`), '')
    .trim()
    // Now that every line has been trimmed, put the remaining breaks back.
    .replace(new RegExp(HARD_BREAK, 'g'), '  ')
}

/**
 * Whether an editor's HTML is empty in the way contenteditable means it.
 *
 * A cleared field is rarely an empty string: browsers leave `<p><br></p>`,
 * `<br>`, or a stray `&nbsp;`. Consumers checking whether a draft is worth
 * saving need this rather than a truthiness test on `innerHTML`.
 */
export function isEmptyHtml(html: string): boolean {
  // Void elements that are content in their own right. Stripping tags to
  // count text would call a post containing only a photograph empty.
  if (/<(?:img|iframe|video|audio|hr)\b/i.test(html)) return false

  return !html
    .replace(/<br\s*\/?>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .trim()
}
