---
area: live-preview
tags:
  - pagedjs
  - pagination
  - caching
---

# Note: Pagedjs state is scoped per Previewer instance

## Context

Issue 6, filed in note 016, is that every editor preview repaginates the whole book, costing seconds on a real book and about 20 seconds on the 1107 page bench book from that note. One proposed fix was a per-chapter cache: paginate each chapter once, keep its pages, and on an edit only re-paginate the touched chapter, splicing it into the cached pages for the rest. The proposal assumed this needed only a hard chapter break rule plus bookkeeping afterward, things like renumbering pages and patching the table of contents and running headers. I wanted to know whether that bookkeeping was actually cheap before building any of it, so I read pagedjs's own source rather than trusting its documentation.

```text
chunker/page.js:72
modules/paged-media/counters.js:199
modules/generated-content/string-sets.js
modules/generated-content/target-counters.js
```

## Observations

Four different pieces of state behave differently once pagination is split across separate chunker instances instead of one pass over the whole book.

The per-page number is a plain JS integer set directly on each page element, with no cross-page dependency, so renumbering after stitching chapters together is a simple reassignment. Floats and footnotes are fully resolved inside a single pagination pass with no state that reaches outside it, so each chapter's own chunker run is already self-contained for those.

The other two are not that simple. The native CSS counter used for printed page numbers resets to zero for each previewer instance. A chapter paginated in its own instance would visibly restart its printed page number at one, and that cannot be patched afterward the way the per-page JS number can.

Running headers, built from a CSS feature that tracks the most recently seen heading, carry that heading forward sequentially within one chunker run and reset to empty on a fresh instance. A new chapter's first page would show a blank running header until its own first heading appears, instead of carrying over the previous chapter's heading. This one is fixable, by seeding the value from the prior chapter's last page, but it is real work, not bookkeeping.

The actual blocker is the mechanism a table of contents would use to print a page number for a cross reference. It resolves a reference by querying the current chunker instance's own rendered pages:

```js
chunker.pagesArea.querySelectorAll(".pagedjs_page")
```

A table of contents entry pointing at a heading in a different chapter, paginated in a different chunker instance, resolves to nothing. This is not a performance issue or a missing seed value. It is this mechanism being structurally unable to see across instances.

## Analysis

I checked this against what the project's three sample books actually use, grepping for the relevant CSS features outside of build and vendor directories.

```text
string-set, target-counter, target-text, counter(page, @bottom-center, @top-center
```

None of the three books use any of these today. All three already have a hard break before each chapter in their own stylesheets, independent of anything Shelfmade enforces, so the hard chapter break assumption the proposal needed was already true in practice.

That means the two free or fixable pieces, page numbering and floats and footnotes, cover what these books actually do. The one real blocker, cross chapter table of contents page numbers, only matters the moment a book wants a table of contents with real page numbers, which none of them currently have. Working around that blocker would mean bypassing pagedjs's own reference resolution entirely and hand rolling page numbers from pages before a chapter plus position within it, written directly into the table of contents markup. That is new engineering, not a patch on top of the cache idea.

## Conclusions

Confirmed: page numbering, floats, and footnotes all split cleanly across chapter boundaries with no cross-instance dependency. Ruled out: table of contents page numbers as something the cache architecture gets for free, since the target reference mechanism cannot resolve across separate chunker instances, structurally, as pagedjs implements it. That leaves the cache proposal feasible only for books without real cross chapter page numbers or native printed page counters, with running headers needing a small seed fix rather than being free. That narrower scope matches all three sample books as they exist today, but it is a real limitation the original proposal's framing as cheap bookkeeping did not surface.

This specific proposal ended up moot anyway. A later profiling pass found that paginating a single chapter in isolation costs about the same regardless of how large the rest of the book is, which let the project drop caching entirely and scope live preview to only the chapter being edited. The per-instance scoping facts gathered here stay relevant if cross chapter table of contents or page continuity in the live preview is ever revisited, since that is exactly the boundary this investigation mapped.
