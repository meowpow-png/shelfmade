import { expect, test } from '@playwright/test'

import { distExists } from './dist'

test('the book-open icon asset ships at the path BookOpenIcon resolves after a build', () => {
  expect(distExists('assets', 'icons', 'book-open.svg')).toBe(true)
})
