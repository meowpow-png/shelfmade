import { hydrateRoot } from 'react-dom/client'

import { BooksPage, type BookSummary } from '@/components/BooksPage'
// Side-effect only - swaps the chrome CSS <link> hrefs in place on a runtime CSS edit
import '@/client/runtime-css-reload'

declare global {
  interface Window {
    __SHELFMADE_BOOKS__: BookSummary[]
  }
}

const root = document.getElementById('books-root')

if (root) {
  hydrateRoot(root, <BooksPage books={window.__SHELFMADE_BOOKS__} />)
}
