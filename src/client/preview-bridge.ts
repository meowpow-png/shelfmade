// Lets Editor.tsx push rendered HTML to book-page.tsx without a circular import between them.
const hot = import.meta.hot

function createPreviewBridge() {
  const listeners = new Set<(html: string, sequence: number, chapterSlug?: string) => void>()
  let sequence = 0
  let lastLivePushAt = 0
  return {
    subscribe(listener: (html: string, sequence: number, chapterSlug?: string) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // Sequence reflects send order, not resolve order; chapterSlug is the chapter this was rendered for
    push(html: string, sequence: number, chapterSlug?: string) {
      listeners.forEach((listener) => listener(html, sequence, chapterSlug))
    },
    // Shared by every mount trigger (live edit, HMR remount, chapter switch) on one clock
    reserveSequence(): number {
      return ++sequence
    },
    // Marks a live-edit push only; the HMR-remount path defers to this instead of comparing sequence
    markLivePush() {
      lastLivePushAt = Date.now()
    },
    getLastLivePushAt(): number {
      return lastLivePushAt
    },
  }
}

let modulePreviewBridge: ReturnType<typeof createPreviewBridge> | undefined

export function getPreviewBridge(): ReturnType<typeof createPreviewBridge> {
  if (hot) return (hot.data.previewBridge ??= createPreviewBridge())
  return (modulePreviewBridge ??= createPreviewBridge())
}
