import { expect, test } from './test'

// A truncated render clone can make measureBreak undercount linesBefore for KeepHeadingWithParagraph
test('KeepHeadingWithParagraph leaves the break alone when enough lines already follow, even with a truncated render clone', async ({
  page,
  openFixture,
}) => {
  await openFixture('heading-paragraph-clone.html')

  const result = await page.evaluate(() => {
    // 5 lines via <br>; breaking at P4 gives linesBefore=3, already satisfying the rule, so this is a no-op
    const heading = document.createElement('h2')
    heading.textContent = 'Heading'
    const paragraph = document.createElement('p')
    paragraph.dataset.ref = 'test-ref'
    for (const [index, text] of ['P1', 'P2', 'P3', 'P4', 'P5'].entries()) {
      if (index > 0) paragraph.append(document.createElement('br'))
      paragraph.append(document.createTextNode(text))
    }
    document.body.append(heading, paragraph)

    // paged.js's in-progress clone, only the first line laid out so far; shares data-ref so renderedParagraphFor matches
    const rendered = document.createElement('div')
    const clone = document.createElement('p')
    clone.dataset.ref = 'test-ref'
    clone.append(document.createTextNode('P1'))
    rendered.append(clone)
    document.body.append(rendered)

    const p4Node = paragraph.childNodes[6] as Text // text node 'P4'
    const breakToken = { node: p4Node, offset: 0 }

    const overflow = document.createRange()
    overflow.setStart(p4Node, 0)
    overflow.setEnd(p4Node, p4Node.textContent!.length)

    const candidate = window.PaginationRules.KeepHeadingWithParagraph.compute(
      breakToken,
      overflow,
      rendered,
    )
    candidate?.apply()

    return { computed: !!candidate }
  })

  expect(result.computed).toBe(false)
})

// A genuine heading/paragraph violation must still be caught even with nothing rendered yet for this paragraph
test('KeepHeadingWithParagraph still moves the heading and paragraph together when too few lines follow, even with a truncated render clone', async ({
  page,
  openFixture,
}) => {
  await openFixture('heading-paragraph-clone.html')

  const result = await page.evaluate(() => {
    // 3 lines via <br>; breaking at P2 gives linesBefore=1, a genuine violation since only 1 line stays with the heading
    const heading = document.createElement('h2')
    heading.textContent = 'Heading'
    const paragraph = document.createElement('p')
    paragraph.dataset.ref = 'test-ref'
    for (const [index, text] of ['P1', 'P2', 'P3'].entries()) {
      if (index > 0) paragraph.append(document.createElement('br'))
      paragraph.append(document.createTextNode(text))
    }
    document.body.append(heading, paragraph)

    // paged.js's in-progress clone, nothing rendered yet; shares data-ref so renderedParagraphFor matches
    const rendered = document.createElement('div')
    const clone = document.createElement('p')
    clone.dataset.ref = 'test-ref'
    rendered.append(clone)
    document.body.append(rendered)

    const p2Node = paragraph.childNodes[2] as Text // text node 'P2'
    const breakToken = { node: p2Node, offset: 0 }

    const overflow = document.createRange()
    overflow.setStart(p2Node, 0)
    overflow.setEnd(p2Node, p2Node.textContent!.length)

    const candidate = window.PaginationRules.KeepHeadingWithParagraph.compute(
      breakToken,
      overflow,
      rendered,
    )
    const cloneRemovedBeforeApply = !clone.isConnected
    candidate?.apply()

    return {
      computed: !!candidate,
      correctedIsHeadingStart:
        candidate?.token.node === heading.firstChild && candidate?.token.offset === 0,
      cloneRemovedBeforeApply,
      cloneRemovedAfterApply: !clone.isConnected,
    }
  })

  expect(result.computed).toBe(true)
  expect(result.correctedIsHeadingStart).toBe(true)
  expect(result.cloneRemovedBeforeApply).toBe(false)
  expect(result.cloneRemovedAfterApply).toBe(true)
})
