import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, test } from './test'

// Read straight from source so a regression reverting RUNTIME_DIR to dist/ still fails this.
const REAL_TOKENS_CSS = resolve(__dirname, '../../../src/runtime/tokens.css')

test(
  'the dev server serves runtime CSS straight from src/runtime, not a stale dist copy',
  { tag: '@no-browser' },
  async ({ editorBaseURL, request }) => {
    const response = await request.get(`${editorBaseURL}/shelfmade/tokens.css`)

    expect(response.status()).toBe(200)
    expect(await response.text()).toBe(readFileSync(REAL_TOKENS_CSS, 'utf-8'))
  },
)
