---
area: live-preview
tags:
  - pagedjs
  - performance
  - profiling
---

# Note: Isolated chapter pagination cost does not scale with book size

## Context

Note 017 ruled out a full per-chapter cache for books that need real cross chapter page numbers. Before deciding anything about live preview, I still needed to know whether pagination of just the edited chapter, with no cache and no splicing, would even be fast enough to build a design around. Only full book pagination had been measured before this, so the whole idea rested on an untested assumption.

I built a profiling hook that paginates one chapter in isolation and can be called from the browser console at any point after the editor loads, cloning that chapter's section along with the compute document state before the real pagination call runs. An earlier version took the chapter index as a URL query parameter instead, which 404'd on a real latent bug in the editor page's own route matching against a URL carrying a query string. Left unfixed since the console based approach made it unnecessary.

## Observations

Measurements taken on the user's own host, pairing the edited chapter's own page count with the total size of the book it sits in:

```text
chapter pages   book size                         total ms   layout ms
1               1 chapter book                      21         1
5               1 chapter book                      45         10
10              1 chapter book                      87         27
10              150 chapter book, 18 paragraphs     ~100       -
11              150 chapter book, 20 paragraphs     ~100       -
```

One earlier run, an 11 page chapter in the 150 chapter book, logged 1044 total ms and 30 layout ms, well outside the pattern above. That run came from a bench server left running in this session's own sandboxed container from a prior session, not the user's host like every other measurement. Re-running the identical scenario on the user's host landed at about 100 ms, matching the rest of the table, so the 1044 ms figure was treated as an artifact of the wrong environment rather than a real cost.

## Analysis

Holding the edited chapter's own size roughly constant, around 10 to 11 pages, while varying the surrounding book from 1 chapter to 150 chapters, a 150 times difference in total size, left the isolated pagination cost flat at roughly 87 to 100 milliseconds. If the cost had scaled with total book size, the 150 chapter case should have been far slower than the 1 chapter case. It was not.

I separately profiled the full request chain on a normal sized 30 chapter book, the same density as the bench generator, to see where today's full book pagination actually spends its time on an edit:

```text
preview fetch (network and all server work)    30 ms
fragment build                                 1-2 ms
full book pagination                           2375-2623 ms
dom swap                                       3-6 ms
```

Pagination accounts for over 95 percent of the total. Everything else in the chain is a few milliseconds regardless of book size. That means isolating pagination to just the edited chapter, at the flat 87 to 100 millisecond cost measured above, should take a normal sized book from roughly 2.6 seconds per edit down to roughly 150 to 200 milliseconds.

One more cost in this chain does scale with chapter count rather than being flat: rendering the whole book to a markup string on the server, which the preview request still does today regardless of which chapter changed. Measured in isolation, that step costs about 51 milliseconds on the 1107 page bench book and about 15 milliseconds on a normal 30 chapter book, a rate of roughly a third of a millisecond per chapter. This is the same kind of book size scaling problem that isolating pagination fixes, just a much smaller version of it.

## Conclusions

Confirmed: isolated single chapter pagination cost tracks the edited chapter's own page count, not the size of the book it belongs to, flat across a 150 times range in total book size at roughly constant chapter size.

Confirmed: this is enough to drop per-chapter caching entirely rather than build the narrower version note 017 left open. Caching only earns its complexity if re-pagination cost scales with something a cache can avoid recomputing. Since isolated per-chapter cost does not scale with book size at all, there is nothing left for a cache to save.

Ruled out: the single 1044 millisecond outlier as a real cost. It came from a stale server in the wrong environment, not from any property of the chapter or book being paginated.

Confirmed and not yet addressed: whole book server side rendering still scales with chapter count, at roughly a third of a millisecond per chapter. This stays negligible at any realistic book size, so it was accepted as a floor rather than fixed, but it is the same class of scaling problem as the one this investigation solved for pagination, just small enough today not to matter.
