import { writeFileSync } from 'node:fs'
import { WebSocket } from 'ws'

import { CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS } from '@/server/watch'
import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'

interface LiveEvent {
  event: string
  data: unknown
}

function connectLiveSocket(baseURL: string): Promise<WebSocket> {
  const socket = new WebSocket(`${baseURL.replace('http', 'ws')}/shelfmade-live`)
  return new Promise((resolveOpen, rejectOpen) => {
    socket.once('open', () => resolveOpen(socket))
    socket.once('error', rejectOpen)
  })
}

function nextLiveEvent(socket: WebSocket): Promise<LiveEvent> {
  return new Promise((resolveMessage) => {
    socket.once('message', (raw) => resolveMessage(JSON.parse(raw.toString()) as LiveEvent))
  })
}

// The watcher's own initial directory scan is async; a write that lands before it finishes is missed
async function warmUpChapterWatcher(socket: WebSocket, path: string): Promise<void> {
  const warmedUp = nextLiveEvent(socket)
  const retry = setInterval(() => writeFileSync(path, `warmup ${Date.now()}\n`), 150)
  try {
    await warmedUp
  } finally {
    clearInterval(retry)
  }
  // Drains a trailing debounced broadcast from the retry writes before the real assertions attach
  await new Promise((resolveDrain) =>
    setTimeout(resolveDrain, CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS * 3),
  )
}

test(
  'an external edit to a chapter file broadcasts a chapter-changed event for its book',
  { tag: '@no-browser' },
  async ({ bookLiveSocketServer }) => {
    const { baseURL, sandbox } = bookLiveSocketServer
    const socket = await connectLiveSocket(baseURL)
    const path = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')

    try {
      await warmUpChapterWatcher(socket, path)

      const nextEvent = nextLiveEvent(socket)

      // Bypasses the save route entirely, like an editor outside the browser would
      writeFileSync(path, '---\ntitle: Chapter 1\n---\n\nEdited outside the browser.\n')

      const event = await nextEvent
      expect(event).toEqual({ event: 'shelfmade:chapter-changed', data: { slug: 'field-notes' } })
    } finally {
      socket.close()
    }
  },
)

test(
  'saving a chapter through the editor save route does not broadcast a chapter-changed event',
  { tag: '@no-browser' },
  async ({ bookLiveSocketServer, request }) => {
    const { baseURL, sandbox } = bookLiveSocketServer
    const socket = await connectLiveSocket(baseURL)
    const path = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')

    try {
      await warmUpChapterWatcher(socket, path)

      let sawEvent = false
      socket.on('message', () => {
        sawEvent = true
      })

      await request.put(`${baseURL}/books/field-notes/chapters/chapter-1`, {
        data: '---\ntitle: Chapter 1\n---\n\nEdited through the save route.\n',
      })

      await new Promise((resolveWait) =>
        setTimeout(resolveWait, CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS * 3),
      )

      expect(sawEvent).toBe(false)
    } finally {
      socket.close()
    }
  },
)

test(
  'a burst of edits to the same chapter only broadcasts once',
  { tag: '@no-browser' },
  async ({ bookLiveSocketServer }) => {
    const { baseURL, sandbox } = bookLiveSocketServer
    const socket = await connectLiveSocket(baseURL)
    const path = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')

    try {
      await warmUpChapterWatcher(socket, path)

      const events: LiveEvent[] = []
      socket.on('message', (raw) => events.push(JSON.parse(raw.toString()) as LiveEvent))

      for (let i = 0; i < 4; i++) {
        writeFileSync(path, `---\ntitle: Chapter 1\n---\n\nEdit ${i}.\n`)
      }

      await expect.poll(() => events.length > 0).toBe(true)
      // Confirms no second event follows within the debounce window
      await new Promise((resolveWait) =>
        setTimeout(resolveWait, CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS * 2),
      )

      expect(events).toEqual([
        { event: 'shelfmade:chapter-changed', data: { slug: 'field-notes' } },
      ])
    } finally {
      socket.close()
    }
  },
)
