---
area: tests
tags:
  - chokidar
  - live-socket
  - flaky-tests
---

# Note: chokidar watcher ready race

## Context

I was writing a new integration spec, `tests/integration/live-socket-resync.spec.ts`, to cover the external-edit resync WebSocket feature, which previously had zero test coverage. Both tests follow the same shape: connect to the live socket endpoint, write a chapter file on disk, and expect a chapter-changed broadcast to arrive.

## Observations

The very first version of the test hung for the full fixture timeout with no output at all. The socket connected fine, but no message ever arrived.

I added a hard timeout race around the socket's open and message promises directly in the test. That showed open resolved quickly but message never did, which narrowed the problem to the watcher or broadcast side rather than the WebSocket plumbing itself.

I then added synchronous logging traps directly in the real code path, rather than relying on async logging that would only show its own stack:

```text
src/server/watch.ts         installChapterContentReload's 'all' listener
src/server/live-socket.ts   broadcastLiveEvent
```

These traps showed the watcher's `ready` event firing after both the socket's `open` event and the test's file write. Calling the watcher's `getWatched()` at that point showed the file was known to chokidar but not yet actively watched when the write happened.

## Analysis

Calling `add` on a chokidar watcher returns immediately, but chokidar's attachment of a native watcher to every nested directory happens asynchronously afterward, finishing only when the `ready` event fires. A write that lands after `add` returns but before `ready` fires is silently missed: no error, no event.

I ruled out two other candidates before landing on this explanation. An unrelated stale lock directory left over from a killed run turned out to be a red herring. I also toggled an unrelated Vite dev server config added earlier in the same session for a different bug:

```ts
hmr: { server: httpServer }
```

Removing it reproduced an unrelated port collision but didn't change the hang, so it wasn't the cause either.

To confirm chokidar itself has no bug, I wrote a standalone Node script outside the server and test harness that watched an equivalent nested directory structure. It fired its change event correctly once `ready` had fired, confirming the issue is pure sequencing between "server reports listening" and "chokidar's own scan completes," not a chokidar defect.

This gap isn't new. The old Vite-owned-watcher model had the identical async-ready gap; it just never had a test that wrote in the same tick the server reported ready, so nobody had hit it before.

## Conclusions

Confirmed: resolving the watcher's `add` call does not mean the watcher is actively attached. Only the `ready` event guarantees that. A write landing in the gap is silently dropped, with no error signal of any kind.

Confirmed: this gap is production-harmless at current scale. It's milliseconds to low hundreds of ms for a book-sized tree, far shorter than the time a real person needs to open an editor after starting the dev server. Only a test hits it, because a test can write in the exact same tick the server reports ready.

Ruled out: the stale lock directory and the Vite `hmr` config change were both eliminated as causes through direct toggling against the reliable hang repro.

Fix applied, test-only. I added a `warmUpChapterWatcher` helper that writes repeatedly every 150ms while racing for the first live event, then clears the retry and waits out a multiple of the reload debounce window to drain any trailing debounced broadcast before the test's real assertions attach. A fixed sleep was deliberately rejected as a fix since it would just trade a hang for flakiness; retry-until-first-event stays deterministic regardless of how long the scan takes.

This warm-up-then-measure shape isn't new to the suite. The `bookOrderServer` fixture in `tests/integration/test.ts` already does the same thing for a different async-readiness gap, warming eager order backfill before measuring a reorder's writes.

Two side effects came out of this work:

- `CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS` exported from `src/server/watch.ts`
- `bookLiveSocketServer` added as a new fixture to `tests/integration/test.ts`

The constant was exported so the test could derive its drain wait from the real value instead of hardcoding it.

Not pursued as a production fix. If a much larger book tree, or a future production-serve startup sequence, ever widens this window meaningfully, it's worth revisiting with a real ready-event wait in the chapter content reload setup rather than assuming the watcher's `add` call is synchronous.
