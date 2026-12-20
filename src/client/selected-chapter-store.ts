// Lets Editor.tsx and ChapterNav.tsx share selection across their separate React roots.
const hot = import.meta.hot

function createSelectedChapterStore() {
  let selectedSlug: string | undefined
  // Captured at selection time so Editor.tsx can detect an edit that lands before it mounts a buffer
  let selectionContent: string | undefined
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => selectedSlug,
    // undefined if slug doesn't match the current selection, so a stale read can't produce a false conflict
    getSelectionContent: (slug: string) => (slug === selectedSlug ? selectionContent : undefined),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(slug: string, content: string) {
      selectedSlug = slug
      selectionContent = content
      listeners.forEach((listener) => listener())
    },
  }
}

let moduleSelectedChapterStore: ReturnType<typeof createSelectedChapterStore> | undefined

export function getSelectedChapterStore(): ReturnType<typeof createSelectedChapterStore> {
  if (hot) return (hot.data.selectedChapterStore ??= createSelectedChapterStore())
  return (moduleSelectedChapterStore ??= createSelectedChapterStore())
}
