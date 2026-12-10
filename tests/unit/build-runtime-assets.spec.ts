import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

import { renderBooks } from '@/engine/render'
import { createBookSandbox } from '../book-sandbox'

// Read straight from source so a regression reverting RUNTIME_DIR to dist/ still fails this
const REAL_TOKENS_CSS = resolve(__dirname, '../../src/runtime/tokens.css')

// dist/ is gitignored, so poisoning this file is a safe way to force a divergence from src/
const DIST_TOKENS_CSS = resolve(__dirname, '../../dist/runtime/tokens.css')

test('a static build copies real src/runtime content into shelfmade/, not a stale dist copy', () => {
  const sandbox = createBookSandbox()
  const hadDistCopy = existsSync(DIST_TOKENS_CSS)
  const originalDistContent = hadDistCopy ? readFileSync(DIST_TOKENS_CSS, 'utf-8') : undefined

  try {
    mkdirSync(resolve(DIST_TOKENS_CSS, '..'), { recursive: true })
    writeFileSync(DIST_TOKENS_CSS, '/* stale dist/runtime poison - should never be served */')

    const outDir = join(sandbox.root, 'dist')
    renderBooks([], outDir)

    const built = readFileSync(join(outDir, 'shelfmade', 'tokens.css'), 'utf-8')
    expect(built).toBe(readFileSync(REAL_TOKENS_CSS, 'utf-8'))
  } finally {
    if (hadDistCopy) writeFileSync(DIST_TOKENS_CSS, originalDistContent!)
    else rmSync(DIST_TOKENS_CSS, { force: true })
    sandbox.cleanup()
  }
})
