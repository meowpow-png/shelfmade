import { expect, test } from './test'

const COMPONENT_CSS_LINK = /\/@fs\/[^"]+\.css/

test('dev preview-frame links out-of-directory component CSS ahead of book CSS', async ({
  bookStylesheetServer,
  request,
}) => {
  const previewHtml = await (
    await request.get(`${bookStylesheetServer.baseURL}/good-dog-mom-preview-frame`)
  ).text()

  const link = previewHtml.match(COMPONENT_CSS_LINK)?.[0]
  expect(link).toBeTruthy()
  expect(previewHtml.indexOf(link!)).toBeLessThan(
    previewHtml.indexOf('books/good-dog-mom/book.css'),
  )

  const displayHtml = await (
    await request.get(`${bookStylesheetServer.baseURL}/good-dog-mom-display-frame`)
  ).text()
  expect(displayHtml).toContain(link!)
})

test('the component CSS link serves raw CSS, not a JS-wrapped module', async ({
  bookStylesheetServer,
  request,
}) => {
  const previewHtml = await (
    await request.get(`${bookStylesheetServer.baseURL}/good-dog-mom-preview-frame`)
  ).text()
  const link = previewHtml.match(COMPONENT_CSS_LINK)![0]

  const response = await request.get(`${bookStylesheetServer.baseURL}${link}`)

  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/css')
  expect(await response.text()).toContain('.insight')
})

test('a colocated component CSS link also serves raw CSS', async ({
  bookStylesheetServer,
  request,
}) => {
  const previewHtml = await (
    await request.get(`${bookStylesheetServer.baseURL}/field-notes-preview-frame`)
  ).text()
  const link = previewHtml.match(COMPONENT_CSS_LINK)?.[0]
  expect(link).toBeTruthy()

  const response = await request.get(`${bookStylesheetServer.baseURL}${link}`)

  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/css')
})
