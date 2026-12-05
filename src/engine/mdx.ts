import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { evaluateSync } from '@mdx-js/mdx'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'

import { type MDXModule } from 'mdx/types'

// Explicit return type, since a spread object literal drops MDXModule's dynamic frontmatter export
export function evaluateMdx(source: string, label: string): MDXModule & { source: string } {
  try {
    const mdxModule = evaluateSync(source, {
      Fragment,
      jsx,
      jsxs,
      remarkPlugins: [remarkFrontmatter, [remarkMdxFrontmatter, { name: 'frontmatter' }]],
    })
    return { ...mdxModule, source }
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

type MdxResult = MDXModule & { source: string }

// Keyed by absolute chapter path; pruned in books.tsx as chapters are renamed/deleted
const mdxCache = new Map<string, MdxResult>()

export function readMdx(path: string): MdxResult {
  const source = readFileSync(path, 'utf-8')
  const cached = mdxCache.get(path)
  if (cached && cached.source === source) return cached

  const result = evaluateMdx(source, path)
  mdxCache.set(path, result)
  return result
}

// Drops entries for chapters no longer in contentDir, so renames/deletes don't leak the cache
export function pruneMdxCache(contentDir: string, currentPaths: ReadonlySet<string>): void {
  for (const key of mdxCache.keys()) {
    if (dirname(key) === contentDir && !currentPaths.has(key)) mdxCache.delete(key)
  }
}
