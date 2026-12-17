import { readFileSync, writeFileSync } from 'node:fs'

import { chapterPath } from '../../book-sandbox'
import { expect, test } from './test'

test('an external edit to a clean chapter shows the banner and leaves the pane untouched', async ({
  chapter,
  openBook,
  sandbox,
}) => {
  await openBook('field-notes')

  // Chapter One is selected by default
  const selectedChapter = chapter('Chapter One')
  const paneBefore = await selectedChapter.locator('.cm-content').innerText()

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace('The Harbour at Dawn', 'A Different Title'))

  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()
  await expect(selectedChapter.locator('.cm-content')).toHaveText(paneBefore, {
    useInnerText: true,
  })
})

test('an external edit to a dirty chapter shows the banner and keeps local edits', async ({
  chapter,
  openBook,
  sandbox,
  selectChapter,
  typeInContent,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Two')

  const selectedChapter = chapter('Chapter Two')
  await typeInContent(selectedChapter, 'Local edit that must survive.')
  const paneBefore = await selectedChapter.locator('.cm-content').innerText()

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, `${original}\nExternally appended paragraph.\n`)

  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()
  await expect(selectedChapter.locator('.cm-content')).toHaveText(paneBefore, {
    useInnerText: true,
  })
})

test('"Load external changes" loads disk content and clears the banner', async ({
  chapter,
  openBook,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Three')

  const selectedChapter = chapter('Chapter Three')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-3.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace("The Lighthouse Keeper's Garden", 'A New Heading'))

  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()

  await selectedChapter.getByRole('button', { name: 'Load external changes' }).click()

  await expect(selectedChapter.locator('.editor-conflict-banner')).toHaveCount(0)
  await expect(selectedChapter.locator('.cm-content')).toContainText('A New Heading')
})

test('autosave is not paused while a banner is showing', async ({
  chapter,
  openBook,
  sandbox,
  typeInContent,
}) => {
  await openBook('good-dog-mom')

  // "Reading Her Signals" is selected by default
  const selectedChapter = chapter('Reading Her Signals')

  const chapterFile = chapterPath(sandbox, 'good-dog-mom', '1-reading-her-signals.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace('vocabulary.', 'a whole vocabulary.'))

  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()

  await typeInContent(selectedChapter, 'Still typing through the conflict. ')

  await expect
    .poll(() => readFileSync(chapterFile, 'utf-8'))
    .toContain('Still typing through the conflict.')
})

test('editing a chapter, switching away, and switching back does not show the conflict banner', async ({
  chapter,
  openBook,
  sandbox,
  selectChapter,
  typeInContent,
}) => {
  await openBook('field-notes')

  const selectedChapter = chapter('Chapter One')
  await typeInContent(selectedChapter, 'Edited through the editor. ')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  await expect
    .poll(() => readFileSync(chapterFile, 'utf-8'))
    .toContain('Edited through the editor.')

  await selectChapter('Chapter Two')
  await selectChapter('Chapter One')

  const revisitedChapter = chapter('Chapter One')
  await expect(revisitedChapter.locator('.editor-conflict-banner')).toHaveCount(0)
  await expect(revisitedChapter.locator('.cm-content')).toContainText('Edited through the editor.')
})

test('reselecting an externally edited hidden chapter surfaces the banner, not stale content', async ({
  chapter,
  openBook,
  page,
  sandbox,
  selectChapter,
  typeInContent,
}) => {
  await openBook('good-dog-mom')

  // Neither chapter is touched by the other tests in this file, which share this sandbox
  await selectChapter('Becoming Her Secure Base')
  await selectChapter('The Rituals That Build Trust')

  const chapterFile = chapterPath(sandbox, 'good-dog-mom', '2-becoming-her-secure-base.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  const chaptersRefetched = page.waitForResponse('**/good-dog-mom-chapters')
  writeFileSync(chapterFile, original.replace('secure base.', 'secure, unshakeable base.'))

  // The hidden chapter isn't mounted, so there's nothing to raise a banner on yet
  await expect(page.locator('.editor-conflict-banner')).toHaveCount(0)

  // Forces the switch itself, not an already-in-flight refetch, to be what surfaces the conflict
  await chaptersRefetched

  // Reselecting surfaces the conflict that arrived while it was hidden, rather than showing stale content silently
  await selectChapter('Becoming Her Secure Base')
  const selectedChapter = chapter('Becoming Her Secure Base')
  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()

  await typeInContent(selectedChapter, 'Overwriting from the editor. ')

  await expect
    .poll(() => readFileSync(chapterFile, 'utf-8'))
    .toContain('Overwriting from the editor.')
})
