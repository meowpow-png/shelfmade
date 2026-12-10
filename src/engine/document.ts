import { resolve } from 'node:path'

import { linkedStylesheets } from '@/engine/assets'
import { type PageSize } from '@/engine/page-format'
import { PACKAGE_ROOT } from '@/package-root'

// Mirrors index.html's own <link> tags, so a chrome CSS change there doesn't drift from here
const INDEX_CHROME_CSS = linkedStylesheets(resolve(PACKAGE_ROOT, 'src/client/index.html'))

interface DocumentOptions {
  title: string
  lang: string
  pageSize: PageSize
  stylesheets: string[]
  // Loaded media="screen" so pagedjs's stylesheet reprocessing never touches them
  screenStylesheets?: string[]
  // False for a frame that'll run its own manual Previewer - the two can't coexist
  autoPaginate?: boolean
  // False for a frame that only displays already-paginated content, no pagedjs/plugins needed
  includeScripts?: boolean
}

export function renderDocument(
  {
    title,
    lang,
    pageSize,
    stylesheets,
    screenStylesheets = [],
    autoPaginate = true,
    includeScripts = true,
  }: DocumentOptions,
  body: string,
) {
  const links = stylesheets.map((href) => `    <link rel="stylesheet" href="${href}" />`).join('\n')
  const screenLinks = screenStylesheets
    .map((href) => `    <link rel="stylesheet" href="${href}" media="screen" />`)
    .join('\n')
  const pagedConfig = autoPaginate
    ? '{ after: () => { window.PAGED_READY = true } }'
    : '{ after: () => { window.PAGED_READY = true }, auto: false }'
  // Firefox throttles rAF to ~1fps in this hidden frame,
  // stalling pagination - use setTimeout instead
  const rafOverride = !autoPaginate
    ? `    <script>
      window.requestAnimationFrame = function(cb) { return setTimeout(function() { cb(performance.now()); }, 0); };
    </script>\n`
    : ''
  const scripts = includeScripts
    ? `${rafOverride}    <script>window.PagedConfig = ${pagedConfig};</script>
    <script src="shelfmade/vendor/paged.polyfill.min.js"></script>
    <script src="shelfmade/pagination/break-token.js"></script>
    <script src="shelfmade/pagination/measurement.js"></script>
    <script src="shelfmade/pagination/rendered-elements.js"></script>
    <script src="shelfmade/pagination/protect-paragraph-ending.js"></script>
    <script src="shelfmade/pagination/keep-heading-with-paragraph.js"></script>
    <script src="shelfmade/pagination/keep-hyphenated-word-together.js"></script>
    <script src="shelfmade/pagination/min-widow-lines.js"></script>
    <script src="shelfmade/pagination/min-orphan-lines.js"></script>
    <script src="shelfmade/pagination/break-token-dispatch.js"></script>
    <script src="shelfmade/pagination/pagination-rules.js"></script>`
    : ''

  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <title>${title}</title>
    <link rel="stylesheet" href="shelfmade/tokens.css" />
    <link rel="stylesheet" href="shelfmade/pagination/pagination.css" />
    <style>${renderPageSize(pageSize)}</style>
${links}
    <link rel="stylesheet" href="shelfmade/preview.css" media="screen" />
${screenLinks}
${scripts}
  </head>
  <body>${body}</body>
</html>
`
}

export function renderIndex(body: string) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Books</title>
${INDEX_CHROME_CSS.map((file) => `    <link rel="stylesheet" href="shelfmade/${file}" />`).join('\n')}
  </head>
  <body>
    ${renderTopbar([{ label: 'Books' }])}
    ${body}
  </body>
</html>
`
}

// Sits between runtime and book stylesheets: overrides the runtime default,
// but book styles can still override this
function renderPageSize({ width, height }: PageSize) {
  return `:root { --page-width: ${width}; --page-height: ${height}; } @page { size: ${width} ${height}; }`
}

export function renderTopbar(crumbs: { label: string; href?: string }[]) {
  const trail = crumbs
    .map(({ label, href }) =>
      href
        ? `<a class="topbar-crumb" href="${href}">${label}</a>`
        : `<span class="topbar-crumb">${label}</span>`,
    )
    .join('<span class="topbar-crumb-separator">›</span>')

  return `<div class="topbar">
      <p class="topbar-wordmark">Shelfmade</p>
      <div class="topbar-divider"></div>
      <div class="topbar-crumbs">${trail}</div>
    </div>`
}
