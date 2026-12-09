import { type IncomingMessage, type ServerResponse } from 'node:http'
import { type ViteDevServer } from 'vite'

import { resolveBooksViaVite } from '@/engine/books'

const MAX_TITLE_LENGTH = 200

export function notFound(response: ServerResponse) {
  response.statusCode = 404
  response.end('Not found')
}

export async function requireBook(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) {
    notFound(response)
    return null
  }

  return book
}

// Closes the delete-during-write race: the file may vanish between the earlier existence check and this write
export function writeExistingFile(write: () => void): boolean {
  try {
    write()
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf-8')))
    request.on('error', reject)
  })
}

// Writes the 400 response and returns null when invalid, so callers can `if (title === null) return`
export async function readValidTitle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<string | null> {
  const title = (await readRequestBody(request)).trim()

  if (title === '') {
    response.statusCode = 400
    response.end('Title is required')
    return null
  }
  if (title.length > MAX_TITLE_LENGTH) {
    response.statusCode = 400
    response.end(`Title must be ${MAX_TITLE_LENGTH} characters or fewer`)
    return null
  }

  return title
}
