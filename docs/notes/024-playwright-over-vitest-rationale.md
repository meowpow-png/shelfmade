---
area: tests
tags:
  - playwright
  - vitest
  - test-runner-architecture
---

# Note: Playwright over Vitest rationale

## Context

I looked at another project of mine, a personal homepage, to see how it splits its test runners, since I was wondering whether Shelfmade should introduce Vitest for its unit-style tests and for a planned build/packaging test category. The homepage project uses Vitest for unit tests, Playwright for end-to-end tests, and a separate Vitest config for build tests that read already-built output. I wanted to understand what that split actually buys before deciding whether to bring it here.

## Observations

The homepage project keeps three test layers in two runners. Unit tests run under the default Vitest config. Build tests run under a dedicated config that only takes effect after a production build, reading from the already-built output directory through a small set of shared filesystem helpers. End-to-end tests run separately under Playwright.

Shelfmade currently runs all three of its own test layers, unit-style, browser pagination, and server-backed integration, through a single Playwright config. I checked how pagination specs actually work and found they all go through a shared fixture that opens a real page and inspects rendered layout, so running them against both the chromium and firefox projects is meaningful: browser engines can lay out CSS differently, and that is exactly the kind of regression that category exists to catch.

I then checked the unit-style specs under the books test directory and found a different picture. About a dozen of them import the base Playwright test function directly and never request a page, context, or browser fixture in any test body. Examples:

```text
tests/books/book-slugify.spec.ts
tests/books/book-data-resolution.spec.ts
tests/books/book-title.spec.ts
tests/books/book-mdx-cache.spec.ts
tests/books/book-order-backfill.spec.ts
tests/books/book-integration-lock.spec.ts
```

Playwright fixtures are lazy, so none of these ever launches a real browser in either project today. They still run twice, once under the chromium project and once under firefox, because the existing config only excludes the book-integration specs from those two projects, not this unit-style group.

## Analysis

The case for adopting Vitest rested on two things: faster iteration on pure logic tests, and a ready-made pattern for the build/packaging test category that is still unimplemented here. Both are real benefits in isolation, but neither requires a second test runner specifically.

Pagination tests need a real browser layout engine regardless of what runs the rest of the suite, so Playwright stays load-bearing no matter what. Given that, the isolation homepage gets from a second Vitest config is something Playwright's own project and testMatch system already provides inside Shelfmade's existing config. The book-integration specs prove this: they are already routed to dedicated single-worker projects purely by filename pattern, with their own timing and setup. A future build-test category that reads post-build dist output could follow the same pattern, a project matched by filename, rather than a second config and dependency tree.

The actual waste I found, the unit-style specs running twice for no reason, comes from a gap in the testIgnore list, not from a missing toolchain. Nothing about those tests depends on a browser engine, so there is nothing for Firefox's project to catch that Chromium's run didn't already cover.

## Conclusions

Confirmed: pagination tests require a real browser and genuinely benefit from running against both chromium and firefox, since they check rendered layout output.

Confirmed: about a dozen unit-style specs under the books test directory never touch a browser fixture and currently run redundantly across both main Playwright projects.

Ruled out: introducing Vitest as the right fix for either the redundant unit-style runs or the planned build-test category. Playwright's existing project and matcher mechanism already covers the isolation a second runner would provide, and splitting runners would add a second config and dependency tree for a benefit that is mostly available by fixing the matcher.

Decided: the redundant unit-style specs should move into their own dedicated Playwright project, matched by filename the same way book-integration specs are, with no browser-specific use configuration since nothing in that project ever launches one. The build-test category, when it gets implemented, should follow the same project-and-matcher pattern instead of a separate test runner.

Still open: revisit Vitest only if the pure-logic suite grows large enough that Playwright's per-project overhead becomes a real iteration-speed problem on its own.
