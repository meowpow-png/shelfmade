import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { distExists } from './dist'

const ICON_SOURCE_PATH = resolve(__dirname, '../../src/engine/BookOpenIcon.tsx')

test('the book-open icon asset ships at the path BookOpenIcon resolves after a build', () => {
  const iconSource = readFileSync(ICON_SOURCE_PATH, 'utf-8')
  const [, svgPath] = /join\(PACKAGE_ROOT, ['"]dist\/([^'"]+)['"]\)/.exec(iconSource) ?? []
  if (svgPath === undefined) {
    throw new Error(
      `couldn't find the SVG_PATH join(PACKAGE_ROOT, 'dist/...') call in ${ICON_SOURCE_PATH}`,
    )
  }

  expect(distExists(svgPath)).toBe(true)
})
