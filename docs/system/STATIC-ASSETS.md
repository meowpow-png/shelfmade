# Static Assets

This explains how Shelfmade serves CSS, JS, images, and fonts, and why so much of it deliberately skips Vite's own pipeline.

## Overview

Three kinds of asset get served raw, straight off disk, instead of being transformed by Vite:

- The editor's own CSS, JS, fonts, and the paged.js polyfill
- A book's own CSS, images, and fonts
- Component CSS, which would otherwise pass through Vite like any other source file

## Bypassing Vite

Vite's dev pipeline works well for application code, but it has two problems for these assets specifically.

First, an installed copy of Shelfmade (not running through Vite at all) needs to serve the exact same files the exact same way. If dev mode served them through Vite's transforms, dev and production would diverge, and that gap could mask bugs.

Second, there's a more specific problem: pagedjs's Polisher (the part of paged.js responsible for stylesheets) fetches CSS using a plain XHR request. It expects a plain CSS file back. By default, Vite serves `.css` under `/@fs/` wrapped as a JS module meant for `import`, not for XHR. So Shelfmade's own plugin steps in front of both book CSS and `/@fs/...css` requests and serves the raw file itself before Vite gets a chance to wrap it.

```mermaid
flowchart TD
    Request["Browser requests a .css file"] --> Check{Shelfmade's plugin catches it first?}
    Check -->|yes| Raw["Served as plain text/css"]
    Check -->|no, falls through| Vite["Vite wraps it as a JS module"]
```

## Asset routes

**Runtime assets** are served through `/shelfmade/{assetPath}`, out of `src/runtime/`. That covers the editor chrome's own CSS/JS and fonts. One exception: the paged.js polyfill gets its own fixed path (`vendor/paged.polyfill.min.js`), resolved independently of the runtime directory. The route also strips any cache-busting query string off the URL first. A runtime CSS reload appends one to force a fresh fetch.

**Book assets** are served through `/books/{slug}/{assetPath}`, out of each book's own directory. The server first looks up which book the slug belongs to, using the same book-resolving logic the rest of the editor uses. Then it streams whatever file lives at that path inside the book's directory.

**Component CSS** is matched differently from the other two. It has no URL shape of its own. Instead, it's matched by being a `.css` file arriving through Vite's existing `/@fs/...` passthrough. Shelfmade's plugin watches for that pattern and re-serves it raw, for the same XHR reason described above.

```mermaid
flowchart LR
    subgraph Runtime
        A["/shelfmade/assetPath"] --> B["src/runtime/assetPath"]
    end
    subgraph BookAssets
        C["/books/slug/assetPath"] --> D["that book's own directory"]
    end
    subgraph ComponentCss
        E["/@fs/path/to/file.css"] --> F["same file, served raw"]
    end
```

All three go through the same raw-serving logic: check the file exists, set a `Content-Type` based on extension, set `Cache-Control: no-store` (so a stale cached response can't linger), and stream it. If the file isn't there, the request falls through to whatever's next in the middleware chain; there's no custom 404 here.

## Filesystem watchers

Vite's HMR only works for files it knows about, and none of these three asset kinds are in that graph. "Edit it, see it update" isn't automatic here: Shelfmade has to watch the filesystem itself and notify the browser of what changed.

### Runtime stylesheets

A dedicated watcher watches the runtime directory directly. If the changed file is one of a known set of editor chrome stylesheets, it fires a scoped `shelfmade:runtime-css-changed` event. The browser uses that to swap just that `<link>`'s href in place. Anything else in that directory (a JS change, for example) falls back to a full-page reload, since there's no safe way to hot-swap it.

### Book stylesheets

A second watcher watches each book's directory, plus every component CSS file that book depends on. Any `.css` change there fires a `shelfmade:book-css-changed` event scoped to that book's slug. This is the event `communication.md` already describes on the receiving end. It's what tells the browser to throw away its cached, paginated chapters and redo the layout work. A book stylesheet change might shift where pages break, so the cached layout can no longer be trusted.

```mermaid
flowchart TD
    RuntimeChange["A file changes under src/runtime/"] --> IsChrome{Is it one of the\nknown chrome CSS files?}
    IsChrome -->|yes| SwapEvent["shelfmade:runtime-css-changed"]
    IsChrome -->|no| Reload["Full page reload"]

    BookChange["A book's CSS changes\n(its own dir or component CSS)"] --> BookEvent["shelfmade:book-css-changed, scoped to that book's slug"]
```

Both watchers debounce their filesystem events. An editor can write a file out in one go but still emit more than one filesystem event for it; debouncing collapses that burst into a single notification instead of several.
