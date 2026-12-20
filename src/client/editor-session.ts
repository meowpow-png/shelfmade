import type { EditorView } from '@codemirror/view'
import createDebug from 'debug'

import { getChaptersStore } from '@/client/chapters-store'
import { getPreviewBridge } from '@/client/preview-bridge'

const debug = createDebug('shelfmade:preview-perf')

export interface EditorChapter {
  slug: string
  title: string
  content: string
}

// Consumes up to two trailing newlines after the delimiter, never requiring either one
const FRONTMATTER_PATTERN = /^---\n[\s\S]*?\n---\n?\n?/

export function splitFrontmatter(source: string): { frontmatter: string; body: string } {
  const match = source.match(FRONTMATTER_PATTERN)
  if (!match) return { frontmatter: '', body: source }

  // Guards against a hand-edited delimiter with no newline, so typed content never glues onto it
  const frontmatter = match[0].endsWith('\n') ? match[0] : `${match[0]}\n`
  return { frontmatter, body: source.slice(match[0].length) }
}

// Cached on hot.data: survives Editor's HMR remounts
const hot = import.meta.hot
let moduleEditorViews: Map<string, EditorView> | undefined

export function getEditorViewCache(): Map<string, EditorView> {
  if (hot) return (hot.data.editorViews ??= new Map<string, EditorView>())
  return (moduleEditorViews ??= new Map())
}

// The only place a cached slug is ever removed
export function discardEditorView(slug: string) {
  const views = getEditorViewCache()
  views.get(slug)?.destroy()
  views.delete(slug)
}

// Bridges state into React: useRef can't be read at render, useState can't be set in an effect.
function createConflictStore() {
  // The selected chapter's conflicting disk content; undefined if none
  let conflict: string | undefined
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => conflict,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next: string | undefined) {
      conflict = next
      listeners.forEach((listener) => listener())
    },
  }
}

let moduleConflictStore: ReturnType<typeof createConflictStore> | undefined

export function getConflictStore(): ReturnType<typeof createConflictStore> {
  if (hot) return (hot.data.conflictStore ??= createConflictStore())
  return (moduleConflictStore ??= createConflictStore())
}

export interface ActiveChapter {
  slug: string
  frontmatter: string
  lastSynced: string
  // Carried here so flushPendingSave can reach it outside any component instance
  bookSlug: string
}

// flushPendingSave reaches this from outside any Editor instance, so it can't be a useRef
let moduleActiveChapterCell: { current: ActiveChapter | undefined } | undefined

export function getActiveChapterCell(): { current: ActiveChapter | undefined } {
  if (hot) return (hot.data.activeChapterCell ??= { current: undefined })
  return (moduleActiveChapterCell ??= { current: undefined })
}

export interface ActiveChapterBuffer {
  bookSlug: string
  chapterSlug: string
  content: string
  isDirty: boolean
}

// undefined only when no chapter is open yet or its view hasn't mounted
export function getActiveChapterBuffer(): ActiveChapterBuffer | undefined {
  const active = getActiveChapterCell().current
  if (!active) return undefined
  const view = getEditorViewCache().get(active.slug)
  if (!view) return undefined
  const body = view.state.doc.toString()
  return {
    bookSlug: active.bookSlug,
    chapterSlug: active.slug,
    content: active.frontmatter + body,
    isDirty: body !== splitFrontmatter(active.lastSynced).body,
  }
}

let moduleSaveTimerCell: { current: ReturnType<typeof setTimeout> | undefined } | undefined

export function getSaveTimerCell(): { current: ReturnType<typeof setTimeout> | undefined } {
  if (hot) return (hot.data.saveTimerCell ??= { current: undefined })
  return (moduleSaveTimerCell ??= { current: undefined })
}

let modulePreviewTimerCell: { current: ReturnType<typeof setTimeout> | undefined } | undefined

export function getPreviewTimerCell(): { current: ReturnType<typeof setTimeout> | undefined } {
  if (hot) return (hot.data.previewTimerCell ??= { current: undefined })
  return (modulePreviewTimerCell ??= { current: undefined })
}

export function saveChapterNow(bookSlug: string, chapterSlug: string, content: string) {
  const activeChapterCell = getActiveChapterCell()
  const chaptersStore = getChaptersStore()
  // Reserved before the fetch so a slower concurrent chapters refresh can't overwrite this with stale data
  const sequence = chaptersStore.reserveSequence()
  return fetch(`/books/${bookSlug}/chapters/${chapterSlug}`, { method: 'PUT', body: content })
    .then(() => {
      // Guards against a save landing after the user has already switched chapters
      if (activeChapterCell.current?.slug === chapterSlug) {
        activeChapterCell.current.lastSynced = content
      }
      // Only path updating this baseline now that the server no longer echoes self-saves back
      chaptersStore.set(
        chaptersStore
          .getSnapshot()
          .map((chapter) => (chapter.slug === chapterSlug ? { ...chapter, content } : chapter)),
        sequence,
      )
    })
    .catch((error: unknown) => console.error(`Failed to save chapter "${chapterSlug}":`, error))
}

// Runs independently of saveChapterNow, so a failed save never blocks the preview
export function pushPreview(bookSlug: string, chapterSlug: string, content: string) {
  // Times the full client round trip: network + all server work
  const start = performance.now()
  // Reserved before the fetch so it reflects request order, not resolve order
  const sequence = getPreviewBridge().reserveSequence()
  // Lets the HMR-remount path defer to this live edit instead of racing it
  getPreviewBridge().markLivePush(chapterSlug)
  return fetch(`/books/${bookSlug}/chapters/${chapterSlug}/preview`, {
    method: 'POST',
    body: content,
  })
    .then((response) => response.text())
    .then((html) => {
      debug('preview-fetch %dms', performance.now() - start)
      getPreviewBridge().push(html, sequence, chapterSlug, splitFrontmatter(content).body)
    })
    .catch((error: unknown) =>
      console.error(`Failed to render preview for "${chapterSlug}":`, error),
    )
}

export function flushPendingSave(): Promise<void> {
  const active = getActiveChapterCell().current
  const saveTimerCell = getSaveTimerCell()
  if (!active || saveTimerCell.current === undefined) return Promise.resolve()

  clearTimeout(saveTimerCell.current)
  saveTimerCell.current = undefined

  const view = getEditorViewCache().get(active.slug)
  if (!view) return Promise.resolve()

  return saveChapterNow(
    active.bookSlug,
    active.slug,
    active.frontmatter + view.state.doc.toString(),
  )
}
