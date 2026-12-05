// Lets Editor.tsx push rendered HTML to book-page.tsx without a circular import between them.
const hot = import.meta.hot

function createPreviewBridge() {
  const listeners = new Set<(html: string) => void>()
  return {
    subscribe(listener: (html: string) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    push(html: string) {
      listeners.forEach((listener) => listener(html))
    },
  }
}

let modulePreviewBridge: ReturnType<typeof createPreviewBridge> | undefined

export function getPreviewBridge(): ReturnType<typeof createPreviewBridge> {
  if (hot) return (hot.data.previewBridge ??= createPreviewBridge())
  return (modulePreviewBridge ??= createPreviewBridge())
}
