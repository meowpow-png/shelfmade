import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { distExists } from './dist'

const BIN_PATH = resolve(__dirname, '../../bin/shelfmade.mjs')

test('the CLI entry point ships at the path bin/shelfmade.mjs imports', () => {
  const binSource = readFileSync(BIN_PATH, 'utf-8')
  const [, importPath] = /from ['"](\.\.\/dist\/[^'"]+)['"]/.exec(binSource) ?? []
  if (importPath === undefined) {
    throw new Error(`couldn't find a ../dist/... import in ${BIN_PATH}`)
  }

  const distRelativePath = relative('dist', importPath.replace(/^\.\.\//, ''))
  expect(distExists(distRelativePath)).toBe(true)
})
