---
area: live-preview
tags:
  - race
  - async-ordering
  - hmr
  - client
---

# Note: Responses can resolve out of send order

## Context

Note 016 fixed concurrent mounts racing each other's execution, coalescing a mount request that arrives while one is still running into a single rerun once the in-flight one finishes. That fix assumed whichever rerun happened last would reflect the latest state. Once the preview pipeline grew three independent triggers, a live edit being typed, a chapter switch reusing cached html, and a hot reload echoing a save, that assumption stopped holding. Each trigger does its own async work, and nothing enforced that the order their responses resolve in matches the order the triggers actually happened in.

## Observations

A live edit's fetch and a hot reload's remount triggered close together could resolve in either order, and a chapter switch skips a fetch entirely by reusing cached html, so it could resolve before or after either. The existing coalescing state only tracked whether a mount was in progress. It had no way to tell a response that resolved late from an older trigger apart from one that actually reflects the latest edit, so whichever one happened to land last would simply overwrite the other, regardless of which one was actually newer.

## Analysis

I gave every trigger a single shared counter, reserved the moment its async work starts rather than when it resolves, since send order is the only order that is actually meaningful here. Each mount attempt now carries its own number, and a mount is only applied if its number is newer than the last one actually applied, so a response that resolves late from an older trigger is dropped instead of overwriting a more recent one.

A second problem survived that fix on its own. A save triggers a hot reload, which in turn wants to remount the preview from the module's freshly reloaded state. That remount reserves its number at the moment it finally runs, after the edit's own push already reserved and likely already resolved, so by the numbers alone it reads as the newer of the two. But it is not a response to anything new, it is an indirect echo of the same save that produced the edit it would be overwriting. I added a short time window after a live edit during which a pending hot reload remount is dropped entirely rather than compared by number, since comparing by number alone would let a technically later but not actually fresher trigger win.

## Conclusions

Confirmed: once more than one independent source can produce a mount, the order their responses resolve in cannot be trusted to match the order the triggers happened in, and coalescing alone, which only prevents overlap, does nothing to fix that.

Confirmed and fixed: a shared counter reserved at the start of each trigger's own async work, compared against the newest one already applied, correctly drops a late arriving response from an older trigger.

Confirmed and fixed separately: a trigger can be the technically latest by that same counter while still carrying content that is not the freshest, if its own input is an indirect echo of something older rather than a direct response to the newest edit. That case needed its own short suppression window rather than being solved by the counter at all.

Worth carrying forward: a sequence number only orders triggers by when they started, not by whether their content is actually current. Any trigger whose input can lag behind what it is being compared against needs its own check beyond the sequence number.
