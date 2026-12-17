import { join } from 'node:path'

import { displayPath } from '@/cli/display-path'
import { loadConfig } from '@/config'
import { resolveBooks } from '@/engine/books'
import { renderBooks } from '@/engine/render'

export async function build(root: string) {
  const { config, css: rootCss } = await loadConfig(root)
  const books = await resolveBooks(config, root, { rootCss })
  const outDir = join(root, 'dist')

  renderBooks(books, outDir)
  console.log(`Rendered ${books.length} book(s) to ${displayPath(outDir)}`)

  return { books, outDir }
}

// A broken project still starts, so fixing the error rebuilds it
export async function rebuildSafely(root: string) {
  try {
    await build(root)
    return true
  } catch (error) {
    console.error(`shelfmade: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
