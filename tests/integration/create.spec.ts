import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { resolveBooks } from '@/engine/books'
import { expect, test } from './test'

test(
  'scaffolds book.json and an empty content dir, assigning an opaque slug',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    const response = await bookCreateServer.create('My New Book')
    expect(response.status()).toBe(201)
    expect(await response.json()).toEqual({ slug: 'book-1', title: 'My New Book' })

    const bookDir = join(bookCreateServer.sandbox.root, 'books', 'book-1')
    expect(JSON.parse(readFileSync(join(bookDir, 'book.json'), 'utf-8'))).toEqual({
      title: 'My New Book',
    })

    expect(readdirSync(join(bookDir, 'content'))).toEqual([])
  },
)

test(
  'a blank title is rejected without creating anything on disk',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    const response = await bookCreateServer.create('   ')
    expect(response.status()).toBe(400)
    expect(readdirSync(join(bookCreateServer.sandbox.root, 'books'))).not.toContain('book-1')
  },
)

test(
  'a title is trimmed before being stored',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    const response = await bookCreateServer.create('  Padded Title  ')
    expect(await response.json()).toEqual({ slug: 'book-1', title: 'Padded Title' })
  },
)

test(
  'a title over the length limit is rejected',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    const response = await bookCreateServer.create('x'.repeat(201))
    expect(response.status()).toBe(400)
  },
)

test(
  'sequential books get incrementing slugs regardless of title',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    const first = await bookCreateServer.create('Field Guide')
    expect(await first.json()).toEqual({ slug: 'book-1', title: 'Field Guide' })

    const second = await bookCreateServer.create('Field Guide')
    expect(await second.json()).toEqual({ slug: 'book-2', title: 'Field Guide' })
  },
)

test(
  'the new book is immediately visible to resolveBooks',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    await bookCreateServer.create('Visible Right Away')

    const books = await resolveBooks({}, bookCreateServer.sandbox.root)
    expect(books.map((book) => book.slug)).toContain('book-1')
  },
)

test(
  "a deleted book's slug is not reused within the same process",
  { tag: '@no-browser' },
  async ({ bookCreateServer, request }) => {
    const first = await bookCreateServer.create('First')
    expect(await first.json()).toEqual({ slug: 'book-1', title: 'First' })

    const deleteResponse = await request.delete(`${bookCreateServer.baseURL}/books/book-1`)
    expect(deleteResponse.status()).toBe(204)

    const second = await bookCreateServer.create('Second')
    expect(await second.json()).toEqual({ slug: 'book-2', title: 'Second' })
  },
)

test(
  'a book-N directory already on disk is honored on the very first create',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    mkdirSync(join(bookCreateServer.sandbox.root, 'books', 'book-5'))

    const response = await bookCreateServer.create('After A Gap')
    expect(await response.json()).toEqual({ slug: 'book-6', title: 'After A Gap' })
  },
)

test(
  'directories that do not match the book-N pattern are ignored when numbering',
  { tag: '@no-browser' },
  async ({ bookCreateServer }) => {
    mkdirSync(join(bookCreateServer.sandbox.root, 'books', 'book-abc'))
    mkdirSync(join(bookCreateServer.sandbox.root, 'books', 'notbook-9'))

    const response = await bookCreateServer.create('Unaffected By Decoys')
    expect(await response.json()).toEqual({ slug: 'book-1', title: 'Unaffected By Decoys' })
  },
)
