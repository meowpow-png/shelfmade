import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

import { loadConfig } from '@/config'
import { createBookSandbox } from '../book-sandbox'

test('loadConfig reuses the cached result when no dependency has changed', async () => {
  const sandbox = createBookSandbox()

  try {
    const first = await loadConfig(sandbox.root)
    const second = await loadConfig(sandbox.root)

    expect(second).toBe(first)
  } finally {
    sandbox.cleanup()
  }
})

test('loadConfig rebuilds once the config file itself changes', async () => {
  const sandbox = createBookSandbox()

  try {
    const first = await loadConfig(sandbox.root)

    writeFileSync(
      join(sandbox.root, 'shelfmade.config.ts'),
      "import { defineConfig } from 'shelfmade'\n\nexport default defineConfig({ lang: 'en', titlePrefix: 'Changed' })\n",
    )

    const second = await loadConfig(sandbox.root)

    expect(second).not.toBe(first)
    expect(second.config.titlePrefix).toBe('Changed')
  } finally {
    sandbox.cleanup()
  }
})

test('a component CSS import does not crash the dependency snapshot, and is not tracked for invalidation', async () => {
  const sandbox = createBookSandbox()

  try {
    mkdirSync(join(sandbox.root, 'components'), { recursive: true })
    const cssPath = join(sandbox.root, 'components', 'widget.css')
    writeFileSync(cssPath, '.widget { color: red; }\n')
    // noinspection HtmlUnknownAttribute
    writeFileSync(
      join(sandbox.root, 'components', 'Widget.tsx'),
      'import \'./widget.css\'\n\nexport function Widget() {\n  return <div className="widget" />\n}\n',
    )
    writeFileSync(
      join(sandbox.root, 'shelfmade.config.ts'),
      "import { defineConfig } from 'shelfmade'\nimport { Widget } from './components/Widget'\n\nexport default defineConfig({ components: { Widget } })\n",
    )

    const first = await loadConfig(sandbox.root)

    expect(first.css).toEqual([cssPath])
    expect(first.dependencies.some((dependency) => dependency.includes('shelfmade-css:'))).toBe(
      false,
    )

    // Only the CSS file changes; the cached JS result (and its dependency snapshot) must survive untouched
    const future = new Date(Date.now() + 10_000)
    utimesSync(cssPath, future, future)

    const second = await loadConfig(sandbox.root)

    expect(second).toBe(first)
  } finally {
    sandbox.cleanup()
  }
})
