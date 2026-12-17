import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { test as base, type APIRequestContext } from '@playwright/test'

import { startServeServer } from '@/server/serve-server'
import { acquireBookIntegrationLock, createBookSandbox } from '../../book-sandbox'

const MANIFEST_PATH = resolve(__dirname, '../../../dist/client/.vite/manifest.json')

interface ServeFixtures {
  request: APIRequestContext
}

interface ServeWorkerFixtures {
  serveBaseURL: string
}

const PORT = 8300

export const test = base.extend<ServeFixtures, ServeWorkerFixtures>({
  serveBaseURL: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires object destructuring.
    async ({}, provide, workerInfo) => {
      if (!existsSync(MANIFEST_PATH)) {
        throw new Error(`Chrome bundle not found at ${MANIFEST_PATH} — run \`npm run build\` first`)
      }

      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()
      const port = PORT + workerInfo.workerIndex

      try {
        const server = await startServeServer(sandbox.root, port)
        try {
          await provide(`http://127.0.0.1:${port}`)
        } finally {
          await server.close()
        }
      } finally {
        sandbox.cleanup()
        releaseLock()
      }
    },
    { scope: 'worker' },
  ],
})

export { expect } from '@playwright/test'
