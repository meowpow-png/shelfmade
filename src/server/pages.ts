import { readdirSync, readFileSync } from 'node:fs'
import { type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import createDebug from 'debug'
import { type ViteDevServer } from 'vite'

import { type ChapterOverride, resolveBooksViaVite } from '@/engine/books'
import { renderDocument, renderTopbar } from '@/engine/document'

// src/ next to dist/ when built, or this package's own src/ in dev
const SRC_DIR = resolve(__dirname, '../../src')

const debug = createDebug('shelfmade:preview-perf')

// Collapses a burst of module-invalidation events into one remount; only matters for external edits
export const PREVIEW_REMOUNT_DEBOUNCE_MS = 200

// Outlasts a save's own HMR echo, which reserves its sequence too late to compare fairly
export const HMR_REMOUNT_SUPPRESS_WINDOW_MS = 1000

// Batches keystrokes before saving to disk; not book-project configurable
export const EDITOR_SAVE_DEBOUNCE_MS = 200

// Floor ~50ms: lower risks pushPreview responses resolving out of order
const EDITOR_PREVIEW_DEBOUNCE_MS = 50

// Function-form replace avoids values like "$1" being read as patterns
function fillTemplate(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce(
    (html, [token, value]) => html.replace(token, () => value),
    template,
  )
}

async function findBook(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterOverride?: ChapterOverride,
) {
  const books = await resolveBooksViaVite(server, root, chapterOverride)
  return books.find((candidate) => candidate.slug === slug) ?? null
}

// Component styles load first so a book's own CSS can override them, matching render.tsx's build output
function resolveStylesheets(slug: string, dir: string, componentCss: string[]): string[] {
  const bookCss = readdirSync(dir)
    .filter((file) => file.endsWith('.css'))
    .sort()
    .map((file) => `books/${slug}/${file}`)

  return [...componentCss.map((path) => `/@fs${path}`), ...bookCss]
}

export async function serveBookPage(
  server: ViteDevServer,
  root: string,
  slug: string,
  url: string,
) {
  const book = await findBook(server, root, slug)

  if (!book) return null

  const { renderBookBody } = await server.ssrLoadModule(resolve(SRC_DIR, 'client/render-book.tsx'))
  const body = renderBookBody()
  const template = readFileSync(resolve(SRC_DIR, 'client/book.html'), 'utf-8')

  const html = fillTemplate(template, {
    __SHELFMADE_LANG__: book.lang,
    __SHELFMADE_TITLE__: book.documentTitle,
    __SHELFMADE_BOOK_ROOT__: body,
    __SHELFMADE_TOPBAR__: renderTopbar([{ label: 'Books', href: '/' }, { label: 'Visual Editor' }]),
    // path is the save route's write target, kept server-side and never sent to the browser
    __SHELFMADE_CHAPTERS_JSON__: JSON.stringify(
      book.chapters.map(({ slug, title, content }) => ({ slug, title, content })),
    ),
    __SHELFMADE_SLUG_JSON__: JSON.stringify(slug),
    __SHELFMADE_DEBOUNCE_MS__: String(PREVIEW_REMOUNT_DEBOUNCE_MS),
    __SHELFMADE_EDITOR_SAVE_DEBOUNCE_MS__: String(EDITOR_SAVE_DEBOUNCE_MS),
    __SHELFMADE_EDITOR_PREVIEW_DEBOUNCE_MS__: String(EDITOR_PREVIEW_DEBOUNCE_MS),
    __SHELFMADE_HMR_SUPPRESS_MS__: String(HMR_REMOUNT_SUPPRESS_WINDOW_MS),
    __SHELFMADE_DEBUG_JSON__: JSON.stringify(process.env.DEBUG ?? ''),
    __SHELFMADE_ENTRY_URL__: `/@fs${resolve(SRC_DIR, 'client/book-page.tsx')}`,
  })

  // transformIndexHtml also injects Vite's HMR client, intercepted once remount logic lands
  return server.transformIndexHtml(url, html)
}

// Body stays empty; the client fills it via repaginate()/servePreviewBody, never auto-pagination's output
export async function servePreviewFrame(server: ViteDevServer, root: string, slug: string) {
  const book = await findBook(server, root, slug)

  if (!book) return null

  const { documentTitle, lang, pageSize, dir, componentCss } = book
  const stylesheets = resolveStylesheets(slug, dir, componentCss)

  return renderDocument(
    { title: documentTitle, lang, pageSize, stylesheets, autoPaginate: false },
    '',
  )
}

// Same SSR as servePreviewFrame, minus the document shell
export async function servePreviewBody(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterOverride?: ChapterOverride,
) {
  // Times chapter read + MDX compile/cache cost alone
  const resolveStart = performance.now()
  const book = await findBook(server, root, slug, chapterOverride)
  debug('resolve-books %dms', performance.now() - resolveStart)

  if (!book) return null

  const { renderPreviewFrameBody } = await server.ssrLoadModule(
    resolve(SRC_DIR, 'client/render-preview-frame.tsx'),
  )
  return renderPreviewFrameBody(book.App)
}

// Scriptless shell for pages already paginated elsewhere; gets the dev-only zoom since the user sees it directly
export async function serveDisplayFrame(server: ViteDevServer, root: string, slug: string) {
  const book = await findBook(server, root, slug)

  if (!book) return null

  const { documentTitle, lang, pageSize, dir, componentCss } = book
  const stylesheets = resolveStylesheets(slug, dir, componentCss)

  return renderDocument(
    {
      title: documentTitle,
      lang,
      pageSize,
      stylesheets,
      screenStylesheets: ['shelfmade/preview-frame.css'],
      includeScripts: false,
    },
    '',
  )
}

// Same shape as __SHELFMADE_CHAPTERS_JSON__ in serveBookPage, re-read fresh from disk
export async function serveChapters(
  server: ViteDevServer,
  root: string,
  slug: string,
): Promise<string | null> {
  const book = await findBook(server, root, slug)

  if (!book) return null

  return JSON.stringify(book.chapters.map(({ slug, title, content }) => ({ slug, title, content })))
}

// Re-reads from disk so the response reflects any order/title rewrites the mutation just made
export async function respondWithChapters(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
  statusCode: number,
) {
  const json = await serveChapters(server, root, slug)
  response.statusCode = statusCode
  response.setHeader('Content-Type', 'application/json')
  response.end(json ?? '[]')
}

export async function serveIndexPage(server: ViteDevServer, root: string, url: string) {
  const books = (await resolveBooksViaVite(server, root)).map(({ slug, title }) => ({
    slug,
    title,
  }))
  const { renderIndexBody } = await server.ssrLoadModule(
    resolve(SRC_DIR, 'client/render-index.tsx'),
  )
  const template = readFileSync(resolve(SRC_DIR, 'client/index.html'), 'utf-8')

  const html = fillTemplate(template, {
    __SHELFMADE_TOPBAR__: renderTopbar([{ label: 'Books' }]),
    __SHELFMADE_BOOKS_ROOT__: renderIndexBody(books),
    __SHELFMADE_BOOKS_JSON__: JSON.stringify(books),
    __SHELFMADE_ENTRY_URL__: `/@fs${resolve(SRC_DIR, 'client/index-page.tsx')}`,
  })

  return server.transformIndexHtml(url, html)
}
