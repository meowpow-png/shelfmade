import { expect, test } from './test'

// A severely truncated render clone can starve measureBreak's linesBefore count, leaving a genuine widow unprotected
test('MinWidowLines still defers a genuine widow when handed a render clone with no lines rendered yet', async ({
  page,
  openFixture,
}) => {
  await openFixture('min-widow-lines-clone.html')

  const result = await page.evaluate(() => {
    // 3 lines via <br>; breaking at P3 gives linesBefore=2, linesAfter=1, a genuine single-line widow
    const paragraph = document.createElement('p')
    paragraph.dataset.ref = 'test-ref'
    for (const [index, text] of ['P1', 'P2', 'P3'].entries()) {
      if (index > 0) paragraph.append(document.createElement('br'))
      paragraph.append(document.createTextNode(text))
    }
    document.body.append(paragraph)

    // paged.js's in-progress clone, nothing rendered yet; shares data-ref so renderedParagraphFor matches
    const rendered = document.createElement('div')
    const clone = document.createElement('p')
    clone.dataset.ref = 'test-ref'
    rendered.append(clone)
    document.body.append(rendered)

    const p3Node = paragraph.lastChild as Text // text node 'P3'
    const breakToken = { node: p3Node, offset: 0 }

    const overflow = document.createRange()
    overflow.setStart(p3Node, 0)
    overflow.setEnd(p3Node, p3Node.textContent!.length)

    const candidate = window.PaginationRules.MinWidowLines.compute(breakToken, overflow, rendered)
    const cloneRemovedBeforeApply = !clone.isConnected
    candidate?.apply()

    return {
      computed: !!candidate,
      correctedIsParagraphStart:
        candidate?.token.node === paragraph.firstChild && candidate?.token.offset === 0,
      cloneRemovedBeforeApply,
      cloneRemovedAfterApply: !clone.isConnected,
    }
  })

  expect(result.computed).toBe(true)
  expect(result.correctedIsParagraphStart).toBe(true)
  expect(result.cloneRemovedBeforeApply).toBe(false)
  expect(result.cloneRemovedAfterApply).toBe(true)
})

// A break that already satisfies the widow rule must stay a no-op even with nothing rendered yet for this paragraph
test('MinWidowLines leaves a break alone when the widow rule is already satisfied, even with a truncated render clone', async ({
  page,
  openFixture,
}) => {
  await openFixture('min-widow-lines-clone.html')

  const result = await page.evaluate(() => {
    // 4 lines via <br>; breaking at P3 gives linesBefore=2, linesAfter=2, already satisfying the rule
    const paragraph = document.createElement('p')
    paragraph.dataset.ref = 'test-ref'
    for (const [index, text] of ['P1', 'P2', 'P3', 'P4'].entries()) {
      if (index > 0) paragraph.append(document.createElement('br'))
      paragraph.append(document.createTextNode(text))
    }
    document.body.append(paragraph)

    // paged.js's in-progress clone, nothing rendered yet; shares data-ref so renderedParagraphFor matches
    const rendered = document.createElement('div')
    const clone = document.createElement('p')
    clone.dataset.ref = 'test-ref'
    rendered.append(clone)
    document.body.append(rendered)

    const p3Node = paragraph.childNodes[4] as Text // text node 'P3'
    const breakToken = { node: p3Node, offset: 0 }

    const overflow = document.createRange()
    overflow.setStart(p3Node, 0)
    overflow.setEnd(p3Node, p3Node.textContent!.length)

    const candidate = window.PaginationRules.MinWidowLines.compute(breakToken, overflow, rendered)

    return { computed: !!candidate }
  })

  expect(result.computed).toBe(false)
})
