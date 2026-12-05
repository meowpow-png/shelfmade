import { type ComponentType } from 'react'
import createDebug from 'debug'
import { renderToStaticMarkup } from 'react-dom/server'

const debug = createDebug('shelfmade:preview-perf')

// Loaded via ssrLoadModule only, mirroring render-book.tsx/render-index.tsx
export function renderPreviewFrameBody(App: ComponentType) {
  // Times SSR render-to-string alone, isolated from pagination/fetch costs
  const start = performance.now()
  const html = renderToStaticMarkup(<App />)
  debug('ssr-render %dms', performance.now() - start)
  return html
}
