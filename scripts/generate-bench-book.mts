#!/usr/bin/env node
import { copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const PACKAGE_ROOT = resolve(import.meta.dirname, '..')
const BOOK_SLUG = 'bench-book'
const BOOK_CSS = resolve(import.meta.dirname, 'bench-book.css')

interface Options {
  chapters: number
  paragraphs: number
  words: number
  out: string
}

function parseOptions(argv: string[]): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      chapters: { type: 'string', default: '40' },
      paragraphs: { type: 'string', default: '15' },
      words: { type: 'string', default: '100' },
      out: { type: 'string', default: join(PACKAGE_ROOT, 'scripts/.bench') },
    },
  })

  return {
    chapters: Number(values.chapters),
    paragraphs: Number(values.paragraphs),
    words: Number(values.words),
    out: resolve(String(values.out)),
  }
}

const LOREM_WORDS = (
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut ' +
  'labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco ' +
  'laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in ' +
  'voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat ' +
  'non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.'
).split(' ')

// Cycles through the passage continuously across the whole book, rather than per-paragraph,
// so the content reads as one repeating lorem ipsum rather than identical paragraphs
function nextWords(cursor: { index: number }, count: number): string[] {
  return Array.from({ length: count }, () => {
    const word = LOREM_WORDS[cursor.index % LOREM_WORDS.length]!
    cursor.index++
    return word
  })
}

function chapterSource(
  index: number,
  paragraphs: number,
  words: number,
  cursor: { index: number },
): string {
  const title = `Chapter ${index}`
  const body = Array.from({ length: paragraphs }, () => nextWords(cursor, words).join(' ')).join(
    '\n\n',
  )
  return `---\ntitle: "${title}"\norder: ${index}\n---\n\n# ${title}\n\n${body}\n`
}

function linkShelfmade(out: string) {
  mkdirSync(join(out, 'node_modules'), { recursive: true })
  symlinkSync(PACKAGE_ROOT, join(out, 'node_modules', 'shelfmade'), 'dir')
}

function main() {
  const options = parseOptions(process.argv.slice(2))
  const bookDir = join(options.out, 'books', BOOK_SLUG)
  const contentDir = join(bookDir, 'content')

  rmSync(options.out, { recursive: true, force: true })
  mkdirSync(contentDir, { recursive: true })

  writeFileSync(
    join(options.out, 'shelfmade.config.ts'),
    "import { defineConfig } from 'shelfmade'\n\nexport default defineConfig({\n  lang: 'en',\n})\n",
  )
  writeFileSync(join(bookDir, 'book.json'), `${JSON.stringify({ title: 'Bench Book' }, null, 2)}\n`)
  copyFileSync(BOOK_CSS, join(bookDir, 'book.css'))
  linkShelfmade(options.out)

  const cursor = { index: 0 }
  for (let index = 1; index <= options.chapters; index++) {
    writeFileSync(
      join(contentDir, `chapter-${index}.mdx`),
      chapterSource(index, options.paragraphs, options.words, cursor),
    )
  }

  const outDisplay = relative(PACKAGE_ROOT, options.out)
  console.log(
    `Generated ${options.chapters} chapters (${options.paragraphs} paragraphs x ${options.words} words each) in ${outDisplay}`,
  )
  console.log(`Run: node bin/shelfmade.mjs dev --root ${outDisplay}`)
}

main()
