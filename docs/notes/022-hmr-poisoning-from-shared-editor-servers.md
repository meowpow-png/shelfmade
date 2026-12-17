---
area: tests
tags:
  - vite
  - hmr
  - glob
  - flakiness
  - playwright
---

# Note: HMR poisoning from shared editor servers

## Context

I had just removed the per-file portBase overrides so most editor specs would share one worker-scoped Vite server instead of each forcing its own, to cut per-test fixture overhead.

The full integration run started failing a test that had nothing to do with my change on its face: the external edit conflict spec's "Load external changes" test, intermittently, always the same test.

## Observations

- The failure reproduced inconsistently depending on which other spec files ran in the same suite, which ruled out a flat flake from the start.
- A minimal two-file pair of the immediately preceding spec plus the failing one did not reproduce it.
- Binary-search bisection across the preceding spec files, halving the candidate set each round, narrowed this from roughly a dozen suspects down to one file: the chapter row delete spec. Its last test deletes a non-selected chapter in the same book the failing test later edits.
- Rerunning just that one file followed by the failing one reproduced the failure on its own, cheaply and reliably.
- A synchronous trap on every raw watcher event for mdx files caught the real sequence in one full run. The watcher did see the external edit's change event. Right next to it, the dev server's own terminal output read page reload for that exact chapter file, not hmr update like every other chapter edit in the same run.
- Nothing about this was visible from a test's own assertions or the browser console, since the reload lands on the same final content either way. The terminal line was the only trace of it.
- Once isolated, the same two-file trap run showed the full picture: after the delete test runs, every later edit to that same chapter path logs page reload instead of hmr update, for the rest of that server process's life, regardless of which spec file does the editing.

## Analysis

Two guesses came before the real cause, both wrong in the same way.

The first guess was that a different spec, the pagination selection fallback test, was responsible. It deletes a chapter through a raw unlinkSync rather than the app's delete route, the way an existing testing convention warns against for raw deletes, so I reasoned it might be racing the dev server's watcher. Isolating that spec onto its own server did not fix the external edit failure. It only stopped two other, unrelated tests from failing in the same run.

The second guess followed a different reload log line that appeared next to two CSS live reload specs running shortly before the failure. I guessed those were corrupting the shared module graph and implemented a fix for that before confirming it. A clean run with those two specs excluded from the suite entirely disproved it outright.

Both guesses were implemented before being tested against a controlled comparison. That sequencing, not the guesses themselves, was the actual mistake.

The real mechanism: deleting a chapter removes its file from Vite's module graph. The test fixture's shared reconciliation step restores a deleted chapter back to its pristine content between tests, but it does so with a raw file copy, not through the app's create route. When that file reappears at the same path later, Vite can no longer hot-patch its own eager glob import of every chapter file in that directory, since that import list is a static set resolved at transform time. Its fallback for a reoccupied path it had already pruned is a full reload, permanently, for that path, for the life of the process.

This turned out to be the same underlying Vite behavior documented in notes 011 and 014, not a new one:

- Note 011 found that chapter creation picking a freed filename off a live disk scan reoccupied a pruned path the same way, and fixed it with an in-memory high water mark so a filename is never reissued.
- Note 014 found that chapter deletion itself double-fires an unlink event, and fixed the second, redundant one with a one-shot suppression map.

Neither fix covers this case. The high water mark only protects auto-generated filenames handed out by chapter creation; the reconciliation fixture deliberately restores the one fixed, literal filename a sandbox book always has, so there is no new name to pick instead. The unlink suppression only deduplicates two firings of the same single delete; it has nothing to do with a file reappearing afterward.

Because real chapter creation always goes through the high water mark, a real user deleting then creating a chapter through the app's own UI never reoccupies the old path on their own. Whether a chapter file restored outside the app entirely, for instance from a backup or a version control checkout, could reoccupy a path a running dev server had already pruned and trigger the same reload for a real user, is a question I have not tested.

A production-level fix would mean teaching the reconciliation step to force Vite to invalidate and regenerate that eager glob import whenever it recreates a chapter file. That is new machinery with its own risk, for a problem this particular recreate path is the only thing that triggers. Test isolation was the cheaper, lower-risk call.

I also checked whether whole-book deletion carried the same risk on the shared server. It theoretically does, and worse, since deleting a book is a raw recursive directory removal with no equivalent of the unlink suppression that chapter deletion already has. It is not a live problem today only because the books layer's tests already give every single test its own fresh server and sandbox, a design that predates this investigation and was never about HMR at all. An earlier, unrelated audit had already measured that layer as cheap enough per test that there was never a reason to share servers there in the first place.

## Conclusions

Confirmed: deleting a chapter on a shared editor server permanently breaks hot module reload for that exact file path, for the rest of that server process's life, for any later edit to it from any spec. Caught directly from the dev server's own terminal output under a synchronous trap, not inferred.

Confirmed: this is a third, previously unprotected path into the same Vite eager-glob-reload behavior documented in notes 011 and 014, triggered specifically by the test reconciliation fixture's raw recreate of a deleted chapter file, which neither existing fix covers.

Ruled out:

- The pagination selection fallback spec's raw chapter delete as the cause of this specific failure, confirmed by isolating it without the failure going away. Its own raw delete remains a separate latent risk that stayed isolated anyway.
- The CSS live reload specs as the cause, confirmed by a clean run with those specs excluded entirely rather than inferred from a log line.
- Whole-book deletion as a live risk today, despite carrying the same theoretical mechanism, because that layer's tests were never sharing a server to begin with, for reasons unrelated to this investigation.

Fix: searched the whole editor suite for every spec that deletes one or more chapters, found five, and gave each its own dedicated server instead of attempting a production-level fix to the reconciliation fixture. The dedicated-port helper functions were named for the reason each spec needs isolation, chapter deletion being one of three such reasons now documented in code, rather than left as an unexplained list of port numbers.

## Follow-up: 2026-12-08

Checked the open question on line 38: deleted a chapter via the app, raw-copied it back to the same path, then edited it. The dev server logged hmr update throughout, never page reload.

Vite 8.3.8's own glob-import plugin already re-flags the importer module on any file create or delete, which explains the result; this isn't a newer fix, the version was pinned the same at the time of this note.

No evidence this affects real users. Treating as closed.
