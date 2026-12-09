import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { type ComponentType } from 'react'

import { copyAssets } from '@/engine/assets'
import { renderDocument, renderIndex } from '@/engine/document'
import { BookOpenIcon } from '@/engine/BookOpenIcon'
import { type PageSize } from '@/engine/page-format'

export interface Book {
  slug: string
  title: string
  documentTitle: string
  lang: string
  pageSize: PageSize
  dir: string
  // Raw chapter text for the editor - separate from App, which only renders the compiled MDX.
  // path is server-side only (the save route's write target), never sent to the browser
  // order is only ever set by the dev-server's eager backfill, never by a static build
  chapters: { slug: string; title: string; content: string; path: string; order?: number }[]
  App: ComponentType
  // Absolute paths to CSS imported by the book's components, outside the book dir
  componentCss: string[]
}

// src/ sits next to dist/ both in this repo and in an installed package, same resolution as SRC_DIR
export const RUNTIME_DIR = resolve(__dirname, '../../src/runtime')

// pagedjs exports no subpaths, so the polyfill is located
// relative to its resolved CommonJS entry (lib/index.cjs) instead.
export const PAGED_POLYFILL = resolve(
  dirname(require.resolve('pagedjs')),
  '../dist/paged.polyfill.min.js',
)

// Dedupes by resolved path, keeping first-seen order, so a component CSS file
// shared across the root config and a book config ships once, not twice
export function mergeComponentCss(...lists: string[][]): string[] {
  return [...new Set(lists.flat())]
}

// Component CSS lives outside the book dir, so each file is copied in next to
// it under a slug-scoped folder; a basename clash gets a numeric suffix
function copyComponentCss(paths: string[], outDir: string, slug: string): string[] {
  if (paths.length === 0) return []

  const componentsDir = join(outDir, 'books', slug, '_components')
  mkdirSync(componentsDir, { recursive: true })

  const used = new Set<string>()
  return paths.map((path) => {
    const ext = extname(path)
    const stem = basename(path, ext)
    let name = `${stem}${ext}`
    for (let i = 1; used.has(name); i++) name = `${stem}-${i}${ext}`
    used.add(name)

    copyFileSync(path, join(componentsDir, name))
    return `books/${slug}/_components/${name}`
  })
}

export function renderBooks(books: Book[], outDir: string) {
  mkdirSync(join(outDir, 'shelfmade/vendor'), { recursive: true })
  copyAssets(RUNTIME_DIR, join(outDir, 'shelfmade'))
  copyFileSync(PAGED_POLYFILL, join(outDir, 'shelfmade/vendor/paged.polyfill.min.js'))

  for (const { slug, documentTitle, lang, pageSize, dir, App, componentCss } of books) {
    const body = renderToStaticMarkup(<App />)
    copyAssets(dir, join(outDir, 'books', slug))

    const bookCss = readdirSync(dir)
      .filter((file) => file.endsWith('.css'))
      .sort()
      .map((file) => `books/${slug}/${file}`)

    // Component styles load first so a book's own CSS can override them
    const stylesheets = [...copyComponentCss(componentCss, outDir, slug), ...bookCss]

    writeFileSync(
      join(outDir, `${slug}.html`),
      renderDocument({ title: documentTitle, lang, pageSize, stylesheets }, body),
    )
  }

  const index = renderToStaticMarkup(
    <div className="books-page">
      <div className="books-header">
        <h1 className="books-header-title">Your books</h1>
      </div>
      {books.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">No books yet</p>
          <p className="empty-state-description">Create your first book to see it listed here.</p>
        </div>
      ) : (
        <ul className="book-list">
          {books.map(({ slug, title }) => (
            <li key={slug} className="book-row">
              <BookOpenIcon className="book-row-icon" />
              <div className="book-row-info">
                <p className="book-row-title">{title}</p>
                <p className="book-row-path">/books/{slug}</p>
              </div>
              <a className="book-row-open" href={`${slug}.html`}>
                Open
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>,
  )

  writeFileSync(join(outDir, 'index.html'), renderIndex(index))
}
