import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

import { resolveBooks } from '@/engine/books'
import { renderBooks } from '@/engine/render'
import { loadConfig } from '@/config'
import { createBookSandbox } from '../book-sandbox'

test('a component CSS import outside the book directory is collected for build/pdf', async () => {
  const sandbox = createBookSandbox()

  try {
    mkdirSync(join(sandbox.root, 'components'), { recursive: true })
    const cssPath = join(sandbox.root, 'components', 'widget.css')
    writeFileSync(cssPath, '.widget { color: red; }\n')

    const bookDir = join(sandbox.root, 'books', 'css-test')
    mkdirSync(join(bookDir, 'content'), { recursive: true })
    // noinspection HtmlUnknownAttribute
    writeFileSync(
      join(bookDir, 'Widget.tsx'),
      'import \'../../components/widget.css\'\n\nexport function Widget() {\n  return <div className="widget" />\n}\n',
    )
    writeFileSync(
      join(bookDir, 'book.config.ts'),
      "import { defineBookConfig } from 'shelfmade'\nimport { Widget } from './Widget'\n\nexport default defineBookConfig({ components: { Widget } })\n",
    )

    const books = await resolveBooks({}, sandbox.root)
    const book = books.find((candidate) => candidate.slug === 'css-test')

    expect(book?.componentCss).toEqual([cssPath])
  } finally {
    sandbox.cleanup()
  }
})

test('component CSS from the root config and a book config are merged and deduped', async () => {
  const sandbox = createBookSandbox()

  try {
    mkdirSync(join(sandbox.root, 'components'), { recursive: true })
    const sharedCss = join(sandbox.root, 'components', 'shared.css')
    const bookOnlyCss = join(sandbox.root, 'components', 'book-only.css')
    writeFileSync(sharedCss, '.shared {}\n')
    writeFileSync(bookOnlyCss, '.book-only {}\n')
    // noinspection HtmlUnknownAttribute
    writeFileSync(
      join(sandbox.root, 'components', 'Shared.tsx'),
      'import \'./shared.css\'\n\nexport function Shared() {\n  return <div className="shared" />\n}\n',
    )

    writeFileSync(
      join(sandbox.root, 'shelfmade.config.ts'),
      "import { defineConfig } from 'shelfmade'\nimport { Shared } from './components/Shared'\n\nexport default defineConfig({ components: { Shared } })\n",
    )

    const bookDir = join(sandbox.root, 'books', 'css-test')
    mkdirSync(join(bookDir, 'content'), { recursive: true })
    // noinspection HtmlUnknownAttribute
    writeFileSync(
      join(bookDir, 'BookWidget.tsx'),
      "import '../../components/shared.css'\nimport '../../components/book-only.css'\n\nexport function BookWidget() {\n  return <div className=\"book-only\" />\n}\n",
    )
    writeFileSync(
      join(bookDir, 'book.config.ts'),
      "import { defineBookConfig } from 'shelfmade'\nimport { BookWidget } from './BookWidget'\n\nexport default defineBookConfig({ components: { BookWidget } })\n",
    )

    const { config, css: rootCss } = await loadConfig(sandbox.root)
    const books = await resolveBooks(config, sandbox.root, { rootCss })
    const book = books.find((candidate) => candidate.slug === 'css-test')

    expect(book?.componentCss).toEqual([sharedCss, bookOnlyCss])
  } finally {
    sandbox.cleanup()
  }
})

test('renderBooks copies component CSS into dist and links it ahead of book-dir CSS', async () => {
  const sandbox = createBookSandbox()

  try {
    mkdirSync(join(sandbox.root, 'components'), { recursive: true })
    const componentCssPath = join(sandbox.root, 'components', 'widget.css')
    writeFileSync(componentCssPath, '.widget { color: red; }\n')

    const bookDir = join(sandbox.root, 'books', 'css-test')
    mkdirSync(join(bookDir, 'content'), { recursive: true })
    writeFileSync(join(bookDir, 'book.css'), '.book { color: blue; }\n')
    // noinspection HtmlUnknownAttribute
    writeFileSync(
      join(bookDir, 'Widget.tsx'),
      'import \'../../components/widget.css\'\n\nexport function Widget() {\n  return <div className="widget" />\n}\n',
    )
    writeFileSync(
      join(bookDir, 'book.config.ts'),
      "import { defineBookConfig } from 'shelfmade'\nimport { Widget } from './Widget'\n\nexport default defineBookConfig({ components: { Widget } })\n",
    )

    const books = await resolveBooks({}, sandbox.root)
    const outDir = join(sandbox.root, 'dist')
    renderBooks(books, outDir)

    const componentCssDest = join(outDir, 'books', 'css-test', '_components', 'widget.css')
    expect(existsSync(componentCssDest)).toBe(true)

    const html = readFileSync(join(outDir, 'css-test.html'), 'utf-8')
    const componentIndex = html.indexOf('books/css-test/_components/widget.css')
    const bookIndex = html.indexOf('books/css-test/book.css')

    expect(componentIndex).toBeGreaterThan(-1)
    expect(bookIndex).toBeGreaterThan(-1)
    expect(componentIndex).toBeLessThan(bookIndex)
  } finally {
    sandbox.cleanup()
  }
})

test('a component CSS import colocated in the book directory is not collected as component CSS', async () => {
  const sandbox = createBookSandbox()

  try {
    const bookDir = join(sandbox.root, 'books', 'css-test')
    mkdirSync(join(bookDir, 'content'), { recursive: true })
    writeFileSync(join(bookDir, 'widget.css'), '.widget { color: red; }\n')
    writeFileSync(
      join(bookDir, 'Widget.tsx'),
      'import \'./widget.css\'\n\nexport function Widget() {\n  return <div className="widget" />\n}\n',
    )
    writeFileSync(
      join(bookDir, 'book.config.ts'),
      "import { defineBookConfig } from 'shelfmade'\nimport { Widget } from './Widget'\n\nexport default defineBookConfig({ components: { Widget } })\n",
    )

    const books = await resolveBooks({}, sandbox.root)
    const book = books.find((candidate) => candidate.slug === 'css-test')

    expect(book?.componentCss).toEqual([])
  } finally {
    sandbox.cleanup()
  }
})

test('renderBooks links colocated component CSS only once', async () => {
  const sandbox = createBookSandbox()

  try {
    const bookDir = join(sandbox.root, 'books', 'css-test')
    mkdirSync(join(bookDir, 'content'), { recursive: true })
    writeFileSync(join(bookDir, 'widget.css'), '.widget { color: red; }\n')
    writeFileSync(
      join(bookDir, 'Widget.tsx'),
      'import \'./widget.css\'\n\nexport function Widget() {\n  return <div className="widget" />\n}\n',
    )
    writeFileSync(
      join(bookDir, 'book.config.ts'),
      "import { defineBookConfig } from 'shelfmade'\nimport { Widget } from './Widget'\n\nexport default defineBookConfig({ components: { Widget } })\n",
    )

    const books = await resolveBooks({}, sandbox.root)
    const outDir = join(sandbox.root, 'dist')
    renderBooks(books, outDir)

    const html = readFileSync(join(outDir, 'css-test.html'), 'utf-8')
    const occurrences = html.split('widget.css').length - 1

    expect(occurrences).toBe(1)
    expect(html).toContain('books/css-test/widget.css')
    expect(existsSync(join(outDir, 'books', 'css-test', '_components', 'widget.css'))).toBe(false)
  } finally {
    sandbox.cleanup()
  }
})
