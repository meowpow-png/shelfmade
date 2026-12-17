---
area: live-preview
tags:
  - pagedjs
  - css
  - pagination
---

# Note: A pagination pass has its own first page

## Context

Building the chapter scoped live preview from note 018, the first page of the chapter being edited was missing pagedjs's own structural margin and content area classes, while every later page in the same chapter had them normally. Everything else, fonts, components, the book's own styling, looked correct. This reproduced consistently in the user's real Firefox and Chrome, but never in my own sandboxed browser testing on the same book, which at first looked like a timing or environment dependent race inside pagedjs.

## Observations

Synchronous traps placed at the start, middle, and end of the chapter scoped pagination function ruled out overlapping passes and leftover page state from a prior pass. The decisive check compared the live page in the browser against a trap's snapshot taken right after pagedjs's own pagination call resolved, and found them identical. Whatever was wrong was already wrong before that call returned, inside pagedjs's own pass itself.

## Analysis

The real cause was in the project's own stylesheets. Two of the three example books zero the page margin on what they call the first page, written when a pass always covered the whole book, so first page meant the cover:

```css
@page :first {
  margin: 0;
}
```

Once pagination runs one chapter at a time, each chapter is its own pass, and this rule now matches that chapter's own first page too, not just the cover. Pagedjs appears to drop the margin and area elements it would otherwise render once a page has no margin, which matches the symptom exactly.

The fix ties the rule to the cover element's identity instead of its position, using a named page:

```css
@page cover {
  margin: 0;
}

.cover {
  page: cover;
}
```

A named page only ever applies to the element assigned to it, so the full book pass still zeroes only the real cover, and a chapter scoped pass, which never contains the cover section, never triggers the rule at all.

## Conclusions

Confirmed: a first page rule written for a pass over the whole book silently starts matching every chapter's own first page once pagination is scoped per chapter, since pagedjs's own first page selector is relative to the pass, not the book.

Confirmed and fixed: naming the cover page explicitly instead of selecting it by position works correctly under both the old full book pass and the new chapter scoped one.

Ruled out: a timing or environment dependent race, the original theory for the real browser versus sandbox split. The cause is deterministic CSS, not timing, though why my own sandboxed test never reproduced it on the same book is still unexplained.

Worth carrying forward: any custom layout with a full bleed cover page needs to name that page explicitly rather than rely on it being first, since that only held while pagination always ran over the whole book at once.
