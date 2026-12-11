import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import createDebug from 'debug'

import { BookOpenIcon } from '@/generated/icons/BookOpenIcon'
import { getChaptersStore } from '@/client/chapters-store'
import { baseExtensions } from '@/client/editor-extensions'
import { editorTheme } from '@/client/editor-theme'
import { headingHighlight } from '@/client/heading-highlight'
import { getNavCollapsedStore } from '@/client/nav-collapsed-store'
import { getPreviewBridge } from '@/client/preview-bridge'
import { getSelectedChapterStore } from '@/client/selected-chapter-store'

const debug = createDebug('shelfmade:preview-perf')

export interface EditorChapter {
  slug: string
  title: string
  content: string
}

interface EditorProps {
  bookSlug: string
  saveDebounceMs: number
  previewDebounceMs: number
}

// Content includes frontmatter; editor edits body only, re-attaching it on save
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

function getEditorViewCache(): Map<string, EditorView> {
  if (hot) return (hot.data.editorViews ??= new Map<string, EditorView>())
  return (moduleEditorViews ??= new Map())
}

// Called on chapter delete - nothing else ever removes a slug from the cache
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

function getConflictStore(): ReturnType<typeof createConflictStore> {
  if (hot) return (hot.data.conflictStore ??= createConflictStore())
  return (moduleConflictStore ??= createConflictStore())
}

interface ActiveChapter {
  slug: string
  frontmatter: string
  lastSynced: string
  // Carried here so flushPendingSave can reach it outside any component instance
  bookSlug: string
}

// flushPendingSave reaches this from outside any Editor instance, so it can't be a useRef
let moduleActiveChapterCell: { current: ActiveChapter | undefined } | undefined

function getActiveChapterCell(): { current: ActiveChapter | undefined } {
  if (hot) return (hot.data.activeChapterCell ??= { current: undefined })
  return (moduleActiveChapterCell ??= { current: undefined })
}

let moduleSaveTimerCell: { current: ReturnType<typeof setTimeout> | undefined } | undefined

function getSaveTimerCell(): { current: ReturnType<typeof setTimeout> | undefined } {
  if (hot) return (hot.data.saveTimerCell ??= { current: undefined })
  return (moduleSaveTimerCell ??= { current: undefined })
}

let modulePreviewTimerCell: { current: ReturnType<typeof setTimeout> | undefined } | undefined

function getPreviewTimerCell(): { current: ReturnType<typeof setTimeout> | undefined } {
  if (hot) return (hot.data.previewTimerCell ??= { current: undefined })
  return (modulePreviewTimerCell ??= { current: undefined })
}

function saveChapterNow(bookSlug: string, chapterSlug: string, content: string) {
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
function pushPreview(bookSlug: string, chapterSlug: string, content: string) {
  // Times the full client round trip: network + all server work
  const start = performance.now()
  // Reserved before the fetch so it reflects request order, not resolve order
  const sequence = getPreviewBridge().reserveSequence()
  // Lets the HMR-remount path defer to this live edit instead of racing it
  getPreviewBridge().markLivePush()
  return fetch(`/books/${bookSlug}/chapters/${chapterSlug}/preview`, {
    method: 'POST',
    body: content,
  })
    .then((response) => response.text())
    .then((html) => {
      debug('preview-fetch %dms', performance.now() - start)
      getPreviewBridge().push(html, sequence, chapterSlug)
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

export function Editor({ bookSlug, saveDebounceMs, previewDebounceMs }: EditorProps) {
  const selectedChapterStore = getSelectedChapterStore()
  const selectedSlug = useSyncExternalStore(
    selectedChapterStore.subscribe,
    selectedChapterStore.getSnapshot,
  )
  const chaptersStore = getChaptersStore()
  const chapters = useSyncExternalStore(chaptersStore.subscribe, chaptersStore.getSnapshot)
  const selectedChapter = chapters.find((chapter) => chapter.slug === selectedSlug) ?? chapters[0]

  // Pinned by slug, not position, so a reorder can't silently swap which chapter is shown
  useEffect(() => {
    const fallback = chapters[0]
    if (fallback && !chapters.some((chapter) => chapter.slug === selectedSlug)) {
      selectedChapterStore.set(fallback.slug)
    }
    // selectedChapterStore is stable, not a render input
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapters, selectedSlug])

  // Only the selected chapter is ever mounted, so only it can have a pending save or conflict
  const activeChapterRef = getActiveChapterCell()
  const saveTimerRef = getSaveTimerCell()
  const previewTimerRef = getPreviewTimerCell()

  const conflictStore = getConflictStore()
  const conflictContent = useSyncExternalStore(conflictStore.subscribe, conflictStore.getSnapshot)

  // Flushes the outgoing chapter's pending save before adopting the new baseline
  useEffect(() => {
    if (!selectedChapter) return
    const previous = activeChapterRef.current

    if (previous?.slug === selectedChapter.slug) {
      // Refreshed from disk on every flush, or a stale cache would silently undo a concurrent reorder
      const fresh = splitFrontmatter(selectedChapter.content)
      previous.frontmatter = fresh.frontmatter
      // Body-only comparison, so a frontmatter-only change (e.g. a concurrent reorder) never banners
      if (fresh.body === splitFrontmatter(previous.lastSynced).body) return

      if (conflictStore.getSnapshot() === selectedChapter.content) return
      conflictStore.set(selectedChapter.content)
      return
    }

    if (previous && saveTimerRef.current !== undefined) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = undefined
      // Already discarded (and undefined) if previous was just deleted - nothing to flush
      const view = getEditorViewCache().get(previous.slug)
      if (view)
        saveChapterNow(bookSlug, previous.slug, previous.frontmatter + view.state.doc.toString())
    }

    // A pending preview still reflects a real edit, so flush it rather than dropping it on switch
    if (previous && previewTimerRef.current !== undefined) {
      clearTimeout(previewTimerRef.current)
      previewTimerRef.current = undefined
      const view = getEditorViewCache().get(previous.slug)
      if (view)
        pushPreview(bookSlug, previous.slug, previous.frontmatter + view.state.doc.toString())
    }

    // A cached view from an earlier visit may predate a since-arrived external edit
    const cachedView = getEditorViewCache().get(selectedChapter.slug)
    const fresh = splitFrontmatter(selectedChapter.content)

    activeChapterRef.current = {
      slug: selectedChapter.slug,
      frontmatter: fresh.frontmatter,
      lastSynced: selectedChapter.content,
      bookSlug,
    }
    conflictStore.set(
      cachedView && cachedView.state.doc.toString() !== fresh.body
        ? selectedChapter.content
        : undefined,
    )
    // activeChapterRef/saveTimerRef/conflictStore/saveChapterNow are stable, not render inputs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChapter])

  function handleBodyChange(body: string) {
    const active = activeChapterRef.current
    if (!active) return
    const content = active.frontmatter + body

    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveChapterNow(bookSlug, active.slug, content)
    }, saveDebounceMs)

    clearTimeout(previewTimerRef.current)
    previewTimerRef.current = setTimeout(() => {
      pushPreview(bookSlug, active.slug, content)
    }, previewDebounceMs)
  }

  function loadExternalChanges() {
    const active = activeChapterRef.current
    const content = conflictStore.getSnapshot()
    if (!active || content === undefined) return

    const view = getEditorViewCache().get(active.slug)
    if (!view) return

    const { body } = splitFrontmatter(content)
    // Also triggers a harmless no-op resave via onChange
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: body } })
    active.lastSynced = content
    conflictStore.set(undefined)
  }

  return (
    <div className="editor">
      {selectedChapter ? (
        <div className="editor-chapter-wrapper">
          {conflictContent !== undefined && <ConflictBanner onLoadExternal={loadExternalChanges} />}
          <ChapterEditor
            slug={selectedChapter.slug}
            title={selectedChapter.title}
            initialValue={splitFrontmatter(selectedChapter.content).body}
            onChange={handleBodyChange}
          />
        </div>
      ) : (
        <EditorEmptyState bookSlug={bookSlug} />
      )}
    </div>
  )
}

interface EditorEmptyStateProps {
  bookSlug: string
}

function EditorEmptyState({ bookSlug }: EditorEmptyStateProps) {
  const [creating, setCreating] = useState(false)

  // Collapses the nav, which has nothing to list while the book has zero chapters
  useEffect(() => {
    getNavCollapsedStore().set(true)
  }, [])

  function addChapter() {
    setCreating(true)
    getNavCollapsedStore().set(false)
    const chaptersStore = getChaptersStore()
    const sequence = chaptersStore.reserveSequence()
    fetch(`/books/${bookSlug}/chapters`, { method: 'POST' })
      .then((response) => response.json() as Promise<EditorChapter[]>)
      .then((nextChapters) => chaptersStore.set(nextChapters, sequence))
      .catch((error: unknown) => console.error('Failed to create chapter:', error))
      .finally(() => setCreating(false))
  }

  return (
    <div className="editor-empty-state">
      <BookOpenIcon className="editor-empty-icon" />
      <p className="editor-empty-title">Your story starts here</p>
      <p className="editor-empty-description">Add your first chapter to start writing.</p>
      <button type="button" className="editor-empty-add" disabled={creating} onClick={addChapter}>
        + Add chapter
      </button>
    </div>
  )
}

interface ConflictBannerProps {
  onLoadExternal: () => void
}

function ConflictBanner({ onLoadExternal }: ConflictBannerProps) {
  return (
    <div className="editor-conflict-banner">
      <span>Changed outside the editor</span>
      <div className="editor-conflict-banner-actions">
        <button type="button" onClick={onLoadExternal}>
          Load external changes
        </button>
      </div>
    </div>
  )
}

interface ChapterEditorProps {
  slug: string
  title: string
  initialValue: string
  onChange: (value: string) => void
}

function ChapterTitle({ title }: { title: string }) {
  return <div className="editor-chapter-title">{title}</div>
}

function ChapterEditor({ slug, title, initialValue, onChange }: ChapterEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  // Keeps onChange current without recreating the view
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  useEffect(() => {
    const container = containerRef.current!
    // Clearing but not destroying avoids stacked DOM trees and keeps cursor/undo across switches
    while (container.firstChild) container.removeChild(container.firstChild)

    const views = getEditorViewCache()
    const cached = views.get(slug)

    if (cached) {
      container.appendChild(cached.dom)
    } else {
      const view = new EditorView({
        state: EditorState.create({
          doc: initialValue,
          extensions: [
            baseExtensions,
            editorTheme,
            headingHighlight,
            EditorView.updateListener.of((update) => {
              if (update.docChanged) onChangeRef.current(update.state.doc.toString())
            }),
          ],
        }),
        parent: container,
      })
      views.set(slug, view)
    }

    // editor-theme.ts disables .cm-scroller's own scrolling, so #editor-root scrolls instead
    document.getElementById('editor-root')?.scrollTo(0, 0)

    // View persists via cache; initialValue applies once, on first mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  return (
    <div className="editor-chapter">
      <ChapterTitle title={title} />
      <div ref={containerRef} />
    </div>
  )
}
