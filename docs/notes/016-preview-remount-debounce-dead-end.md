---
area: live-preview
tags:
  - pagedjs
  - debounce
  - race
  - performance
---

# Note: Preview remount debounce dead end

## Context

I went into this wanting a snappier editor preview, starting from whether the remount debounce could be lowered for a quicker feel after an edit. That debounce value is shared with the per chapter autosave wait, which is a deliberate existing decision and not something I touched here.

## Observations

On the small bundled sample book, a mount cycle ran about 93 to 121 milliseconds, split between a fetch step and the pagedjs layout pass. The two stacked debounces, autosave then remount, added up to around 400 milliseconds, well above that compute cost, so lowering the debounce looked like a safe win.

Before changing it I checked whether the mount pipeline could overlap with itself. It could: the debounce timer only blocks a second timer from being scheduled while one is pending, it does nothing once a mount has started running. With the debounce comfortably above the mount's own duration this never showed up in practice, but shrinking it toward or below that duration would let a second mount start while the first was still mutating shared frame state.

I tried a lower debounce value locally and it felt fine, but only against the small sample book. Repeating the same measurement against a roughly 300 page real content book, on a single character edit with no follow up edits, gave a fetch step of 288 milliseconds and a pagedjs pass of 4502 milliseconds, for a mount total near 4871 milliseconds.

## Analysis

I put a synchronous timing trap directly in the mount and repaginate functions rather than guessing, following the house convention of instrumenting the real code path instead of reasoning about pagedjs internals abstractly.

The jump from about 120 milliseconds on the small book to about 4.9 seconds on the real one doesn't fit a debounce problem. Reading the preview body route and the function it calls explained it: every mount asks the server to render the whole book in one pass, not just the chapter that changed, and pagedjs paginates that entire output from scratch. Cost scales with total book size, not edit size, so no debounce value changes that relationship. It only looked like a debounce problem because the small book's compute cost happened to be smaller than the debounce itself.

That 4.9 second compute window also means the dormant overlap race from the observations above is no longer dormant in practice, a real editing session will keep landing new mounts while one is still running. I fixed it regardless of the debounce outcome: a small piece of state now tracks whether a mount is in flight, a mount request that arrives mid pass sets a pending flag instead of starting immediately, and the in flight mount reruns once more right after it finishes. I verified this by triggering an HMR update mid pagination pass and confirming one clean cycle followed by the queued one, instead of an interleaved mix of two passes touching the same iframe state.

## Conclusions

Confirmed: the real cost behind preview sluggishness is that every edit re-renders and repaginates the entire book, independent of which chapter changed or how small the edit was. Filed as issue:

```text
https://github.com/meowpow-png/shelfmade/issues/6
```

Ruled out: the remount debounce as a meaningful lever. It only dominates at the scale of the small bundled sample book; at real book sizes the full repagination pass is several seconds and any plausible debounce value is noise beside it. The debounce constant is unchanged from its original value in the codebase.

Confirmed and fixed, independent of the above: a mount landing while an earlier one is still running now queues and reruns instead of starting concurrently. This closes a real race on shared frame state, one the debounce only hid at small scale, and holds regardless of whatever debounce value is chosen later.

Not addressed here: the actual fix for the full book repagination cost. That needs per chapter pagination caching, which is design work this investigation didn't reach. The proposed approach and its open questions are on the issue above as a comment, not duplicated here.
