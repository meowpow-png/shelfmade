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

`src/client`, Shelfmade's own browser UI, ships as real TypeScript/TSX source and is never compiled by the build. It's transformed by Vite at request time instead, inside the dev server, whether that's running against this repository or an installed copy.

No pre-built, bundled alternative exists; every session pays Vite's live transform cost.
