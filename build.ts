import { cp, rm } from 'node:fs/promises'
import { dts } from 'bun-plugin-dtsx'

async function build(): Promise<void> {
  await rm('dist', { recursive: true, force: true })

  // Build all distinct entrypoints together with code-splitting and
  // minification so shared editor modules emit once rather than duplicating
  // across root, `./stx`, `./article`, and `./markdown` imports (#1896).
  const esm = await Bun.build({
    entrypoints: ['src/index.ts', 'src/wysiwyg/index.ts', 'src/medium/index.ts', 'src/stx/index.ts', 'src/article/index.ts', 'src/markdown.ts'],
    target: 'browser',
    outdir: './dist',
    splitting: true,
    minify: true,
    plugins: [dts()],
  })
  if (!esm.success) {
    console.error(esm.logs)
    process.exit(1)
  }

  // Build minified browser global bundle
  const umd = await Bun.build({
    entrypoints: ['src/browser.ts'],
    target: 'browser',
    outdir: './dist',
    naming: 'medium-editor.umd.js',
    minify: true,
  })
  if (!umd.success) {
    console.error(umd.logs)
    process.exit(1)
  }

  // Copy stylesheets so `ts-medium-editor/css/*` imports resolve.
  await cp('src/css', 'dist/css', { recursive: true })
}

build()
