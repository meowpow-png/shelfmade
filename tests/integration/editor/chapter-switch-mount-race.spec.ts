import { join } from 'node:path'

import { expect, test } from './test'

interface TestChapter {
  slug: string
  title: string
  content: string
}

// Mirrors the client store's shape locally; the real module's import.meta.hot fails the tests tsconfig
interface ChaptersStoreModule {
  getChaptersStore: () => {
    getSnapshot: () => TestChapter[]
    reserveSequence: () => number
    set: (next: TestChapter[], sequence: number) => void
  }
}

interface SelectedChapterStoreModule {
  getSelectedChapterStore: () => {
    set: (slug: string, content: string) => void
  }
}

test('a chapter selected but not yet mounted still catches an edit that lands before its buffer exists', async ({
  chapter,
  openBook,
  page,
}) => {
  await openBook('field-notes')
  await expect(chapter('Chapter One').locator('.cm-content')).toBeVisible()

  // Built from __dirname at runtime, not a literal, so static analysis never treats it as a resolvable import
  const chaptersStorePath = join(__dirname, '..', '..', '..', 'src', 'client', 'chapters-store.ts')
  const selectedChapterStorePath = join(
    __dirname,
    '..',
    '..',
    '..',
    'src',
    'client',
    'selected-chapter-store.ts',
  )

  await page.evaluate(
    async ({ chaptersStoreModulePath, selectedChapterStoreModulePath }) => {
      const { getChaptersStore } = (await import(chaptersStoreModulePath)) as ChaptersStoreModule
      const { getSelectedChapterStore } = (await import(
        selectedChapterStoreModulePath
      )) as SelectedChapterStoreModule

      const chaptersStore = getChaptersStore()
      const chapters = chaptersStore.getSnapshot()
      const chapterTwo = chapters.find((c) => c.slug === 'chapter-2')
      if (!chapterTwo) throw new Error('chapter-2 not found in chaptersStore snapshot')

      // Simulates the moment of selection, before Editor has a chance to mount a buffer for it
      getSelectedChapterStore().set(chapterTwo.slug, chapterTwo.content)

      // Simulates an external edit's chaptersStore update landing in that same window, before the mount
      const sequence = chaptersStore.reserveSequence()
      chaptersStore.set(
        chapters.map((c) =>
          c.slug === chapterTwo.slug
            ? {
                ...c,
                content: c.content.replace('Weather and the Town', 'RacedExternalEditMarker'),
              }
            : c,
        ),
        sequence,
      )
    },
    {
      chaptersStoreModulePath: '/@fs' + chaptersStorePath,
      selectedChapterStoreModulePath: '/@fs' + selectedChapterStorePath,
    },
  )

  await expect(chapter('Chapter Two').locator('.editor-conflict-banner')).toBeVisible()
})
