import { mkdirSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import { chapterPath, waitForOrderLockRetry } from '../book-sandbox'
import { expect, test } from './test'

function fieldNotesContentDir(sandboxRoot: string) {
  return join(sandboxRoot, 'books', 'field-notes', 'content')
}

test(
  'reorder recomputes from the latest order, not the pre-lock snapshot',
  { tag: '@no-browser' },
  async ({ bookOrderServer, fieldNotes }) => {
    const contentDir = fieldNotesContentDir(fieldNotes.sandbox.root)
    const lockPath = join(contentDir, '.order.lock')
    mkdirSync(lockPath)

    const retried = waitForOrderLockRetry(contentDir)
    const reordering = bookOrderServer.reorder('chapter-3', 1)
    // Lets the handler take its pre-lock snapshot and start waiting on the lock
    await retried

    // Simulates a concurrent write landing while this request is blocked on the lock
    fieldNotes.setOrder('chapter-2.mdx', 1)
    fieldNotes.setOrder('chapter-1.mdx', 2)

    rmSync(lockPath, { recursive: true })
    const response = await reordering

    expect(response.status()).toBe(200)
    expect(fieldNotes.orderOf('chapter-3.mdx')).toBe(1)
    expect(fieldNotes.orderOf('chapter-2.mdx')).toBe(2)
    expect(fieldNotes.orderOf('chapter-1.mdx')).toBe(3)
  },
)

// noinspection SqlNoDataSourceInspection
test(
  'delete recomputes remaining order from the latest state, not the pre-lock snapshot',
  { tag: '@no-browser' },
  async ({ bookOrderServer, fieldNotes, request }) => {
    const contentDir = fieldNotesContentDir(fieldNotes.sandbox.root)
    const lockPath = join(contentDir, '.order.lock')
    mkdirSync(lockPath)

    const retried = waitForOrderLockRetry(contentDir)
    const deleting = request.delete(
      `${bookOrderServer.baseURL}/books/field-notes/chapters/chapter-1`,
    )
    // Lets the handler take its pre-lock snapshot and start waiting on the lock
    await retried

    // Simulates a concurrent write landing while this request is blocked on the lock
    fieldNotes.setOrder('chapter-3.mdx', 2)
    fieldNotes.setOrder('chapter-2.mdx', 3)

    rmSync(lockPath, { recursive: true })
    const response = await deleting

    expect(response.status()).toBe(200)
    expect(fieldNotes.orderOf('chapter-3.mdx')).toBe(1)
    expect(fieldNotes.orderOf('chapter-2.mdx')).toBe(2)
  },
)

test(
  'deleting a chapter that a concurrent delete already removed returns 404, not a crash',
  { tag: '@no-browser' },
  async ({ bookOrderServer, fieldNotes, request }) => {
    const contentDir = fieldNotesContentDir(fieldNotes.sandbox.root)
    const lockPath = join(contentDir, '.order.lock')
    mkdirSync(lockPath)

    const retried = waitForOrderLockRetry(contentDir)
    const deleting = request.delete(
      `${bookOrderServer.baseURL}/books/field-notes/chapters/chapter-2`,
    )
    // Lets the handler take its pre-lock snapshot and start waiting on the lock
    await retried

    // Simulates another delete request already having won the lock and removed the file
    unlinkSync(chapterPath(fieldNotes.sandbox, 'field-notes', 'chapter-2.mdx'))

    rmSync(lockPath, { recursive: true })
    const response = await deleting

    expect(response.status()).toBe(404)
    expect(fieldNotes.orderOf('chapter-1.mdx')).toBe(1)
    expect(fieldNotes.orderOf('chapter-3.mdx')).toBe(3)
  },
)
