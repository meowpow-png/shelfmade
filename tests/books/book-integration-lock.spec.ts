import { mkdirSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from '@playwright/test'

import {
  acquireLock,
  LOCKS_DIR,
  STALE_CHECK_INTERVAL_MS,
  STALE_THRESHOLD_MS,
} from '../book-sandbox'

function uniqueLockName(): string {
  return `test-lock-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

test('reclaims a lock that has gone stale without a heartbeat', async () => {
  const name = uniqueLockName()
  const lockPath = join(LOCKS_DIR, name)

  mkdirSync(lockPath, { recursive: true })
  // Simulates a lock whose holder stopped heartbeating a while ago
  const staleTime = new Date(Date.now() - STALE_THRESHOLD_MS - 1_000)
  utimesSync(lockPath, staleTime, staleTime)

  const start = Date.now()
  const release = await acquireLock(name, 60_000)
  const elapsed = Date.now() - start

  // Reclaim must beat the retry backstop, not the full 60s timeout
  expect(elapsed).toBeLessThan(STALE_CHECK_INTERVAL_MS * 3)
  release()
})

test('does not reclaim a lock whose holder is still heartbeating', async () => {
  const name = uniqueLockName()

  const release = await acquireLock(name, 60_000)
  try {
    await expect(acquireLock(name, 300)).rejects.toThrow(/Timed out acquiring lock/)
  } finally {
    release()
  }
})

test('heartbeats refresh the lock while it is held', async () => {
  const name = uniqueLockName()
  const lockPath = join(LOCKS_DIR, name)
  const testHeartbeatIntervalMs = 200

  const release = await acquireLock(name, 60_000, testHeartbeatIntervalMs)
  try {
    const initialMtime = statSync(lockPath).mtimeMs
    await expect
      .poll(() => statSync(lockPath).mtimeMs, { timeout: testHeartbeatIntervalMs * 10 })
      .toBeGreaterThan(initialMtime)
  } finally {
    release()
  }
})
