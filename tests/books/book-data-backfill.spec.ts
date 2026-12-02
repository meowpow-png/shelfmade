import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

import { resolveBooks } from '../../src/engine/books'
import { createBookSandbox } from '../book-sandbox'

function readBookJson(bookDir: string): unknown {
  return JSON.parse(readFileSync(join(bookDir, 'book.json'), 'utf-8'))
}

test('a book with no book.json gets one backfilled with its humanized title', async () => {
  const sandbox = createBookSandbox()

  try {
    const bookDir = join(sandbox.root, 'books', 'river-notes')
    mkdirSync(join(bookDir, 'content'), { recursive: true })

    await resolveBooks({}, sandbox.root, { backfillBookData: true })

    expect(readBookJson(bookDir)).toEqual({ title: 'River Notes' })
  } finally {
    sandbox.cleanup()
  }
})

test('a partial book.json keeps its other fields while gaining a backfilled title', async () => {
  const sandbox = createBookSandbox()

  try {
    const bookDir = join(sandbox.root, 'books', 'pocket-tales')
    writeFileSync(join(bookDir, 'book.json'), JSON.stringify({ lang: 'de' }))

    await resolveBooks({}, sandbox.root, { backfillBookData: true })

    expect(readBookJson(bookDir)).toEqual({ lang: 'de', title: 'Pocket Tales' })
  } finally {
    sandbox.cleanup()
  }
})

test('a book that already has a title is left untouched', async () => {
  const sandbox = createBookSandbox()

  try {
    const bookDir = join(sandbox.root, 'books', 'field-notes')
    const before = readFileSync(join(bookDir, 'book.json'), 'utf-8')

    await resolveBooks({}, sandbox.root, { backfillBookData: true })

    expect(readFileSync(join(bookDir, 'book.json'), 'utf-8')).toEqual(before)
  } finally {
    sandbox.cleanup()
  }
})

test('the static build path never backfills or writes book.json to disk', async () => {
  const sandbox = createBookSandbox()

  try {
    const bookDir = join(sandbox.root, 'books', 'river-notes')
    mkdirSync(join(bookDir, 'content'), { recursive: true })

    const books = await resolveBooks({}, sandbox.root)
    const book = books.find((candidate) => candidate.slug === 'river-notes')

    expect(book?.title).toBe('River Notes')
    expect(existsSync(join(bookDir, 'book.json'))).toBe(false)
  } finally {
    sandbox.cleanup()
  }
})
