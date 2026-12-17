---
area: dev-server
tags:
  - css
  - hmr
---

# Note: Chrome CSS hot-reload outside Vite's module graph

## Context

The editor chrome stylesheets need to hot-reload while I edit them, not fall back to a full page reload. Commit b26e896 tried this by importing the files as real ES modules just to get them into Vite's module graph for CSS HMR, while keeping the existing link tags for first paint. That caused a duplicate insertion race: Vite's JS-side CSS handling still inserted a second style tag on a full reload even though a link tag for the same rules was already there, forcing a visible recalculation. Commit 23cee11 fixed the race by removing those imports. The question left open was how to get real hot-reload back without reintroducing it.

## Observations

These five stylesheets are served through custom middleware at one stable path, kept identical between dev and a published consumer site. That path sits entirely outside Vite's resolve and transform pipeline. Vite's native CSS HMR works by matching an edited file to the link tag for its resolved module path and rewriting its href; with no module record for these files, that match can never happen, no matter how else the file is imported.

A hand-built equivalent fixed it instead: a server watcher emits a custom event over the existing WebSocket per changed file, and a client listener rewrites the matching link tag's href with a cache-busting query parameter. That introduced a second bug: the asset route resolved the request path including the new query string, the lookup failed, and the request fell through to an HTML catch-all, which the browser refused to apply as CSS under no-sniff. No existing test caught this, since they only check that the watcher sends the right message, not that the follow-up request succeeds.

## Analysis

The constraint is architectural, not incidental: these stylesheets use a stable URL on purpose so dev and production resolve identically, the same reason pagedjs's book-CSS fetch needs raw bytes instead of a JS-wrapped module (note 003). Any asset routed outside Vite's module graph is unreachable by Vite's own HMR, no matter how it's otherwise imported, and a plain client-rendered entry point with the same stable-URL requirement would hit the same wall. The WebSocket-plus-href-swap bridge is the direct cost of that stable URL, not a workaround for a design that should have used Vite's own mechanism.

The query-string regression is a narrower lesson about test shape: a test asserting the right WebSocket message can pass while the resulting browser request still fails, if nothing exercises that request end to end. It only surfaced once the reload was tried live in a browser.

## Conclusions

Confirmed: Vite's native link-based CSS HMR cannot apply to any asset deliberately served outside its module graph, which is why this case needed its own WebSocket event and client-side href rewrite rather than leaning on Vite's built-in handling.

Confirmed: a cache-busting query string added to a reloaded asset's URL has to be accounted for by every route that later resolves that URL back to a file. The asset route here originally resolved the full request path including the query string; stripping it before matching fixed the regression.

Ruled out: treating the duplicate-insertion race as a reason to avoid a stable serving URL for these files. The race came from mixing two delivery paths for the same CSS, not from the stable URL itself, and the stable URL is a hard requirement given production parity.

Still worth remembering: a message-level test for a watcher-to-client notification does not substitute for a live check of the HTTP request that notification is supposed to produce.
