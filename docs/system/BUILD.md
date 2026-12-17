# Build

This explains what `npm run build` actually produces, and why `dist/` can't be treated as a self-contained output directory.

## Compiling

The build turns the package's Node-side TypeScript into runnable JavaScript in `dist/`, resolving the `@/...` path aliases the source uses into plain relative imports along the way, since Node can't resolve those on its own. The browser UI is TypeScript too, but it's a separate case; see below.

```mermaid
flowchart LR
    Src["src/ (Typescript)"] -->|compiled| Dist["dist/ (JS + .d.ts)"]
```

## Copying

`src/runtime` and `src/assets` hold plain CSS, JS, and other files meant to be read or served as-is, not TypeScript for `tsc` to compile. This pair is copied into `dist/` unchanged.

Compiled code mostly resolves these paths relative to an _uncompiled_ `src/` directory sitting as a sibling of `dist/`, not relative to the copies inside `dist/`. The runtime copy isn't read by any code path this way. The assets copy is the exception: one place resolves relative to its own location inside `dist/`, so that copy is what it actually reads.

```mermaid
flowchart LR
    Runtime["src/runtime/"] -->|copied, unchanged| DistRuntime["dist/runtime/"]
    Assets["src/assets/"] -->|copied, unchanged| DistAssets["dist/assets/"]
```

## What ships

`package.json`'s `files` field determines what's published to npm, separately from what the build produces. A published package ends up containing the following content side by side:

```mermaid
flowchart TD
    Bin["bin/"]
    Dist["dist/\n(built)"]
    RawSrc["src/ paths\n(raw source)"]
    Template["template/"]
```

- `bin/` and `dist/` come from the build
- The copied pair above ships twice: once inside `dist/`, and again as its own raw, uncompiled sibling, since compiled code mostly resolves it that way
- A handful of other `src/` paths ship only as raw, uncompiled source, listed individually in `files` because the build never puts them anywhere on its own
- `template/` ships untouched, unrelated to anything under `src/`

Anything under `src/` that isn't one of those listed paths never ships as source at all. It only reaches a consumer in compiled form, inside `dist/`.

## Entry points

Two consumer entry points read from `dist/`:

- The CLI binary
- A library entry point, for a project that imports Shelfmade's public API

Both depend on the sibling layout described above: wherever their compiled modules end up, `src/` must be found one level up from them, exactly as it is in this repo.

## Client UI

`src/client`, Shelfmade's own browser UI, ships as real TypeScript/TSX source and is never compiled by the main build. What happens to it next depends on which command is running.

`shelfmade dev` transforms it with Vite at request time, trading a live-transform cost for instant edits.

`shelfmade serve` instead reads a chrome bundle pre-built ahead of time by `build:chrome` (`vite.config.chrome.mts`), which writes compiled chunks and a manifest into `dist/client/`. It resolves entry URLs from that manifest and fails fast if it's missing, rather than falling back to a live transform.

```mermaid
flowchart LR
    Src["src/client/ (TSX)"] -->|dev: live Vite transform| DevServer["shelfmade dev"]
    Src -->|build:chrome, ahead of time| DistClient["dist/client/\n(chunks + manifest)"]
    DistClient -->|serve reads the manifest| ServeServer["shelfmade serve"]
```

## Chrome bundle

Each page gets its own entry chunk. Rollup automatically splits out whatever those entries share into separate chunks too:

| Chunk           | Contents                            | Loading                                   |
| --------------- | ----------------------------------- | ----------------------------------------- |
| `book-page`     | Book page's own app code            | Eager entry                               |
| `index-page`    | Books list's own app code           | Eager entry                               |
| `vendor-react`  | `react` + `react-dom`               | Eager, shared by both entries             |
| `chrome-shared` | Icons, `RowMenu`, and `radix-ui`    | Eager, shared by both entries             |
| `editor`        | The editor component and CodeMirror | Dynamic, fetched once a chapter is opened |

CodeMirror is the one chunk split deliberately rather than left to Rollup: nothing on the book page needs it until a chapter is actually opened, so it sits behind a dynamic import instead of loading with everything else.
