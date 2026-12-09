import { readdirSync, readFileSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { type ViteDevServer } from 'vite'

import { resolveBooksViaVite, withOrder, withOrderLock, withTitle } from '@/engine/books'
import {
  notFound,
  readRequestBody,
  readValidTitle,
  requireBook,
  writeExistingFile,
} from '@/server/editor/shared'
import { respondWithChapters, servePreviewBody } from '@/server/pages'
import { suppressedUnlinks } from '@/server/watch'

async function requireChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)
  const chapter = book?.chapters.find((candidate) => candidate.slug === chapterSlug)

  if (!book || !chapter) {
    notFound(response)
    return null
  }

  return { book, chapter }
}

// Re-read inside the lock; a concurrent reorder/delete may have changed order since the snapshot above
async function freshChapters(server: ViteDevServer, root: string, slug: string) {
  const books = await resolveBooksViaVite(server, root)
  return books.find((candidate) => candidate.slug === slug)?.chapters ?? []
}

function renumberChapters(chapters: Awaited<ReturnType<typeof freshChapters>>) {
  chapters.forEach((candidate, index) => {
    const newOrder = index + 1
    if (candidate.order === newOrder) return
    writeFileSync(candidate.path, withOrder(readFileSync(candidate.path, 'utf-8'), newOrder))
  })
}

export async function saveChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const found = await requireChapter(server, root, slug, chapterSlug, response)
  if (!found) return
  const { chapter } = found

  const content = await readRequestBody(request)
  // Plain writeFileSync would recreate a concurrently-deleted file instead of failing
  if (
    !writeExistingFile(() => {
      writeFileSync(chapter.path, content, { flag: 'r+' })
      truncateSync(chapter.path, Buffer.byteLength(content))
    })
  ) {
    notFound(response)
    return
  }
  response.statusCode = 204
  response.end()
}

export async function previewChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const content = await readRequestBody(request)
  const html = await servePreviewBody(server, root, slug, { bookSlug: slug, chapterSlug, content })

  if (html === null) {
    notFound(response)
    return
  }

  response.setHeader('Content-Type', 'text/html')
  response.setHeader('Cache-Control', 'no-store')
  response.end(html)
}

export async function deleteChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  response: ServerResponse,
) {
  const found = await requireChapter(server, root, slug, chapterSlug, response)
  if (!found) return
  const { chapter } = found

  const contentDir = dirname(chapter.path)
  const deleted = await withOrderLock(contentDir, async () => {
    // A concurrent delete of the same chapter may have already won the lock
    if (!writeExistingFile(() => unlinkSync(chapter.path))) return false

    // Front-run chokidar's async pickup so HMR invalidation can't race a later navigation
    server.watcher.emit('unlink', chapter.path)
    // Chokidar still detects the same unlink moments later; suppress that redundant repeat
    suppressedUnlinks.get(server)?.add(chapter.path)

    // This route only ever runs via the dev server, which always backfills order
    const remaining = (await freshChapters(server, root, slug))
      .filter((candidate) => candidate.slug !== chapterSlug)
      .sort((a, b) => a.order! - b.order!)

    renumberChapters(remaining)
    return true
  })

  if (!deleted) {
    notFound(response)
    return
  }

  await respondWithChapters(server, root, slug, response, 200)
}

export async function reorderChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const found = await requireChapter(server, root, slug, chapterSlug, response)
  if (!found) return
  const { book, chapter } = found

  const targetOrder = Number(await readRequestBody(request))
  if (!Number.isInteger(targetOrder) || targetOrder < 1 || targetOrder > book.chapters.length) {
    response.statusCode = 400
    response.end('Invalid order')
    return
  }

  const contentDir = dirname(chapter.path)
  await withOrderLock(contentDir, async () => {
    // This route only ever runs via the dev server, which always backfills order
    const ordered = [...(await freshChapters(server, root, slug))].sort(
      (a, b) => a.order! - b.order!,
    )
    const fromIndex = ordered.findIndex((candidate) => candidate.slug === chapterSlug)
    // chapterSlug may no longer be present if a concurrent delete removed it; nothing to reorder then
    if (fromIndex === -1) return
    const moved = ordered.splice(fromIndex, 1)[0]!
    ordered.splice(targetOrder - 1, 0, moved)

    renumberChapters(ordered)
  })

  await respondWithChapters(server, root, slug, response, 200)
}

export async function renameChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const found = await requireChapter(server, root, slug, chapterSlug, response)
  if (!found) return
  const { chapter } = found

  const title = await readValidTitle(request, response)
  if (title === null) return

  const renamed = writeExistingFile(() => {
    writeFileSync(chapter.path, withTitle(readFileSync(chapter.path, 'utf-8'), title))
  })
  if (!renamed) {
    notFound(response)
    return
  }
  await respondWithChapters(server, root, slug, response, 200)
}

const DEFAULT_CHAPTER_TITLE = 'Untitled chapter'

export async function createChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
) {
  const book = await requireBook(server, root, slug, response)
  if (!book) return

  const contentDir = join(book.dir, 'content')

  await withOrderLock(contentDir, () => {
    const chapterSlug = `chapter-${nextChapterIndex(contentDir)}`
    const nextOrder = Math.max(0, ...book.chapters.map((candidate) => candidate.order ?? 0)) + 1
    const source = withTitle(withOrder('', nextOrder), DEFAULT_CHAPTER_TITLE)
    writeFileSync(join(contentDir, `${chapterSlug}.mdx`), source)
  })

  await respondWithChapters(server, root, slug, response, 201)
}

// Remembers indices used per content dir so a deleted chapter's path is never reused mid-process
const chapterIndexHighWaterMarks = new Map<string, number>()

// Only avoids colliding with chapter-N files; unrelated to chapters named otherwise
function nextChapterIndex(contentDir: string): number {
  const indices = readdirSync(contentDir)
    .map((file) => /^chapter-(\d+)\.mdx$/.exec(file)?.[1])
    .filter((digits): digits is string => digits !== undefined)
    .map(Number)

  const diskMax = indices.length > 0 ? Math.max(...indices) : 0
  const next = Math.max(diskMax, chapterIndexHighWaterMarks.get(contentDir) ?? 0) + 1
  chapterIndexHighWaterMarks.set(contentDir, next)
  return next
}
