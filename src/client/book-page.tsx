import createDebug from 'debug'
import { lazy, Suspense } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ActivityBar } from '@/client/ActivityBar'
import { ChapterNav } from '@/client/ChapterNav'
import { getChaptersStore } from '@/client/chapters-store'
import { type EditorChapter, flushPendingSave, splitFrontmatter } from '@/client/editor-session'
import { getLiveSocket } from '@/client/live-socket'
import { getPreviewBridge } from '@/client/preview-bridge'
// Side-effect only - swaps the chrome CSS <link> hrefs in place on a runtime CSS edit
import '@/client/runtime-css-reload'
import { getSelectedChapterStore } from '@/client/selected-chapter-store'

const debug = createDebug('shelfmade:preview-perf')

// Dynamic import keeps CodeMirror out of book-page's eager chunk
const Editor = lazy(() => import('@/client/Editor').then((module) => ({ default: module.Editor })))

interface Previewer {
  chunker: { removePages(): void; pages: { removeListeners(): void }[] }
  polisher: { inserted: HTMLStyleElement[] }

  preview(content: Node, stylesheets: unknown[], renderTo: HTMLElement): Promise<unknown>

  removeStyles(doc?: Document): unknown[]
}

interface PreviewWindow extends Window {
  Paged: { Previewer: new () => Previewer }
}

declare global {
  interface Window {
    __SHELFMADE_BOOK_SLUG__: string
    __SHELFMADE_REMOUNT_DEBOUNCE_MS__: number
    __SHELFMADE_SAVE_DEBOUNCE_MS__: number
    __SHELFMADE_PREVIEW_DEBOUNCE_MS__: number
    __SHELFMADE_HMR_REMOUNT_SUPPRESS_WINDOW_MS__: number
    __SHELFMADE_CHAPTERS__: EditorChapter[]
    __SHELFMADE_CSS_RELOADS_HANDLED__?: number
    __SHELFMADE_CSS_CHANGES_RECEIVED__?: number
    __SHELFMADE_MOUNT_PUSHES_SETTLED__?: number
    __SHELFMADE_CHAPTER_REPAGINATIONS__?: Record<string, number>
  }
}

// Lets a test wait for "this chapter was repaginated" instead of polling display text
function notifyChapterRepaginated(slug: string) {
  const counts = (window.__SHELFMADE_CHAPTER_REPAGINATIONS__ ??= {})
  counts[slug] = (counts[slug] ?? 0) + 1
}

// Counts each requestMount call once its fate (applied or dropped as stale) is final
function notifyMountPushSettled() {
  window.__SHELFMADE_MOUNT_PUSHES_SETTLED__ = (window.__SHELFMADE_MOUNT_PUSHES_SETTLED__ ?? 0) + 1
}

const container = document.getElementById('book-root')

if (container) {
  scheduleMount(container)
}

// Guarded on hot.data so HMR remounts don't stack duplicate subscriptions
const previewBridgeHot = import.meta.hot
if (!previewBridgeHot?.data.previewBridgeWired) {
  if (previewBridgeHot) previewBridgeHot.data.previewBridgeWired = true
  // chapterSlug is the chapter this html was rendered for, not whatever's selected now
  getPreviewBridge().subscribe((html, sequence, chapterSlug) => {
    if (container) requestMount(container, html, sequence, false, chapterSlug)
  })
}

// Guarded on hot.data so HMR remounts don't stack duplicate subscriptions
const selectedChapterHot = import.meta.hot
if (!selectedChapterHot?.data.selectedChapterWired) {
  if (selectedChapterHot) selectedChapterHot.data.selectedChapterWired = true
  // Reuses the cached full-book html rather than re-fetching for a selection change alone
  getSelectedChapterStore().subscribe(() => {
    if (container)
      requestMount(container, getLastFullBookHtml(), getPreviewBridge().reserveSequence(), true)
  })
}

const editorContainer = document.getElementById('editor-root')
const chapterNavContainer = document.getElementById('chapter-nav-root')
const activityBarContainer = document.getElementById('activity-bar-root')

if (editorContainer) {
  mountEditor(editorContainer, chapterNavContainer, activityBarContainer)
}

// Guarded on hot.data so HMR remounts don't stack duplicate subscriptions
const chaptersHot = import.meta.hot
if (!chaptersHot?.data.chaptersWired) {
  if (chaptersHot) chaptersHot.data.chaptersWired = true
  // Tracks each slug's last-seen body so an on-disk edit to an already-cached chapter is noticed.
  // Frontmatter (e.g. a rename) is excluded since it never reaches the rendered preview.
  let knownBodyBySlug = new Map(
    getChaptersStore()
      .getSnapshot()
      .map((chapter) => [chapter.slug, splitFrontmatter(chapter.content).body]),
  )
  getChaptersStore().subscribe(() => {
    const cache = getPaginationCache()
    const nextChapters = getChaptersStore().getSnapshot()
    const nextBodyBySlug = new Map(
      nextChapters.map((chapter) => [chapter.slug, splitFrontmatter(chapter.content).body]),
    )

    nextChapters.forEach((chapter) => {
      const previousBody = knownBodyBySlug.get(chapter.slug)
      const nextBody = nextBodyBySlug.get(chapter.slug)
      if (!cache.has(chapter.slug)) {
        backgroundPaginateNewChapter(chapter.slug)
      } else if (previousBody !== undefined && previousBody !== nextBody) {
        // Selected chapter's own edit already repaginates via repaginate(); only catch up the rest
        if (chapter.slug !== getSelectedChapterStore().getSnapshot()) {
          cache.delete(chapter.slug)
          backgroundPaginateNewChapter(chapter.slug)
        }
      }
    })

    // Mirrors discardEditorView(slug): a deleted chapter's own cache entry can't be served stale
    knownBodyBySlug.forEach((_body, slug) => {
      if (!nextBodyBySlug.has(slug)) cache.delete(slug)
    })
    knownBodyBySlug = nextBodyBySlug

    // Covers create/delete/reorder/rename in one place, cheap even when nothing actually shifted
    propagateAllOffsets()
  })
}

// Not guarded on hot.data: Vite prunes this hot.on() listener on every HMR update, so it must re-register each time
const bookCssChangedHot = import.meta.hot
if (bookCssChangedHot) {
  bookCssChangedHot.on('shelfmade:book-css-changed', (payload: { slug: string }) => {
    if (payload.slug !== window.__SHELFMADE_BOOK_SLUG__ || !container) return
    // Marks enqueue into the shared compute queue, distinct from __SHELFMADE_CSS_RELOADS_HANDLED__'s completion signal
    window.__SHELFMADE_CSS_CHANGES_RECEIVED__ = (window.__SHELFMADE_CSS_CHANGES_RECEIVED__ ?? 0) + 1
    queueComputeWork(() => resetComputeFrame(container))
      .then(() => requestMount(container, undefined, getPreviewBridge().reserveSequence()))
      .then(() => {
        window.__SHELFMADE_CSS_RELOADS_HANDLED__ =
          (window.__SHELFMADE_CSS_RELOADS_HANDLED__ ?? 0) + 1
      })
      .catch((error: unknown) => console.error('Failed to reload book stylesheets:', error))
  })
}

// Guarded on hot.data so HMR remounts don't stack duplicate subscriptions
const chapterChangedHot = import.meta.hot
if (!chapterChangedHot?.data.chapterChangedWired) {
  if (chapterChangedHot) chapterChangedHot.data.chapterChangedWired = true
  // Replaces relying on Vite's own HMR for an on-disk chapter edit made outside the editor
  getLiveSocket().on('shelfmade:chapter-changed', (payload) => {
    const { slug } = payload as { slug: string }
    if (slug !== window.__SHELFMADE_BOOK_SLUG__ || !container) return
    scheduleMount(container)
    // Refetches chapters so the editor pane and its conflict banner pick up the on-disk edit too
    if (editorContainer) mountEditor(editorContainer, chapterNavContainer, activityBarContainer)
  })
}

const booksCrumb = document.querySelector<HTMLAnchorElement>('a.topbar-crumb')

if (booksCrumb) {
  wireBooksCrumb(booksCrumb)
}

// Self-accepting avoids Vite's full-page-reload fallback on chapter/config changes
if (import.meta.hot) {
  import.meta.hot.accept()
}

// Guarded on hot.data so HMR remounts don't stack duplicate listeners on the same link
function wireBooksCrumb(link: HTMLAnchorElement) {
  const hot = import.meta.hot
  if (hot) {
    if (hot.data.booksCrumbWired) return
    hot.data.booksCrumbWired = true
  }

  link.addEventListener('click', (event) => {
    event.preventDefault()
    flushPendingSave().finally(() => {
      window.location.href = link.href
    })
  })
}

// Cached on hot.data to avoid recreating roots on every remount.
function mountEditor(
  container: HTMLElement,
  chapterNavContainer: HTMLElement | null,
  activityBarContainer: HTMLElement | null,
) {
  const hot = import.meta.hot
  const root = hot ? (hot.data.editorRoot ??= createRoot(container)) : createRoot(container)
  const chapterNavRoot = chapterNavContainer
    ? hot
      ? (hot.data.chapterNavRoot ??= createRoot(chapterNavContainer))
      : createRoot(chapterNavContainer)
    : undefined
  const activityBarRoot = activityBarContainer
    ? hot
      ? (hot.data.activityBarRoot ??= createRoot(activityBarContainer))
      : createRoot(activityBarContainer)
    : undefined

  // window.__SHELFMADE_CHAPTERS__ is only fresh on this first call; later remounts need refetch
  if (!hot || !hot.data.editorMounted) {
    if (hot) hot.data.editorMounted = true
    getChaptersStore(window.__SHELFMADE_CHAPTERS__)
    renderEditor(root, chapterNavRoot, activityBarRoot)
    return
  }

  // Covers edits made outside the editor
  const chaptersStore = getChaptersStore()
  const sequence = chaptersStore.reserveSequence()
  fetchChapters(window.__SHELFMADE_BOOK_SLUG__).then((chapters) => {
    chaptersStore.set(chapters, sequence)
    renderEditor(root, chapterNavRoot, activityBarRoot)
  })
}

function renderEditor(
  root: Root,
  chapterNavRoot: Root | undefined,
  activityBarRoot: Root | undefined,
) {
  root.render(
    <Suspense fallback={<div className="editor-loading" />}>
      <Editor
        bookSlug={window.__SHELFMADE_BOOK_SLUG__}
        saveDebounceMs={window.__SHELFMADE_SAVE_DEBOUNCE_MS__}
        previewDebounceMs={window.__SHELFMADE_PREVIEW_DEBOUNCE_MS__}
      />
    </Suspense>,
  )
  chapterNavRoot?.render(<ChapterNav bookSlug={window.__SHELFMADE_BOOK_SLUG__} />)
  activityBarRoot?.render(<ActivityBar />)
}

function fetchChapters(bookSlug: string): Promise<EditorChapter[]> {
  return fetch(`/${bookSlug}-chapters`).then((response) => response.json())
}

function fetchPreviewBody(bookSlug: string): Promise<string> {
  return fetch(`/${bookSlug}-preview-body`).then((response) => response.text())
}

// Debounces saves into one remount; timer lives on hot.data since module scope resets on reload
function scheduleMount(container: HTMLElement) {
  const hot = import.meta.hot
  if (!hot) {
    requestMount(container, undefined, getPreviewBridge().reserveSequence())
    return
  }

  if (!hot.data.initialized) {
    hot.data.initialized = true
    requestMount(container, undefined, getPreviewBridge().reserveSequence())
    return
  }

  clearTimeout(hot.data.remountTimer)
  hot.data.remountTimer = setTimeout(() => {
    // Defers to a recent live edit instead of racing it
    if (
      Date.now() - getPreviewBridge().getLastLivePushAt() <
      window.__SHELFMADE_HMR_REMOUNT_SUPPRESS_WINDOW_MS__
    )
      return
    requestMount(container, undefined, getPreviewBridge().reserveSequence())
  }, window.__SHELFMADE_REMOUNT_DEBOUNCE_MS__)
}

// Fallback cache for when there's no import.meta.hot
let computeFramePromise: Promise<HTMLIFrameElement> | undefined
let displayFramePromise: Promise<HTMLIFrameElement> | undefined
let stylesheetsPromise: Promise<unknown[]> | undefined
let displayStyles: HTMLStyleElement[] | undefined

interface QueuedMount {
  html: string | undefined
  sequence: number
  isSwitch: boolean
  targetSlug: string | undefined
}

interface MountState {
  // The slug being computed right now, or undefined if nothing is mounting
  mountingSlug: string | undefined
  // A FIFO queue so a mount request already waiting is never overwritten by a later one
  pendingQueue: QueuedMount[]
  lastApplied: number
  appliedSequence: number
}

let mountState: MountState | undefined
let lastFullBookHtml: string | undefined

function getMountState(): MountState {
  const hot = import.meta.hot
  const initial: MountState = {
    mountingSlug: undefined,
    pendingQueue: [],
    lastApplied: -1,
    appliedSequence: -1,
  }
  return hot ? (hot.data.mountState ??= initial) : (mountState ??= initial)
}

// Lets a later-sequenced display write always win, even if an earlier-sequenced pass finishes last
function claimDisplayApplication(sequence: number): boolean {
  const state = getMountState()
  if (sequence < state.appliedSequence) return false
  state.appliedSequence = sequence
  return true
}

function getLastFullBookHtml(): string | undefined {
  const hot = import.meta.hot
  return hot ? hot.data.lastFullBookHtml : lastFullBookHtml
}

// Enough to redisplay a chapter on a cache hit, with no re-pagination
interface ChapterCacheEntry {
  pages: HTMLElement
  displayStyles: HTMLStyleElement[]
  pageCount: number
  previewer: Previewer
}

// Fallback cache for when there's no import.meta.hot
let modulePaginationCache: Map<string, ChapterCacheEntry> | undefined

// Keyed by chapter slug, the stable identity across edits and reorders
function getPaginationCache(): Map<string, ChapterCacheEntry> {
  const hot = import.meta.hot
  return hot
    ? (hot.data.paginationCache ??= new Map<string, ChapterCacheEntry>())
    : (modulePaginationCache ??= new Map<string, ChapterCacheEntry>())
}

// A chapter's absolute start page: the sum of every preceding chapter's own cached page count
function computeChapterOffset(slug: string): number {
  const cache = getPaginationCache()
  let offset = 0
  for (const chapter of getChaptersStore().getSnapshot()) {
    if (chapter.slug === slug) break
    offset += cache.get(chapter.slug)?.pageCount ?? 0
  }
  return offset
}

// Only a preceding chapter's page count feeds into this one's offset
function precedesInBookOrder(
  mountingSlug: string | undefined,
  targetSlug: string | undefined,
): boolean {
  if (!mountingSlug || !targetSlug) return false
  const slugs = getChaptersStore()
    .getSnapshot()
    .map((chapter) => chapter.slug)
  const mountingIndex = slugs.indexOf(mountingSlug)
  const targetIndex = slugs.indexOf(targetSlug)
  return mountingIndex !== -1 && targetIndex !== -1 && mountingIndex < targetIndex
}

// Swaps just the page token, leaving every other counter the same rule reset untouched
function withPageOffset(counterReset: string, offset: number): string {
  return counterReset.replace(/\bpage\s+-?\d+/, `page ${offset}`)
}

// Run before pages/its stylesheet are detached, so the live cascade's other counters are still readable
function cacheChapterPagination(
  computeWin: PreviewWindow,
  slug: string,
  pages: HTMLElement,
  displayStyles: HTMLStyleElement[],
  pageCount: number,
  previewer: Previewer,
) {
  const cache = getPaginationCache()
  // Safe to destroy only now: this slug's own prior entry is being replaced, so nothing else holds its pages
  cache.get(slug)?.previewer.chunker.removePages()
  cache.set(slug, { pages, displayStyles, pageCount, previewer })
  const resolved = computeWin.getComputedStyle(pages).counterReset
  pages.style.setProperty('counter-reset', withPageOffset(resolved, computeChapterOffset(slug)))
  notifyChapterRepaginated(slug)
}

// A pure arithmetic pass: no chapter is re-paginated, only its cached container's offset is patched
function propagateAllOffsets() {
  const cache = getPaginationCache()
  let offset = 0
  for (const chapter of getChaptersStore().getSnapshot()) {
    const entry = cache.get(chapter.slug)
    if (entry) {
      const current = entry.pages.style.getPropertyValue('counter-reset')
      entry.pages.style.setProperty('counter-reset', withPageOffset(current, offset))
    }
    offset += entry?.pageCount ?? 0
  }
}

// Polisher.add() re-fetches any href it's given, so this fetches the text once for every previewer to share
function ensureStylesheets(computeDoc: Document, newPreviewer: Previewer): Promise<unknown[]> {
  const hot = import.meta.hot
  // Caches the promise, not its awaited value, so concurrent chapter passes can't race past an unset cache
  if (hot) {
    hot.data.stylesheetsPromise ??= fetchStylesheets(computeDoc, newPreviewer)
    return hot.data.stylesheetsPromise
  }
  stylesheetsPromise ??= fetchStylesheets(computeDoc, newPreviewer)
  return stylesheetsPromise
}

// removeStyles() returns link hrefs as strings and inline <style> tags already as {url: text}
async function fetchStylesheets(computeDoc: Document, newPreviewer: Previewer): Promise<unknown[]> {
  // computeDoc already has these <link> tags loaded, so their text can be read off its CSSOM instead of fetched
  const loaded = new Map(
    Array.from(computeDoc.styleSheets, (sheet) => [sheet.href, sheet] as const).filter(
      ([href]) => href !== null,
    ),
  )
  const entries = newPreviewer.removeStyles(computeDoc.cloneNode(true) as Document)
  return Promise.all(
    entries.map(async (entry) => {
      if (typeof entry !== 'string') return entry
      const text =
        readStylesheetText(loaded.get(entry)) ??
        (await fetch(entry).then((response) => response.text()))
      return { [entry]: text }
    }),
  )
}

function readStylesheetText(sheet: CSSStyleSheet | undefined): string | undefined {
  if (!sheet) return undefined
  return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
}

// Forces the next getComputeFrame() to re-navigate, so even @import-pulled CSS comes in fresh
async function resetComputeFrame(container: HTMLElement) {
  const hot = import.meta.hot
  const oldFrame = await getComputeFrame(container)
  oldFrame.remove()

  if (hot) {
    hot.data.computeFramePromise = undefined
    hot.data.stylesheetsPromise = undefined
  } else {
    computeFramePromise = undefined
    stylesheetsPromise = undefined
  }
  getPaginationCache().clear()
}

// Styles swap in before pages do, so no style tag ever lands while a page is visible
function swapIntoDisplay(displayDoc: Document, pages: Node, styleSources: HTMLStyleElement[]) {
  const hot = import.meta.hot
  const domSwapStart = performance.now()

  // Old pages and styles are removed before new ones are inserted, so a style tag never applies to content still visible mid-swap
  displayDoc.body.replaceChildren()
  const oldDisplayStyles: HTMLStyleElement[] = (hot ? hot.data.displayStyles : displayStyles) ?? []
  oldDisplayStyles.forEach((style) => style.remove())
  const newDisplayStyles = styleSources.map((style) => {
    const copy = displayDoc.createElement('style')
    copy.textContent = style.textContent
    displayDoc.head.appendChild(copy)
    return copy
  })
  if (hot) {
    hot.data.displayStyles = newDisplayStyles
  } else {
    displayStyles = newDisplayStyles
  }
  displayDoc.adoptNode(pages)
  displayDoc.body.appendChild(pages)

  debug('dom-swap %dms', performance.now() - domSwapStart)
}

// Reused by both the full-book parse in repaginate() and a single new chapter's own background pass
function buildContentFragment(computeDoc: Document, html: string): DocumentFragment {
  const template = computeDoc.createElement('template')
  template.innerHTML = html
  const content = computeDoc.createDocumentFragment()
  content.append(
    ...Array.from(template.content.childNodes).map((node) => computeDoc.importNode(node, true)),
  )
  return content
}

// Avoids a late image resize racing the per-page resize observer after teardown
async function waitForImages(root: HTMLElement) {
  const images = Array.from(root.querySelectorAll('img'))
  await Promise.all(
    images.map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))),
  )
}

// Compute frame is one-shot and hidden, so pagedjs's resize-driven relayout never has a legitimate target
function disableResizeObserver(computeWin: PreviewWindow) {
  const marked = computeWin as unknown as {
    __resizeObserverDisabled?: boolean
    ResizeObserver: typeof ResizeObserver
  }
  if (marked.__resizeObserverDisabled) return
  marked.__resizeObserverDisabled = true
  marked.ResizeObserver.prototype.observe = () => {}
}

// Paginates one chapter in isolation and stores only its own cache entry
async function paginateChapterIntoCache(
  computeDoc: Document,
  computeWin: PreviewWindow,
  chapterSection: HTMLElement,
  slug: string,
) {
  disableResizeObserver(computeWin)
  const newPreviewer = new computeWin.Paged.Previewer()
  const activeStylesheets = await ensureStylesheets(computeDoc, newPreviewer)

  await waitForImages(chapterSection)

  const renderTarget = computeDoc.createElement('div')
  computeDoc.body.appendChild(renderTarget)
  await newPreviewer.preview(chapterSection, activeStylesheets, renderTarget)

  const pages = renderTarget.firstElementChild as HTMLElement | null
  if (!pages) {
    renderTarget.remove()
    return
  }

  const displayStyles = newPreviewer.polisher.inserted
  cacheChapterPagination(
    computeWin,
    slug,
    pages,
    displayStyles,
    newPreviewer.chunker.pages.length,
    newPreviewer,
  )

  // Silences each page's resize observer without removing its element, which removePages() would do and gut the cache
  newPreviewer.chunker.pages.forEach((page) => page.removeListeners())

  // Detached only now, so compute-frame passes for later chapters don't accumulate this one's CSS
  displayStyles.forEach((style) => style.remove())
  renderTarget.remove()
}

// Blocking: runs once per real page load, before anything is shown
async function populateChapterCache(
  computeDoc: Document,
  computeWin: PreviewWindow,
  content: DocumentFragment,
) {
  const chapterSections = Array.from(content.querySelectorAll<HTMLElement>('[data-chapter-slug]'))

  for (const chapterSection of chapterSections) {
    await paginateChapterIntoCache(
      computeDoc,
      computeWin,
      chapterSection,
      chapterSection.dataset.chapterSlug!,
    )
  }
}

// Fallback for when there's no import.meta.hot
let moduleComputeQueue: Promise<unknown> | undefined

// Serializes every compute-frame pass (mount or background) so no two previewer instances ever run at once
function queueComputeWork<T>(work: () => Promise<T>): Promise<T> {
  const hot = import.meta.hot
  const queue = (hot ? hot.data.computeQueue : moduleComputeQueue) ?? Promise.resolve()
  const next = queue.then(work, work)
  const settled = next.catch(() => undefined)
  if (hot) {
    hot.data.computeQueue = settled
  } else {
    moduleComputeQueue = settled
  }
  return next
}

// Non-blocking: a brand-new chapter gets a cache entry without the user waiting on it
function backgroundPaginateNewChapter(slug: string) {
  if (!container) return
  queueComputeWork(() => paginateNewChapterWork(container, slug)).catch((error: unknown) =>
    console.error(`Failed to background-paginate new chapter "${slug}":`, error),
  )
}

async function paginateNewChapterWork(container: HTMLElement, slug: string) {
  const computeFrame = await getComputeFrame(container)
  const computeDoc = computeFrame.contentDocument!
  const computeWin = computeFrame.contentWindow as unknown as PreviewWindow
  const html = await fetchPreviewBody(window.__SHELFMADE_BOOK_SLUG__)
  const content = buildContentFragment(computeDoc, html)
  const chapterSection = content.querySelector<HTMLElement>(
    `[data-chapter-slug="${CSS.escape(slug)}"]`,
  )
  if (!chapterSection) return
  await paginateChapterIntoCache(computeDoc, computeWin, chapterSection, slug)
}

// A cache-hit switch needs no compute-frame work, so it skips the shared queue and applies directly
function applyCachedSwitch(container: HTMLElement, entry: ChapterCacheEntry, sequence: number) {
  getDisplayFrame(container)
    .then((displayFrame) => {
      if (!claimDisplayApplication(sequence)) return
      swapIntoDisplay(displayFrame.contentDocument!, entry.pages, entry.displayStyles)
    })
    .finally(notifyMountPushSettled)
}

// Coalesces mounts so repaginate() never races itself; drops a call whose sequence is older than one already applied
function requestMount(
  container: HTMLElement,
  html: string | undefined,
  sequence: number,
  isSwitch = false,
  targetSlug?: string,
) {
  const state = getMountState()

  if (sequence < state.lastApplied) {
    notifyMountPushSettled()
    return
  }
  state.lastApplied = sequence

  const selectedSlug = getSelectedChapterStore().getSnapshot()

  // Skip the fast path if the in-flight chapter precedes this one, since its offset isn't final yet
  if (
    isSwitch &&
    state.mountingSlug !== selectedSlug &&
    !precedesInBookOrder(state.mountingSlug, selectedSlug)
  ) {
    const cachedEntry = selectedSlug ? getPaginationCache().get(selectedSlug) : undefined
    if (cachedEntry) {
      applyCachedSwitch(container, cachedEntry, sequence)
      return
    }
  }

  if (state.mountingSlug !== undefined) {
    state.pendingQueue.push({ html, sequence, isSwitch, targetSlug })
    return
  }

  state.mountingSlug = targetSlug ?? selectedSlug
  queueComputeWork(() => mount(container, html, sequence, targetSlug)).finally(() => {
    state.mountingSlug = undefined
    notifyMountPushSettled()
    // Drain past any queued items that went stale while this mount was in flight
    while (state.pendingQueue.length > 0) {
      const next = state.pendingQueue.shift()!
      if (next.sequence < state.lastApplied) {
        notifyMountPushSettled()
        continue
      }
      requestMount(container, next.html, next.sequence, next.isSwitch, next.targetSlug)
      break
    }
  })
}

async function mount(
  container: HTMLElement,
  html: string | undefined,
  sequence: number,
  targetSlug?: string,
) {
  const [computeFrame, displayFrame] = await Promise.all([
    getComputeFrame(container),
    getDisplayFrame(container),
  ])

  await repaginate(computeFrame, displayFrame, sequence, html, targetSlug)
  // display:block avoids default inline's baseline descender gap, which overflowed the page
  displayFrame.style.cssText = 'display: block; width: 100%; height: 100%; border: 0;'
  container.style.visibility = ''
}

// Paginates in the hidden compute frame then moves the result to the display frame; pushedHtml skips the fetch
async function repaginate(
  computeFrame: HTMLIFrameElement,
  displayFrame: HTMLIFrameElement,
  sequence: number,
  pushedHtml?: string,
  targetSlug?: string,
) {
  const computeDoc = computeFrame.contentDocument!
  const computeWin = computeFrame.contentWindow as unknown as PreviewWindow
  const displayDoc = displayFrame.contentDocument!
  const hot = import.meta.hot

  // Times the whole repaginate() pass
  const repaginateStart = performance.now()

  const cache = getPaginationCache()
  const selectedSlug = getSelectedChapterStore().getSnapshot()
  // The chapter to paginate/cache; only display it if it's still the one on screen
  const effectiveSlug = targetSlug ?? selectedSlug

  const html = pushedHtml ?? (await fetchPreviewBody(window.__SHELFMADE_BOOK_SLUG__))
  if (hot) {
    hot.data.lastFullBookHtml = html
  } else {
    lastFullBookHtml = html
  }

  // Times html-string -> DOM-fragment build alone
  const fragmentBuildStart = performance.now()
  const content = buildContentFragment(computeDoc, html)
  debug('fragment-build %dms', performance.now() - fragmentBuildStart)

  // First real page load: every chapter is paginated before any of them is shown
  const coldLoad = cache.size === 0
  if (coldLoad) {
    await populateChapterCache(computeDoc, computeWin, content)
  }

  // Scopes pagination to the chapter being edited/viewed, not the whole book
  const cachedEntry = effectiveSlug ? cache.get(effectiveSlug) : undefined

  if (coldLoad && cachedEntry) {
    if (effectiveSlug === selectedSlug && claimDisplayApplication(sequence)) {
      swapIntoDisplay(displayDoc, cachedEntry.pages, cachedEntry.displayStyles)
    }
    debug('repaginate-total %dms', performance.now() - repaginateStart)
    return
  }

  const chapterSection = effectiveSlug
    ? content.querySelector<HTMLElement>(`[data-chapter-slug="${CSS.escape(effectiveSlug)}"]`)
    : null
  const previewContent: Node = chapterSection ?? content

  disableResizeObserver(computeWin)
  const newPreviewer = new computeWin.Paged.Previewer()
  const activeStylesheets = await ensureStylesheets(computeDoc, newPreviewer)

  const renderTarget = computeDoc.createElement('div')
  computeDoc.body.appendChild(renderTarget)

  // Times pagedjs's own pagination pass alone
  const paginationStart = performance.now()
  await newPreviewer.preview(previewContent, activeStylesheets, renderTarget)
  debug('pagination %dms', performance.now() - paginationStart)

  const pages = renderTarget.firstElementChild as HTMLElement | null
  if (!pages) {
    renderTarget.remove()
    return
  }

  // A whole-book pass with no chapter selected yet owns no cache slot, so it needs its own cleanup path
  const cached = Boolean(effectiveSlug && chapterSection)

  // Overwrites only this slug's entry, so an edit can't leave any other chapter's cache stale
  if (effectiveSlug && chapterSection) {
    cacheChapterPagination(
      computeWin,
      effectiveSlug,
      pages,
      newPreviewer.polisher.inserted,
      newPreviewer.chunker.pages.length,
      newPreviewer,
    )
    // This chapter's own page count may have just changed, shifting every later chapter's start page
    propagateAllOffsets()

    // Silences this pass's own resize observer without removing its element, which removePages() would do and gut the cache
    newPreviewer.chunker.pages.forEach((page) => page.removeListeners())
  }

  renderTarget.remove()
  // A push for a chapter the user has since switched away from updates the cache only, never the display
  const displayed = effectiveSlug === selectedSlug && claimDisplayApplication(sequence)
  if (displayed) {
    swapIntoDisplay(displayDoc, pages, newPreviewer.polisher.inserted)
  } else if (!cached) {
    // Neither cached nor displayed: nothing references these pages, so they're safe to fully destroy
    newPreviewer.chunker.removePages()
  }
  // Detached now rather than deferred, so the compute frame's <head> never accumulates a superseded pass's styles
  newPreviewer.polisher.inserted.forEach((style) => style.remove())
  debug('repaginate-total %dms', performance.now() - repaginateStart)
}

// Cached on hot.data under HMR so edits reuse the same booted pagedjs instance
function getComputeFrame(container: HTMLElement): Promise<HTMLIFrameElement> {
  const hot = import.meta.hot
  return hot
    ? (hot.data.computeFramePromise ??= createComputeFrame(container))
    : (computeFramePromise ??= createComputeFrame(container))
}

// Boots pagedjs once per session; never moved or recreated after creation
function createComputeFrame(container: HTMLElement): Promise<HTMLIFrameElement> {
  return new Promise((resolveReady) => {
    const frame = document.createElement('iframe')
    // opacity:0, not visibility:hidden, which throttles rAF inside the iframe
    frame.style.cssText =
      'position: fixed; top: 0; left: 0; width: 1px; height: 1px; opacity: 0; border: 0;'
    container.appendChild(frame)
    frame.src = `/${window.__SHELFMADE_BOOK_SLUG__}-preview-frame`
    // Attached after src is set, so it catches the
    // real navigation's load, not the initial about:blank one
    frame.addEventListener('load', () => resolveReady(frame), { once: true })
  })
}

// Cached on hot.data under HMR; this is the frame actually shown to the user
function getDisplayFrame(container: HTMLElement): Promise<HTMLIFrameElement> {
  const hot = import.meta.hot
  return hot
    ? (hot.data.displayFramePromise ??= createDisplayFrame(container))
    : (displayFramePromise ??= createDisplayFrame(container))
}

function createDisplayFrame(container: HTMLElement): Promise<HTMLIFrameElement> {
  return new Promise((resolveReady) => {
    const frame = document.createElement('iframe')
    frame.style.cssText =
      'position: absolute; inset: 0; width: 100%; height: 100%; border: 0; visibility: hidden;'
    container.appendChild(frame)
    frame.src = `/${window.__SHELFMADE_BOOK_SLUG__}-display-frame`
    frame.addEventListener('load', () => resolveReady(frame), { once: true })
  })
}
