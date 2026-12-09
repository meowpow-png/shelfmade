# Issues

## Labels

Labels describe where an issue's root cause lives, not where it is noticed or where the fix ends up landing. This keeps the labels useful for finding every issue rooted in a given part of the codebase, even when the symptom shows up somewhere else.

For example, a rename that visibly reverts in the editor UI but is actually caused by server responses resolving out of order gets `server`, not `client`, because that's where the actual defect is.

| Label     | Root cause lives in                                         |
| --------- | ----------------------------------------------------------- |
| `client`  | `src/client/`, the browser UI                               |
| `server`  | `src/server/`, the dev server's SSR routing and editor CRUD |
| `engine`  | `src/engine/`, book discovery, MDX reading, HTML documents  |
| `config`  | `src/config/`, the book-project contract and its loader     |
| `runtime` | `src/runtime/`, the CSS/JS loaded by rendered documents     |
| `cli`     | `src/cli/`, the `init`, `dev`, `build` and `pdf` commands   |
| `tests`   | The test suite or test infrastructure, not app code         |

Several other labels exist (e.g., `documentation`, `wontfix` etc.) for triage and classification rather than code location, and can be combined with these freely.

Apply more than one of these labels when the root cause genuinely spans parts of the codebase, not when a fix happens to touch multiple files. A bug that needs coordinated changes on both the client and the server to close carries both `client` and `server`. A purely client-side bug that happens to also need a test fixture update doesn't need `tests` added on top.

If an issue's root cause isn't in any of these (e.g., missing documentation, a question about intended behavior, a one-off process problem), leave it unlabeled rather than forcing one of these labels on it. A forced label is worse than no label, since it misleads anyone filtering by it later.

Decide the label before posting the issue, not after. The create-issue request takes a `labels` array alongside `type`, so the label goes out in the same call rather than as a follow-up edit.

## Type

Whether an issue is a bug or a feature request is set through the issue type field, not through labels. Don't add a `bug` or `feature` label; the type field already carries that distinction and showing it twice invites them to drift out of sync.
