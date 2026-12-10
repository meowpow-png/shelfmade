import { expect, test } from '@playwright/test'

import { listDistFilesRecursive, readDist } from './dist'

test('tsc-alias rewrites every @/ path alias in compiled output to a relative import', () => {
  const jsFiles = listDistFilesRecursive().filter((path) => path.endsWith('.js'))
  expect(jsFiles.length).toBeGreaterThan(0)

  const filesWithAlias = jsFiles.filter((path) => /['"]@\//.test(readDist(path)))

  expect(filesWithAlias).toEqual([])
})
