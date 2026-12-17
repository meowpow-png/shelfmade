import { useRef, useState } from 'react'

import { BookDeleteDialog } from '@/components/BookDeleteDialog'
import { BookOpenIcon } from '@/generated/icons/BookOpenIcon'
import { BookRowMenu } from '@/components/BookRowMenu'
import { NewBookDialog } from '@/components/NewBookDialog'

export interface BookSummary {
  slug: string
  title: string
}

declare global {
  interface Window {
    __SHELFMADE_RENAME_RESPONSES_HANDLED__?: number
  }
}

interface BooksPageProps {
  books: BookSummary[]
}

export function BooksPage({ books: initialBooks }: BooksPageProps) {
  const [books, setBooks] = useState(initialBooks)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [renamingSlug, setRenamingSlug] = useState<string>()
  const [deleteCandidateSlug, setDeleteCandidateSlug] = useState<string>()
  const lastReservedRenameSequence = useRef(0)
  const appliedRenameSequence = useRef(0)

  const deleteCandidate = books.find((book) => book.slug === deleteCandidateSlug)
  const menuDisabled = creating || renamingSlug !== undefined

  function reserveRenameSequence() {
    lastReservedRenameSequence.current += 1
    return lastReservedRenameSequence.current
  }

  // Drops a write behind one already applied, so a stale rename response can't revert a newer one
  function applyRenamedBooks(sequence: number, updater: (current: BookSummary[]) => BookSummary[]) {
    if (sequence < appliedRenameSequence.current) return
    appliedRenameSequence.current = sequence
    setBooks(updater)
  }

  function createBook(title: string) {
    setCreating(true)
    fetch('/books', {
      method: 'POST',
      body: title,
    })
      .then((response) => response.json() as Promise<BookSummary>)
      .then(({ slug }) => {
        window.location.href = `${slug}.html`
      })
      .catch((error: unknown) => {
        console.error('Failed to create book:', error)
        setCreating(false)
      })
  }

  function cancelRename() {
    setRenamingSlug(undefined)
  }

  // Empty title: skip the write, keeping whatever title was already on disk
  function commitRename(slug: string, title: string) {
    setRenamingSlug(undefined)
    const trimmed = title.trim()
    if (trimmed === '') return

    const previousTitle = books.find((book) => book.slug === slug)?.title

    // Optimistic: avoids a flash of the old title while the request is in flight
    // Shares the request's sequence, guarding against a second rename of the same book
    const sequence = reserveRenameSequence()
    applyRenamedBooks(sequence, (current) =>
      current.map((book) => (book.slug === slug ? { ...book, title: trimmed } : book)),
    )

    fetch(`/books/${slug}/title`, {
      method: 'PUT',
      body: trimmed,
    })
      .then((response) => response.json() as Promise<BookSummary>)
      .then(({ title: nextTitle }) => {
        window.__SHELFMADE_RENAME_RESPONSES_HANDLED__ =
          (window.__SHELFMADE_RENAME_RESPONSES_HANDLED__ ?? 0) + 1
        applyRenamedBooks(sequence, (current) =>
          current.map((book) => (book.slug === slug ? { ...book, title: nextTitle } : book)),
        )
      })
      .catch((error: unknown) => {
        console.error(`Failed to rename book "${slug}":`, error)
        if (previousTitle === undefined) return
        applyRenamedBooks(reserveRenameSequence(), (current) =>
          current.map((book) => (book.slug === slug ? { ...book, title: previousTitle } : book)),
        )
      })
  }

  function confirmDelete(slug: string) {
    setDeleteCandidateSlug(undefined)

    fetch(`/books/${slug}`, { method: 'DELETE' })
      .then((response) => {
        if (!response.ok) throw new Error(`Unexpected status ${response.status}`)
        setBooks((current) => current.filter((book) => book.slug !== slug))
      })
      .catch((error: unknown) => console.error(`Failed to delete book "${slug}":`, error))
  }

  return (
    <div className="books-page">
      {books.length > 0 && (
        <div className="books-header">
          <h1 className="books-header-title">Your books</h1>
          <button type="button" className="new-book-button" onClick={() => setDialogOpen(true)}>
            + New book
          </button>
        </div>
      )}
      {books.length === 0 ? (
        <div className="books-empty-state">
          <BookOpenIcon className="books-empty-icon" />
          <p className="books-empty-title">Every book starts somewhere</p>
          <p className="books-empty-description">
            Create your first book to start writing and designing.
          </p>
          <button type="button" className="books-empty-add" onClick={() => setDialogOpen(true)}>
            + New book
          </button>
        </div>
      ) : (
        <ul className="book-list">
          {books.map(({ slug, title }) => (
            <li key={slug} className="book-row">
              <BookOpenIcon className="book-row-icon" />
              <div className="book-row-info">
                {slug === renamingSlug ? (
                  <input
                    type="text"
                    className="book-row-title book-row-rename"
                    defaultValue={title}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur()
                      } else if (event.key === 'Escape') {
                        cancelRename()
                      }
                    }}
                    onBlur={(event) => commitRename(slug, event.target.value)}
                  />
                ) : (
                  <p className="book-row-title">{title}</p>
                )}
                <p className="book-row-path">/books/{slug}</p>
              </div>
              <a className="book-row-open" href={`${slug}.html`}>
                Open
              </a>
              <BookRowMenu
                title={title}
                disabled={menuDisabled}
                onRename={() => setRenamingSlug(slug)}
                onDelete={() => setDeleteCandidateSlug(slug)}
              />
            </li>
          ))}
        </ul>
      )}
      <NewBookDialog
        open={dialogOpen}
        creating={creating}
        onOpenChange={setDialogOpen}
        onSubmit={createBook}
      />
      <BookDeleteDialog
        open={deleteCandidate !== undefined}
        title={deleteCandidate?.title ?? ''}
        onOpenChange={(open) => {
          if (!open) setDeleteCandidateSlug(undefined)
        }}
        onConfirm={() => deleteCandidate && confirmDelete(deleteCandidate.slug)}
      />
    </div>
  )
}
