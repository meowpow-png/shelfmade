import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { type ViteDevServer } from 'vite'

import { evaluateMdx, pruneMdxCache, readMdx } from '@/engine/mdx'
import { resolvePageSize } from '@/engine/page-format'
import { type Book, mergeComponentCss } from '@/engine/render'
import {
  type Chapter,
  type Components,
  type LayoutProps,
  loadBookConfig as loadBookConfigEsbuild,
  loadBookConfigViaVite,
  loadConfigViaVite,
  type LoadedBookConfig,
  type PageFormat,
  type ShelfmadeConfig,
} from '@/config'

export type BookConfigLoader = (dir: string) => Promise<LoadedBookConfig | undefined>

// Substitutes one chapter's compiled content with content that hasn't been written to disk yet
export interface ChapterOverride {
  bookSlug: string
  chapterSlug: string
  content: string
}

const BOOK_DATA_FILE = 'book.json'

interface BookData {
  title?: string
  lang?: string
  pageFormat?: PageFormat
}

export function readBookData(dir: string): BookData {
  const path = join(dir, BOOK_DATA_FILE)
  if (!existsSync(path)) return {}
  return JSON.parse(readFileSync(path, 'utf-8')) as BookData
}

export function writeBookData(dir: string, data: BookData): void {
  writeFileSync(join(dir, BOOK_DATA_FILE), `${JSON.stringify(data, null, 2)}\n`)
}

// Mirrors resolveBooks, but loads the config through Vite's SSR module graph
// so component imports participate in Vite's live resolution and invalidation.
export async function resolveBooksViaVite(
  server: ViteDevServer,
  root: string,
  chapterOverride?: ChapterOverride,
): Promise<Book[]> {
  const { config, css } = await loadConfigViaVite(server, root)
  return resolveBooks(config, root, {
    backfillOrder: true,
    backfillBookData: true,
    loadBookConfig: (dir) => loadBookConfigViaVite(server, dir),
    rootCss: css,
    chapterOverride,
  })
}

// backfillOrder and backfillBookData are dev-server only - a build must never write to source content
export async function resolveBooks(
  config: ShelfmadeConfig,
  root: string,
  {
    backfillOrder = false,
    backfillBookData = false,
    loadBookConfig = (dir) => loadBookConfigEsbuild(root, dir),
    rootCss = [],
    chapterOverride,
  }: {
    backfillOrder?: boolean
    backfillBookData?: boolean
    loadBookConfig?: BookConfigLoader
    // CSS imported by the root config's shared components, applied to every book
    rootCss?: string[]
    chapterOverride?: ChapterOverride
  } = {},
): Promise<Book[]> {
  const booksDir = resolve(root, 'books')
  const slugs = existsSync(booksDir)
    ? readdirSync(booksDir).filter((entry) => statSync(join(booksDir, entry)).isDirectory())
    : []

  return Promise.all(
    slugs.map(async (slug) => {
      const dir = join(booksDir, slug)
      const contentDir = join(dir, 'content')
      const bookData = readBookData(dir)
      const bookConfig = await loadBookConfig(dir)
      const components = { ...config.components, ...bookConfig?.config.components }
      const chapters = await readChapters(
        contentDir,
        components,
        backfillOrder,
        chapterOverride?.bookSlug === slug
          ? { chapterSlug: chapterOverride.chapterSlug, content: chapterOverride.content }
          : undefined,
      )
      const title = bookData.title ?? humanize(slug)
      if (backfillBookData && bookData.title === undefined) {
        writeBookData(dir, { ...bookData, title })
      }
      const Layout = bookConfig?.config.App ?? DefaultLayout

      return {
        slug,
        title,
        documentTitle: config.titlePrefix ? `${config.titlePrefix} — ${title}` : title,
        lang: bookData.lang ?? config.lang ?? 'en',
        pageSize: resolvePageSize(bookData.pageFormat ?? config.pageFormat ?? 'A5'),
        dir,
        // path is for vite-server.tsx's save route only - never sent to the browser
        chapters: chapters.map(({ slug, frontmatter, content }) => ({
          slug,
          title: typeof frontmatter.title === 'string' ? frontmatter.title : slug,
          content,
          path: join(contentDir, `${slug}.mdx`),
          order: typeof frontmatter.order === 'number' ? frontmatter.order : undefined,
        })),
        App: () => <Layout title={title} chapters={chapters} />,
        // A colocated file is already picked up by the book-directory CSS scan
        componentCss: mergeComponentCss(rootCss, bookConfig?.css ?? []).filter(
          (path) => dirname(resolve(path)) !== resolve(dir),
        ),
      }
    }),
  )
}

function humanize(slug: string): string {
  return slug.split('-').map(capitalize).join(' ')
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 10_000
const LOCK_RETRY_MS = 50

// Test-observable signal that a caller just hit a held lock and is about to retry
export const orderLockEvents = new EventEmitter()
export const ORDER_LOCK_RETRY_EVENT = 'retry'

// Atomic mkdir as a cross-process mutex against the backfill below
export async function withOrderLock<T>(contentDir: string, fn: () => T | Promise<T>): Promise<T> {
  const lockPath = join(contentDir, '.order.lock')
  const start = Date.now()

  while (true) {
    try {
      mkdirSync(lockPath)
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
        try {
          rmSync(lockPath, { recursive: true })
        } catch {
          // Reclaimed by another process - fine, just retry
        }
      }
      if (Date.now() - start > LOCK_WAIT_MS)
        throw new Error(`Timed out acquiring order lock: ${contentDir}`)
      orderLockEvents.emit(ORDER_LOCK_RETRY_EVENT, contentDir)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, LOCK_RETRY_MS))
    }
  }

  try {
    return await fn()
  } finally {
    rmSync(lockPath, { recursive: true, force: true })
  }
}

// Consumes up to two trailing newlines after the delimiter, never requiring either one
const FRONTMATTER_PATTERN = /^---\n([\s\S]*?)\n---(\n?\n?)/

// Guards against a hand-edited delimiter with no newline, so the body never glues onto it
function reattachBody(nextInner: string, match: RegExpMatchArray, source: string): string {
  const separator = match[2] || '\n'
  return `---\n${nextInner}\n---${separator}${source.slice(match[0].length)}`
}

// Edits the order line as text, to avoid needing a YAML serializer
export function withOrder(source: string, order: number): string {
  const match = source.match(FRONTMATTER_PATTERN)
  if (!match) return `---\norder: ${order}\n---\n\n${source}`

  const inner = match[1] ?? ''
  const nextInner = /^order:/m.test(inner)
    ? inner.replace(/^order:.*$/m, `order: ${order}`)
    : `${inner}\norder: ${order}`

  return reattachBody(nextInner, match, source)
}

// Picks the quote style needing fewer escapes, matching Prettier's own YAML choice for .mdx files
export function withTitle(source: string, title: string): string {
  const doubleQuoteEscapes = (title.match(/["\\]/g) ?? []).length
  const singleQuoteEscapes = (title.match(/'/g) ?? []).length
  const value =
    singleQuoteEscapes < doubleQuoteEscapes
      ? `'${title.replace(/'/g, "''")}'`
      : `"${title.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const match = source.match(FRONTMATTER_PATTERN)
  if (!match) return `---\ntitle: ${value}\n---\n\n${source}`

  const inner = match[1] ?? ''
  const nextInner = /^title:/m.test(inner)
    ? inner.replace(/^title:.*$/m, `title: ${value}`)
    : `${inner}\ntitle: ${value}`

  return reattachBody(nextInner, match, source)
}

async function readChapters(
  contentDir: string,
  components: Components,
  backfillOrder: boolean,
  override?: { chapterSlug: string; content: string },
): Promise<Chapter[]> {
  const chapters = readChaptersUnlocked(contentDir, components, false, override)
  if (!backfillOrder || chapters.every((chapter) => typeof chapter.frontmatter.order === 'number'))
    return chapters

  // Re-read after locking so concurrent backfills see the latest orders.
  return withOrderLock(contentDir, () =>
    readChaptersUnlocked(contentDir, components, true, override),
  )
}

function readChaptersUnlocked(
  contentDir: string,
  components: Components,
  backfillOrder: boolean,
  override?: { chapterSlug: string; content: string },
): Chapter[] {
  const parsed = readdirSync(contentDir)
    .filter((file) => file.endsWith('.mdx'))
    // Numeric collation keeps chapter-10 after chapter-9
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((file) => {
      const path = join(contentDir, file)
      // Renaming this on reorder would break
      // the CM6 cache, save route, and disk path mid-edit
      const slug = basename(file, '.mdx')
      const isOverridden = override?.chapterSlug === slug
      const {
        default: Content,
        frontmatter,
        source,
      } = isOverridden ? evaluateMdx(override.content, path) : readMdx(path)
      const chapterFrontmatter = (frontmatter ?? {}) as Chapter['frontmatter']
      return {
        path,
        slug,
        frontmatter: chapterFrontmatter,
        source,
        Content,
        isOverridden,
      }
    })

  pruneMdxCache(contentDir, new Set(parsed.map((chapter) => chapter.path)))

  const existingOrders = parsed
    .map((chapter) => chapter.frontmatter.order)
    .filter((order): order is number => typeof order === 'number')
  let nextOrder = existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : 1

  // Eager backfill: assigns and writes a missing order immediately, except for
  // an overridden chapter, whose content was never on disk to begin with
  const chapters = backfillOrder
    ? parsed.map((chapter) => {
        if (typeof chapter.frontmatter.order === 'number') return chapter

        const order = nextOrder++
        const source = withOrder(chapter.source, order)
        if (!chapter.isOverridden) writeFileSync(chapter.path, source)
        return { ...chapter, frontmatter: { ...chapter.frontmatter, order }, source }
      })
    : parsed

  // Order-less chapters sort last, tie-broken by parsed's existing filename order
  return chapters
    .sort((a, b) => {
      const orderA = typeof a.frontmatter.order === 'number' ? a.frontmatter.order : Infinity
      const orderB = typeof b.frontmatter.order === 'number' ? b.frontmatter.order : Infinity
      return orderA - orderB
    })
    .map(({ path, slug, frontmatter, source, Content }) => ({
      slug,
      frontmatter,
      content: source,
      // Called directly rather than rendered as <Content />, so errors MDX
      // raises while rendering (like a missing component) name the chapter
      Body: () => {
        try {
          return Content({ components })
        } catch (error) {
          throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    }))
}

function DefaultLayout({ chapters }: LayoutProps) {
  return chapters.map(({ slug, Body }) => (
    <section key={slug} className="chapter" data-chapter-slug={slug}>
      <Body />
    </section>
  ))
}
