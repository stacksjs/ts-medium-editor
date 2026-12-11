import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { beforeAll, describe, expect, it } from 'bun:test'

const root = join(import.meta.dir, '..')
const distDir = join(root, 'dist')

function totalBytes(directory: string): number {
  let sum = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    sum += entry.isDirectory() ? totalBytes(full) : statSync(full).size
  }
  return sum
}

describe('bundle size (#1896)', () => {
  beforeAll(async () => {
    if (!existsSync(join(distDir, 'index.js'))) {
      const proc = Bun.spawn([process.execPath, 'build.ts'], { cwd: root, stdout: 'ignore', stderr: 'inherit' })
      expect(await proc.exited).toBe(0)
    }
  })

  it('ships a compact dist/ directory well under the old 872 KB footprint', () => {
    const bytes = totalBytes(distDir)
    expect(bytes).toBeLessThan(500 * 1024)
  })

  it('deduplicates MediumEditor when a consumer imports both root and ./stx entrypoints', async () => {
    const virtualEntry = join(root, 'dist/.consumer-entry-check.js')
    await Bun.write(
      virtualEntry,
      [
        `import { isEmptyHtml, toMarkdown } from './index.js'`,
        `import { mountMediumEditor } from './stx/index.js'`,
        `globalThis.__keep = [isEmptyHtml, toMarkdown, mountMediumEditor]`,
      ].join('\n'),
    )
    try {
      const built = await Bun.build({
        entrypoints: [virtualEntry],
        target: 'browser',
        minify: true,
      })
      expect(built.success).toBe(true)
      const code = await built.outputs[0]!.text()
      const gzipped = Bun.gzipSync(Buffer.from(code))

      // In a single copy of MediumEditor, 'data-medium-editor-element' appears 3 times (isMediumEditorElement, initElement, destroy/removeElements = <= 4).
      // Before code-splitting, two copies were bundled (>= 5 occurrences, 166 KB raw / 40.8 KB gzip).
      const markers = (code.match(/data-medium-editor-element/g) || []).length
      expect(markers).toBeLessThanOrEqual(4)
      expect(code.length).toBeLessThan(128 * 1024)
      expect(gzipped.byteLength).toBeLessThan(33 * 1024)
      expect(code).not.toContain('AutoLink check:')
      expect(code).not.toContain('Anchor handleClick called')
      expect(code).not.toContain('Valid selection found:')
    }
    finally {
      await Bun.file(virtualEntry).delete().catch(() => {})
    }
  })

  it('tree-shakes MediumEditor completely when a consumer only imports markdown helpers', async () => {
    const virtualEntry = join(root, 'dist/.markdown-only-check.js')
    await Bun.write(
      virtualEntry,
      [
        `import { isEmptyHtml, toMarkdown } from './index.js'`,
        `globalThis.__md = [isEmptyHtml, toMarkdown]`,
      ].join('\n'),
    )
    try {
      const built = await Bun.build({
        entrypoints: [virtualEntry],
        target: 'browser',
        minify: true,
      })
      expect(built.success).toBe(true)
      const code = await built.outputs[0]!.text()
      expect(code).not.toContain('data-medium-editor-element')
      expect(code).not.toContain('data-wysiwyg-editor')
      expect(code.length).toBeLessThan(8 * 1024)
    }
    finally {
      await Bun.file(virtualEntry).delete().catch(() => {})
    }
  })

  it('deduplicates WysiwygEditor when importing ./wysiwyg + ./stx mountWysiwyg (< 30 KB gzip) and excludes legacy MediumEditor', async () => {
    const virtualEntry = join(root, 'dist/.wysiwyg-stx-check.js')
    await Bun.write(
      virtualEntry,
      [
        `import { createWysiwyg, toMarkdown } from './wysiwyg/index.js'`,
        `import { mountWysiwyg } from './stx/index.js'`,
        `globalThis.__w = [createWysiwyg, toMarkdown, mountWysiwyg]`,
      ].join('\n'),
    )
    try {
      const built = await Bun.build({
        entrypoints: [virtualEntry],
        target: 'browser',
        minify: true,
      })
      expect(built.success).toBe(true)
      const code = await built.outputs[0]!.text()
      const gzipped = Bun.gzipSync(Buffer.from(code))
      expect(code).not.toContain('data-medium-editor-element')
      expect((code.match(/data-wysiwyg-editor/g) || []).length).toBeLessThanOrEqual(2)
      expect(gzipped.byteLength).toBeLessThan(30 * 1024)
    }
    finally {
      await Bun.file(virtualEntry).delete().catch(() => {})
    }
  })

  it('ships wysiwyg.css with flex gap: 0.25rem and light/dark --wysiwyg-* tokens', () => {
    const css = readFileSync(join(distDir, 'css', 'wysiwyg.css'), 'utf8')
    expect(css).toContain('--wysiwyg-bg:')
    expect(css).toContain('prefers-color-scheme: dark')
    expect(css).toContain('gap: 0.25rem;')
    expect(css).toContain('.wysiwyg-mode-medium')
  })
})
