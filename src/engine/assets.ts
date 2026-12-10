import { cpSync, mkdirSync, readFileSync, statSync } from 'node:fs'

const SOURCE_EXTENSIONS = /\.(tsx?|mdx)$/

export function copyAssets(from: string, to: string) {
  mkdirSync(to, { recursive: true })
  cpSync(from, to, {
    recursive: true,
    filter: (source) => statSync(source).isDirectory() || !SOURCE_EXTENSIONS.test(source),
  })
}

// Lets callers derive a chrome CSS list instead of hardcoding a copy that can drift from the template
export function linkedStylesheets(htmlPath: string): string[] {
  const html = readFileSync(htmlPath, 'utf-8')
  return [...html.matchAll(/shelfmade\/([\w-]+\.css)"/g)].map((match) => match[1]!)
}
