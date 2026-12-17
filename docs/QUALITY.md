# Quality

Quality check passes when:

- the project builds
- code is formatted, linted, and type-checked
- there are no unused exports or dependencies

Run all quality checks:

```sh
npm run qualitycheck
```

That runs all quality checks sequentially. It keeps going even if one of them fails, so you see everything that's wrong in one pass instead of one at a time.

## Formatting

Formatting uses Prettier, catching spacing, quotes, that kind of thing.

Instead of fixing it by hand, run:

```sh
npm run format
```

## Linting

Linting uses ESLint for JS/TS and Markdown, catching real bugs Prettier won't touch. ESLint doesn't understand CSS though, so Stylelint covers that instead.

Most of it can be fixed automatically too:

```sh
npm run lint:fix
```

## Type checking

Type checking uses plain `tsc --noEmit`. There's no auto-fix here, you actually have to fix the types:

```sh
npm run typecheck
```

`examples/sample-book` is type-checked separately, after `build`, since it resolves the `shelfmade` dependency through `dist/`:

```sh
npm run typecheck:examples
```

It also needs the example's own dependencies installed, so `shelfmade` resolves there too. `npm run dev` installs it for you, but `npm run clean` removes it again, after which `npm run setup` puts everything back.

## Build

The build script runs `tsc`, then `tsc-alias`, then copies `src/runtime` and `src/assets` into `dist/`. So it doubles as a check that path aliases resolve correctly, not just that types are valid, and it's also what makes the published package runnable: the engine loads the runtime's pagination rules and styles from that copied output.

```sh
npm run build
```

## Exports and dependencies

Knip is used for flagging unused files, exports, and dependencies. No auto-fix here, if it flags something you either delete it or it's a false positive:

```sh
npm run knip
```

`examples/**` and `template/**` are excluded on purpose, not an oversight: those books are discovered by the CLI through filesystem convention (`book.config.ts`, `App.tsx`, etc.), never statically imported, so knip's static analysis can't see the real usage and flags everything in them as unused.

## Tests

Tests use Playwright, checking the pagination rules against the fixtures in `tests/fixtures/` in both Chromium and Firefox. They aren't part of `qualitycheck`, so run them separately, on your machine or in the Playwright container, which has both browsers installed:

```sh
npm test
just test
```

## Example book

`examples/sample-book/` is a book project structured like a real one, linked to this repository with a `file:` dependency.

Not every `qualitycheck` step treats it the same way:

| Check      | Covers it? | Notes                                                                                                           |
| ---------- | ---------- | --------------------------------------------------------------------------------------------------------------- |
| Format     | Yes        | No ignore rule excludes it.                                                                                     |
| Lint       | Yes        | No ignore rule excludes it.                                                                                     |
| Type check | Yes        | Separately, via `typecheck:examples`, after `build` (see above).                                                |
| Build      | N/A        | Builds the `shelfmade` package, not the example; the example is smoke-built separately in CI (`example:build`). |
| Knip       | No         | Excluded on purpose (see above).                                                                                |

Preview it at `http://localhost:8080` with live reload:

```sh
npm run dev
```

Render it with the CLI only, without serving:

```sh
npm run example:build
```

Print it to PDF, on your machine or in the Playwright container, writing into `examples/sample-book/dist/`:

```sh
npm run example:pdf
just example-pdf
```

To try `init` before Shelfmade is published, pass `--link`: the new project depends on this checkout through a `file:` link instead of the npm release:

```sh
npm run build
node bin/shelfmade.mjs init ../my-book --link
```

## Git hooks

Lefthook runs quality checks before every `git push`, so a broken build or failing check never leaves your machine.

Hooks are installed automatically by the `prepare` script, which runs on `npm install` and `npm ci`, so there's nothing to set up by hand.

## CI

GitHub Actions runs CI on pushes and pull requests targeting `main` and `dev` when relevant files change, and it can also be started manually. A `Detect Paths` job checks which paths changed and gates the other two jobs accordingly, so e.g. a change under `docs/**` alone runs **Quality Checks** but skips **Test**. Manual runs (`workflow_dispatch`) always run both jobs regardless of what changed.

There are two jobs:

- **Quality Checks** runs the same checks as `npm run qualitycheck`
- **Test** runs the Playwright tests in both browsers, then builds the sample book

Docs-only changes skip the **Test** job. Each job runs all of its checks even if one fails, then reports the results in the job summary.

In CI, a failing test is retried up to two times and `test.only` fails the run. When tests fail, the report and traces are uploaded as the `playwright-results` artifact.
