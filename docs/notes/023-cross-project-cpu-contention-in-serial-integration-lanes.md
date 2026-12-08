---
area: tests
tags:
  - ci
  - playwright
  - contention
  - flakiness
---

# Note: Cross-project CPU contention in serial integration lanes

## Context

Following up on the shared-editor-server work in note 022, I compared two real CI logs end to end: one from the run before that fix landed, one from the run after. The after-run came back faster, but by less than the earlier overhead analysis had projected, so I went looking for what was eating the difference before deciding whether there was anything left worth optimizing.

## Observations

Overall run totals, both logs, both covering the same 406 tests:

```text
Before (log1): 404 passed, 1 flaky, 1 skipped, total 8.1m
After  (log2): 405 passed, 0 flaky, 1 skipped, total 6.3m
```

Per-project wall-clock spans for the two serial book-integration projects, which run concurrently with each other on the same CI runner:

```text
Before (log1): chromium-book-integration 451.8s, firefox-book-integration 462.8s
After  (log2): chromium-book-integration ~353.1s, firefox-book-integration ~343.6s
```

Inside the after-run, one specific transition stood out. Firefox's boot into a spec that gets its own dedicated Vite server took far longer than the equivalent transition on chromium, even though both are structurally the same operation: a fresh sandbox, a fresh server, a fresh lock cycle.

```text
firefox-book-integration:
  test #309 (book-editor-chapter-delete, last test of that file) completes 04:17:40.451, duration 1.3s
  test #310 (book-editor-chapter-row-delete, first test, dedicated server) completes 04:19:02.858, duration 3.0s
  gap = 82.4s, of which only 3.0s is the next test's own reported duration

chromium-book-integration, same file transition:
  test #373 completes 04:19:16.605, duration 1.0s
  test #374 completes 04:19:27.192, duration 2.2s
  gap = 10.6s, of which 2.2s is the next test's own reported duration
```

That leaves roughly 79.4s of unaccounted boot overhead on firefox against roughly 8.4s on chromium for the same kind of transition, about a tenfold difference.

During firefox's stalled window, the log shows chromium-book-integration producing a dense, continuous stream of Vite HMR update and page reload lines for the client bundle and book CSS files across that same stretch of time, consistent with a CSS-live-reload spec running on chromium at that exact moment.

## Analysis

Both integration projects are pinned to a single worker internally by design, serial, to respect the book-integration lock. The only resource they still share is the CI runner's own CPU. The size of the asymmetry rules out a per-file-boot explanation on its own, since both transitions are doing the same work; the one thing that differs between them is what the other project happened to be doing on the shared runner at that moment, and the log shows the other project mid-burst exactly then.

That is a correlation observed once in one log, not a forced or repeated reproduction. Given the cost of setting up a controlled comparison against the size of the potential win, I treated this as a strong enough lead to act on rather than something to prove further first.

The structural fix I chose was to give each project its own CI runner, a GitHub Actions matrix over browser, rather than trying to reorder or throttle specs to dodge this specific collision. That removes the entire class of contention regardless of which spec happens to be heavy at any given moment, instead of chasing one instance of it.

Before implementing, I assumed two parallel runners would roughly double the billed compute minutes for a shorter wall clock, since billing is per runner-minute summed across jobs, not by wall-clock span. That assumption did not hold: the old single job installed and cached both browsers together, while each matrix job now installs only its own single browser, which is cheaper, and the fixed setup cost, checkout, dependency install, build, is small relative to the serial integration lane's own runtime. The predicted doubling did not show up in the real numbers.

Two other changes landed in the same push as the matrix split: scoping the sandbox reconciliation fixture to only the books a test's own open-book calls actually touched, and removing two now-redundant per-file resets left over from an earlier serial-mode cleanup. That is a real limitation on this note's conclusions.

## Conclusions

Confirmed: CI wall-clock time improved substantially after the per-browser split, measured directly from a real CI run rather than projected.

```text
Prior combined single job: 7m38s total
After the split, Playwright already cached:
  chromium job: 3m11s total, test step alone 2.7 min across 203 tests
  firefox job:  4m36s total, test step alone 3.0 min across 202 tests, 1 skipped
```

Since the two now run on separate runners in parallel, overall wall clock is the slower of the two, 4m36s, down from the old single job's 7m38s. Billed compute minutes, the sum of both jobs, came out close to unchanged (3m11s + 4m36s versus the old 7m38s), not doubled.

Confirmed: one concrete instance of a roughly 79s dedicated-server boot stall on firefox, about ten times the equivalent chromium boot, coincident with chromium running a burst of HMR and CSS reload activity in the same window. This is solid evidence that cross-project contention is a real, non-trivial cost on a shared runner, not just a theoretical risk.

Ruled out: nothing definitively, in either direction. The stall was observed once, by correlation, not reproduced deliberately or isolated with a before/after run that held every other variable fixed.

Not confirmed: how much of the overall CI-time improvement is attributable to removing contention specifically, as opposed to the sandbox-reconciliation scoping and dead-reset removal that shipped in the same push. All three changes landed together, so the result is their combined effect, not a clean measurement of contention alone.

Decision: kept the per-browser CI matrix split regardless of that ambiguity. It removes an entire class of possible slowdown and flakiness at no net compute cost in the numbers observed, and the exact attribution question was judged not worth the cost of an isolated comparison run to resolve further.
