// Lets Editor.tsx push rendered HTML to book-page.tsx without a circular import between them.
const hot = import.meta.hot

function createPreviewBridge() {
  const listeners = new Set<
    (html: string, sequence: number, chapterSlug?: string, body?: string) => void
  >()
  let sequence = 0
  // Keyed per chapter so a live push in one chapter never suppresses another's remount
  const lastLivePushAtBySlug = new Map<string, number>()
  return {
    subscribe(
      listener: (html: string, sequence: number, chapterSlug?: string, body?: string) => void,
    ) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // Sequence reflects send order, not resolve order; body is the exact source this html was rendered from
    push(html: string, sequence: number, chapterSlug?: string, body?: string) {
      listeners.forEach((listener) => listener(html, sequence, chapterSlug, body))
    },
    // Shared by every mount trigger (live edit, HMR remount, chapter switch) on one clock
    reserveSequence(): number {
      return ++sequence
    },
    // Marks a live-edit push only; the HMR-remount path defers to this instead of comparing sequence
    markLivePush(chapterSlug: string) {
      lastLivePushAtBySlug.set(chapterSlug, Date.now())
    },
    getLastLivePushAt(chapterSlug: string): number {
      return lastLivePushAtBySlug.get(chapterSlug) ?? 0
    },
  }
}

let modulePreviewBridge: ReturnType<typeof createPreviewBridge> | undefined

export function getPreviewBridge(): ReturnType<typeof createPreviewBridge> {
  if (hot) return (hot.data.previewBridge ??= createPreviewBridge())
  return (modulePreviewBridge ??= createPreviewBridge())
}
