import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type ViteDevServer } from 'vite'

import { RUNTIME_ASSET_RELOAD_DEBOUNCE_MS } from '@/server/watch'
import { expect, runtimeOverridePort, test } from './test'

// Read straight from source so a regression resolving against the override still fails this
const REAL_TOKENS_CSS = resolve(__dirname, '../../../src/runtime/tokens.css')

function runtimeProbeDir(sandbox: { root: string }): string {
  const dir = join(sandbox.root, '__runtime_probe__')
  mkdirSync(dir, { recursive: true })
  return dir
}

// Forwards sends through, so anything that depends on the message reaching the client still works
function spyOnSend(server: ViteDevServer) {
  const sent: unknown[] = []
  const original = server.ws.send.bind(server.ws)
  server.ws.send = ((...args: Parameters<typeof original>) => {
    sent.push(args[0])
    return original(...args)
  }) as typeof original

  return { restore: () => (server.ws.send = original), sent }
}

function countFullReloads(sent: unknown[]): number {
  return sent.filter((message) => (message as { type?: string }).type === 'full-reload').length
}

test.use({
  editorServerOptions: { portBase: runtimeOverridePort(), runtimeDir: runtimeProbeDir },
})

test('opens the book with an isolated runtime directory', async ({ openBook, page }) => {
  await openBook('field-notes')

  await expect(page.locator('#book-root')).toBeVisible()
})

// The override only isolates what the watcher watches; actual asset requests must still serve the real file
test('static runtime assets still serve from the real directory, not the watcher-only override', async ({
  editorBaseURL,
  request,
}) => {
  const response = await request.get(`${editorBaseURL}/shelfmade/tokens.css`)

  expect(response.status()).toBe(200)
  expect(await response.text()).toBe(readFileSync(REAL_TOKENS_CSS, 'utf-8'))
})

test('a runtime asset change reloads the page', async ({ openBook, page, sandbox }) => {
  await openBook('field-notes')

  const reloaded = page.waitForEvent('load')
  writeFileSync(join(runtimeProbeDir(sandbox), 'probe.css'), '/* probe */')

  await reloaded
})

test('a burst of changes only reloads once', async ({ editorServer, sandbox }) => {
  // The browser can only ever show one reload regardless of how many fire, so spy on send instead
  const { restore, sent } = spyOnSend(editorServer.server)

  try {
    // Emitted directly; real fs writes are too timing-dependent to reliably land in one debounce window
    const probePath = join(runtimeProbeDir(sandbox), 'burst.css')
    for (let i = 0; i < 4; i++) {
      editorServer.server.watcher.emit('all', 'change', probePath)
    }

    await expect.poll(() => countFullReloads(sent) > 0).toBe(true)
    // Confirms no second reload follows within the debounce window
    await new Promise((resolveWait) => setTimeout(resolveWait, RUNTIME_ASSET_RELOAD_DEBOUNCE_MS))
  } finally {
    restore()
  }

  expect(countFullReloads(sent)).toBe(1)
})

function countRuntimeCssEvents(sent: unknown[], file: string): number {
  return sent.filter(
    (message) =>
      (message as { type?: string; event?: string; data?: { file?: string } }).type === 'custom' &&
      (message as { event?: string }).event === 'shelfmade:runtime-css-changed' &&
      (message as { data?: { file?: string } }).data?.file === file,
  ).length
}

test('a chrome CSS filename inside the runtime directory sends a custom event instead of a full reload', async ({
  editorServer,
  sandbox,
}) => {
  // These load via <link> in book.html/index.html; the client swaps the href in place, see runtime-css-reload.ts
  const { restore, sent } = spyOnSend(editorServer.server)

  try {
    const tokensPath = join(runtimeProbeDir(sandbox), 'tokens.css')
    editorServer.server.watcher.emit('all', 'change', tokensPath)

    await expect.poll(() => countRuntimeCssEvents(sent, 'tokens.css') > 0).toBe(true)
    // Confirms no second event follows within the debounce window
    await new Promise((resolveWait) => setTimeout(resolveWait, RUNTIME_ASSET_RELOAD_DEBOUNCE_MS))
  } finally {
    restore()
  }

  expect(countRuntimeCssEvents(sent, 'tokens.css')).toBe(1)
  expect(countFullReloads(sent)).toBe(0)
})

test('a change outside the runtime directory does not trigger a full reload', async ({
  editorServer,
  sandbox,
}) => {
  // A real chapter edit never reaches this path; the conflict banner uses a separate mechanism
  const { restore, sent } = spyOnSend(editorServer.server)

  try {
    const chapterPath = join(sandbox.root, 'books', 'field-notes', 'content', 'chapter-1.mdx')
    editorServer.server.watcher.emit('all', 'change', chapterPath)

    // No positive signal to await: outlasts the debounce window to confirm a reload never fires
    await new Promise((resolveWait) =>
      setTimeout(resolveWait, RUNTIME_ASSET_RELOAD_DEBOUNCE_MS * 2),
    )
  } finally {
    restore()
  }

  expect(countFullReloads(sent)).toBe(0)
})
