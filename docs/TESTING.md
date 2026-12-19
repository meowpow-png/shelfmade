# Testing

This document covers project-specific instructions for writing, running, and maintaining tests.

## Test types and when to use them

All tests use Playwright, but they do different jobs:

| Test type                                | What it does                                                                         | Use it for                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| **Unit-style tests**                     | Call the code directly, without starting a browser or server                         | Focused engine behavior, including cases that only need an isolated filesystem sandbox         |
| **Browser pagination tests**             | Open small HTML/CSS fixtures and check the generated pages                           | Pagination rules and layout regressions                                                        |
| **Server-backed book integration tests** | Start Vite with an isolated book sandbox and drive the HTTP or editor flow           | Server, file changes, editor interactions, or request handlers                                 |
| **Build and packaging tests**            | Read `dist/`'s own contents after a real build, without starting a browser or server | Catching output that drifts from source, independent of whether anything downstream still runs |

Start with the smallest layer that covers the change: test direct logic directly, reach for a pagination fixture when layout matters, use a server-backed sandbox only when the running book or editor flow matters, and reach for a build test only when the thing to verify is `dist/`'s own output.

Each type maps to its own Playwright project:

- `unit` for unit-style tests
- `chromium-pagination`/`firefox-pagination` for browser pagination tests
- `chromium-integration`/`firefox-integration` for server-backed book integration tests that drive a browser, `integration` for server-backed specs that never request the `page` fixture
- `build` for build and packaging tests

Neither `unit` nor `build` project ever opens a browser, but both still run on Playwright rather than a separate runner like Vitest, so the whole suite stays on one runner and one config; see [rationale](./notes/024-playwright-over-vitest-rationale.md) for why.

## Fixtures and sandboxes

Each test area has shared Playwright fixtures that handle its setup. Keep specs focused on the behavior under test: use fixtures to open layout fixtures, wait for pagination, start a test server, navigate the editor, or work with test content. Add shared setup to the relevant fixture rather than repeating it across specs.

Tests that read or write a book must create an isolated book sandbox through the shared sandbox helper. A sandbox is a temporary copy of the example book's source content and configuration, with the local package linked in. It is cleaned up with the fixture after the test or worker finishes.

Never mutate `examples/sample-book`. It is source material for sandboxes and local development, not a test workspace. Make all test-only edits in the sandbox.

Use the sandbox for a disposable directory too, even when the test never touches real book content, so the whole suite shares one disposable-filesystem mechanism rather than one-off temp dirs. Skip the sandbox only when the filesystem state has nothing to do with a book at all, like the order lock's own lock files; reach for the narrower helper that state already has instead.

Server-backed book tests reset automatically: before each test, the sandbox's book content and shared components are restored to the example book's pristine state, so a spec can freely create, delete, or edit files without cleaning up by hand. The reset fails the test, rather than passing silently, if anything is still out of sync afterward.

Delete a file through the real delete route rather than a raw filesystem call when the deletion should be visible to a freshly navigated page. A raw delete immediately followed by a new page load can race the dev server's file watcher and hang; the delete route avoids this by updating the watcher synchronously.

## Deriving expected values

When a test's expected value is itself a promise made elsewhere in source, derive it from that source instead of hardcoding a copy.

A copied literal can drift from the real contract silently; a derived value fails loudly when the contract actually changes. This applies broadly, to filenames and directory names, not just full paths or numbers.

- A `dist/` path: derive it from its real source, like a `package.json` field or the module that resolves it, rather than hardcoding a copy of the literal.
- A fixed sleep's duration: size it from the real debounce or timeout constant, not a copied number. Export the constant from its source module and import it in the test, computing the wait as the constant plus a margin.

If the constant lives in browser-only client code, wire it through the existing window-global-injection mechanism rather than hardcoding it. Keep the window property name distinct from its template placeholder, or the template engine's string replace corrupts the injected script.

## Server-backed book integration tests

Server-backed book tests live under `tests/integration/`, matched by that directory's spec pattern. Each project has one worker, so its tests run serially instead of competing with one another. The unit and pagination projects are unaffected and remain fully parallel.

Most of these specs run in the dedicated Chromium and Firefox integration projects, one real browser engine each. If a spec never requests the `page` fixture, tag each of its `test()` calls with `{ tag: '@no-browser' }` instead: Playwright fixtures are lazy, so it never actually launches a browser, and running it under both `chromium-integration` and `firefox-integration` would just repeat the same work twice. A tagged spec runs once, under the dedicated `integration` project, and is excluded from the two browser lanes.

Use serial mode only when tests genuinely depend on order.

One worker per project does not stop the Chromium and Firefox integration projects from overlapping each other. Shared server fixtures guard against this with a cross-process **book-integration lock**, taken before creating a sandbox and starting Vite, and released during teardown:

- Retries without blocking the event loop
- Reclaims stale locks from interrupted runs
- Times out rather than waiting forever

## When to isolate a server

Editor and server-backed fixtures default to one server shared for the lifetime of a worker, reused across every file that worker runs. Booting a sandbox and Vite server and taking the book-integration lock has a real wall-clock cost, so the shared default amortizes that cost across files instead of paying it per file.

Give a spec its own dedicated server only for a genuine functional reason: it needs a different starting sandbox, set up through a worker-scoped fixture option (like a custom `prepareSandbox`/`runtimeDir`) before Vite boots. Setting any worker-scoped option to a unique value per file forces a fresh server instance regardless of whether isolation is actually needed, so don't do it by convention or to "be safe." Only do it when the test mutates the sandbox in a way the shared server can't accommodate.

A spec with its own dedicated server is excluded from the automatic reset above and is responsible for re-establishing its baseline before each of its own tests.

## Order-lock behavior

Chapter-order writes use a per-content-directory lock (the **order lock**), distinct from the book-integration lock above. It protects both eager order backfill and runtime reorder requests, so concurrent processes cannot write competing chapter orders.

**When it's taken:**

- Only when needed: fully ordered content skips it
- Static builds never backfill or write source files
- Once acquired, the process re-reads the chapters before writing, so it works from the latest state

**Waiting behavior**: preserve these properties when changing any runtime behavior that writes chapter order.

- Cooperative: a blocked caller retries asynchronously, yielding to the event loop between attempts
- Stale locks from interrupted processes are reclaimed
- Acquisition times out rather than hanging forever

**Regression coverage** checks:

- Order assignment and preservation
- No-op reads and writes
- Static-build safety
- Lock-free reads for ordered content
- Event-loop yielding while waiting
- One-writer-at-a-time behavior

Reorder coverage also checks the resulting file changes through the running server.

## Build and packaging tests

Build tests assert that a real `npm run build` produces the right `dist/` output, files present, structure correct, independent of whether anything downstream actually works.

They don't start a browser or server, and they don't compare `dist/` against `src/`; a test that does either of those is a regression or integration test, not a build test, even if it happens to touch `dist/`.

Write a new one whenever a change adds or shifts a promise about `dist/`'s shape, something now expects a file, directory, or path to exist post-build that wasn't promised before. The test is warranted if nothing else would catch that promise going unfulfilled before a real user does.

Unlike the other three types, build tests depend on a real build having already run. Two things guarantee that, not either/or:

- A build always runs before the `build` project does, automatically, wherever it's selected, in CI, through `just test`, or for a single filtered file
- Each build test also asserts `dist/` exists and fails with a clear message telling the author to run `npm run build`, as cheap defense-in-depth in case the first guarantee is ever broken

Read `dist/` through a shared helper rather than one-off reads scattered per spec.

## Waiting for async behavior

Prefer an event-driven wait over a fixed sleep: `expect.poll`, `page.waitForRequest`/`waitForResponse`, or a web-first `expect(locator)` assertion, which already retries. A fixed sleep is only legitimate for two shapes, since neither has a done event to wait on:

- Proving an absence over a bounded window: no crash, no duplicate request, no stale state
- Simulating an external delay, like a slow response or a slow-loading image

## Running tests

| Command                                      | Where to run it      | What it does                                                                  |
| -------------------------------------------- | -------------------- | ----------------------------------------------------------------------------- |
| `npx playwright test <path-to-test.spec.ts>` | Anywhere             | Runs focused test; the Playwright config routes it by filename to its project |
| `npm run test:unit`                          | Inside the container | Runs only the `unit` project                                                  |
| `npm run test:pagination`                    | Inside the container | Runs `chromium-pagination` and `firefox-pagination`                           |
| `npm run test:integration`                   | Inside the container | Runs `integration`, `chromium-integration`, and `firefox-integration`         |
| `npm run test:build`                         | Inside the container | Runs only `build` project                                                     |
| `just test`                                  | Host only            | Starts dedicated Playwright container and runs the full suite                 |
| `just playwright npm run test:unit`          | Host only            | Runs a single layer through the dedicated container                           |
| `npm test`                                   | Inside the container | What `just test` runs under the hood                                          |

Note that agents already running in a Docker container cannot run `just test`, since it's a nested Docker command.
