import { expect, test } from './test'

test(
  'dev HTML pages are never cached',
  { tag: '@no-browser' },
  async ({ editorBaseURL, request }) => {
    const index = await request.get(editorBaseURL)
    expect(index.headers()['cache-control']).toBe('no-store')

    const bookPage = await request.get(`${editorBaseURL}/field-notes.html`)
    expect(bookPage.headers()['cache-control']).toBe('no-store')
  },
)
