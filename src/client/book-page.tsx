import createDebug from 'debug'
import { createRoot, type Root } from 'react-dom/client'

import { ActivityBar } from '@/client/ActivityBar'
import { ChapterNav } from '@/client/ChapterNav'
import { getChaptersStore } from '@/client/chapters-store'
import { Editor, flushPendingSave, type EditorChapter } from '@/client/Editor'
import { getPreviewBridge } from '@/client/preview-bridge'
import { getSelectedChapterStore } from '@/client/selected-chapter-store'
// Side-effect only - keeps chapter edits in Vite's module graph so HMR fires, see that file
import '@/client/resolve-book'

const debug = createDebug('shelfmade:preview-perf')

// Outlasts a save's own HMR echo, which reserves its sequence too late to compare fairly
const HMR_REMOUNT_SUPPRESS_WINDOW_MS = 1000

interface Previewer {
  preview(content: Node, stylesheets: unknown[], renderTo: HTMLElement): Promise<unknown>
  removeStyles(doc?: Document): unknown[]
  chunker: { removePages(): void }
  polisher: { inserted: HTMLStyleElement[] }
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
    __SHELFMADE_CHAPTERS__: EditorChapter[]
  }
}

const container = document.getElementById('book-root')

if (container) {
  scheduleMount(container)
}

// Guarded on hot.data so HMR remounts don't stack duplicate subscriptions
const previewBridgeHot = import.meta.hot
if (!previewBridgeHot?.data.previewBridgeWired) {
  if (previewBridgeHot) previewBridgeHot.data.previewBridgeWired = true
  // sequence was reserved when the push was sent; requestMount uses it to judge staleness
  getPreviewBridge().subscribe((html, sequence) => {
    if (container) requestMount(container, html, sequence)
  })
}

// Guarded on hot.data so HMR remounts don't stack duplicate subscriptions
const selectedChapterHot = import.meta.hot
if (!selectedChapterHot?.data.selectedChapterWired) {
  if (selectedChapterHot) selectedChapterHot.data.selectedChapterWired = true
  // Reuses the cached full-book html rather than re-fetching for a selection change alone
  getSelectedChapterStore().subscribe(() => {
    if (container)
      requestMount(container, getLastFullBookHtml(), getPreviewBridge().reserveSequence())
  })
}

const editorContainer = document.getElementById('editor-root')
const chapterNavContainer = document.getElementById('chapter-nav-root')
const activityBarContainer = document.getElementById('activity-bar-root')

if (editorContainer) {
  mountEditor(editorContainer, chapterNavContainer, activityBarContainer)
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
    <Editor
      bookSlug={window.__SHELFMADE_BOOK_SLUG__}
      saveDebounceMs={window.__SHELFMADE_SAVE_DEBOUNCE_MS__}
      previewDebounceMs={window.__SHELFMADE_PREVIEW_DEBOUNCE_MS__}
    />,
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
    if (Date.now() - getPreviewBridge().getLastLivePushAt() < HMR_REMOUNT_SUPPRESS_WINDOW_MS) return
    requestMount(container, undefined, getPreviewBridge().reserveSequence())
  }, window.__SHELFMADE_REMOUNT_DEBOUNCE_MS__)
}

// Fallback cache for when there's no import.meta.hot
let computeFramePromise: Promise<HTMLIFrameElement> | undefined
let displayFramePromise: Promise<HTMLIFrameElement> | undefined
let stylesheets: unknown[] | undefined
let previewer: Previewer | undefined
let displayStyles: HTMLStyleElement[] | undefined
let mountState:
  | {
      mounting: boolean
      pending: boolean
      pendingHtml?: string
      pendingSequence?: number
      lastApplied: number
    }
  | undefined
let lastFullBookHtml: string | undefined

function getLastFullBookHtml(): string | undefined {
  const hot = import.meta.hot
  return hot ? hot.data.lastFullBookHtml : lastFullBookHtml
}

// Coalesces mounts so repaginate() never races itself; drops a call whose sequence is older than one already applied
function requestMount(container: HTMLElement, html: string | undefined, sequence: number) {
  const hot = import.meta.hot
  const state = hot
    ? (hot.data.mountState ??= { mounting: false, pending: false, lastApplied: -1 })
    : (mountState ??= { mounting: false, pending: false, lastApplied: -1 })

  if (sequence < state.lastApplied) return
  state.lastApplied = sequence

  if (state.mounting) {
    state.pending = true
    state.pendingSequence = sequence
    // A pushed html is fresher than anything a coalesced fetch-based rerun would read
    if (html !== undefined) state.pendingHtml = html
    return
  }

  state.mounting = true
  mount(container, html).finally(() => {
    state.mounting = false
    if (state.pending) {
      const pendingHtml = state.pendingHtml
      const pendingSequence = state.pendingSequence!
      state.pending = false
      state.pendingHtml = undefined
      state.pendingSequence = undefined
      requestMount(container, pendingHtml, pendingSequence)
    }
  })
}

async function mount(container: HTMLElement, html?: string) {
  const [computeFrame, displayFrame] = await Promise.all([
    getComputeFrame(container),
    getDisplayFrame(container),
  ])

  await repaginate(computeFrame, displayFrame, html)
  // display:block avoids default inline's baseline descender gap, which overflowed the page
  displayFrame.style.cssText = 'display: block; width: 100%; height: 100%; border: 0;'
  container.style.visibility = ''
}

// Paginates in the hidden compute frame then moves the result to the display frame; pushedHtml skips the fetch
async function repaginate(
  computeFrame: HTMLIFrameElement,
  displayFrame: HTMLIFrameElement,
  pushedHtml?: string,
) {
  const computeDoc = computeFrame.contentDocument!
  const computeWin = computeFrame.contentWindow as unknown as PreviewWindow
  const displayDoc = displayFrame.contentDocument!
  const hot = import.meta.hot

  // Times the whole repaginate() pass
  const repaginateStart = performance.now()

  const html = pushedHtml ?? (await fetchPreviewBody(window.__SHELFMADE_BOOK_SLUG__))
  if (hot) {
    hot.data.lastFullBookHtml = html
  } else {
    lastFullBookHtml = html
  }

  // Times html-string -> DOM-fragment build alone
  const fragmentBuildStart = performance.now()
  const template = computeDoc.createElement('template')
  template.innerHTML = html
  const content = computeDoc.createDocumentFragment()
  content.append(
    ...Array.from(template.content.childNodes).map((node) => computeDoc.importNode(node, true)),
  )
  debug('fragment-build %dms', performance.now() - fragmentBuildStart)

  // Scopes pagination to the chapter being edited/viewed, not the whole book
  const selectedSlug = getSelectedChapterStore().getSnapshot()
  const chapterSection = selectedSlug
    ? content.querySelector<HTMLElement>(`[data-chapter-slug="${CSS.escape(selectedSlug)}"]`)
    : null
  const previewContent: Node = chapterSection ?? content

  const newPreviewer = new computeWin.Paged.Previewer()
  // A clone, not the live computeDoc - removeStyles() strips it in place
  if (hot) {
    hot.data.stylesheets ??= newPreviewer.removeStyles(computeDoc.cloneNode(true) as Document)
  } else {
    stylesheets ??= newPreviewer.removeStyles(computeDoc.cloneNode(true) as Document)
  }
  const activeStylesheets: unknown[] = hot ? hot.data.stylesheets : stylesheets!

  const renderTarget = computeDoc.createElement('div')
  computeDoc.body.appendChild(renderTarget)

  // Times pagedjs's own pagination pass alone
  const paginationStart = performance.now()
  await newPreviewer.preview(previewContent, activeStylesheets, renderTarget)
  debug('pagination %dms', performance.now() - paginationStart)

  // Compute frame is always hidden, so cleaning up its own previous pass never flickers
  const oldPreviewer: Previewer | undefined = hot ? hot.data.previewer : previewer
  oldPreviewer?.chunker.removePages()
  oldPreviewer?.polisher.inserted.forEach((style) => style.remove())
  if (hot) {
    hot.data.previewer = newPreviewer
  } else {
    previewer = newPreviewer
  }

  const pages = renderTarget.firstElementChild
  renderTarget.remove()
  if (!pages) return

  // Times the final DOM-swap alone
  const domSwapStart = performance.now()

  // Old pages, then old styles, then new styles,
  // then new pages - no style tag ever lands while a page is visible
  displayDoc.body.replaceChildren()
  const oldDisplayStyles: HTMLStyleElement[] = (hot ? hot.data.displayStyles : displayStyles) ?? []
  oldDisplayStyles.forEach((style) => style.remove())
  const newDisplayStyles = newPreviewer.polisher.inserted.map((style) => {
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
