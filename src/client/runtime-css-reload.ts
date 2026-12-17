declare global {
  interface Window {
    __SHELFMADE_RUNTIME_CSS_RELOADS_HANDLED__?: number
  }
}

// Not guarded on hot.data: Vite prunes this hot.on() listener on every HMR update, so it must re-register each time
const hot = import.meta.hot
if (hot) {
  hot.on('shelfmade:runtime-css-changed', ({ file }: { file: string }) => {
    document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((link) => {
      if (!new URL(link.href).pathname.endsWith(`/${file}`)) return

      const url = new URL(link.href)
      url.searchParams.set('t', Date.now().toString())
      link.href = url.toString()
      window.__SHELFMADE_RUNTIME_CSS_RELOADS_HANDLED__ =
        (window.__SHELFMADE_RUNTIME_CSS_RELOADS_HANDLED__ ?? 0) + 1
    })
  })
}
