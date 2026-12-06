import { expect, test } from '@playwright/test'

import { withOrder, withTitle } from '../src/engine/books'

test('withOrder preserves blank lines after frontmatter', () => {
  const source = '---\ntitle: "x"\n---\n\n\n\n# Hello\n'
  expect(withOrder(source, 3)).toBe('---\ntitle: "x"\norder: 3\n---\n\n\n\n# Hello\n')
})

test('withTitle preserves blank lines after frontmatter', () => {
  const source = '---\norder: 1\n---\n\n\n\n# Hello\n'
  expect(withTitle(source, 'New Title')).toBe(
    '---\norder: 1\ntitle: "New Title"\n---\n\n\n\n# Hello\n',
  )
})
