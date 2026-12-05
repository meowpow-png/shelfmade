import { readFileSync } from 'node:fs'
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

export function readMdx(path: string): MDXModule & { source: string } {
  return evaluateMdx(readFileSync(path, 'utf-8'), path)
}
