import { hydrateRoot } from 'react-dom/client'

// Order matters: index.css must load last to win its ties with tokens.css
import '@/runtime/tokens.css'
import '@/runtime/fonts.css'
import '@/runtime/topbar.css'
import '@/runtime/index.css'

import { BooksPage, type BookSummary } from '@/client/BooksPage'

declare global {
  interface Window {
    __SHELFMADE_BOOKS__: BookSummary[]
  }
}

const root = document.getElementById('books-root')

if (root) {
  hydrateRoot(root, <BooksPage books={window.__SHELFMADE_BOOKS__} />)
}
