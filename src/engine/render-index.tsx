import { renderToString } from 'react-dom/server'

import { BooksPage, type BookSummary } from '@/components/BooksPage'

export function renderIndexBody(books: BookSummary[]) {
  return renderToString(<BooksPage books={books} />)
}
