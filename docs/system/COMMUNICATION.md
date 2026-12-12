# Client/Server Communication

This explains how the browser and the server talk to each other during editing: how the editor gets there in the first place, what happens on each edit, what happens when you switch chapters, and what happens when a stylesheet changes. Shelfmade runs as either a dev server (backed by Vite, source served live) or a production serve (a pre-built chrome bundle, no Vite involved). Most of what follows is shared by both; where it isn't, that's called out.

## Overview

Opening the editor is itself one request: the server reads the book's chapters off disk and renders the full editor page (including that chapter data) in a single response. Everything after that is keeping browser and server state synchronized as things change.

There are two ways they talk:

- Regular requests, a standard HTTP request/response pair, for saving a chapter and asking for a fresh preview
- Live connections that stay open the whole time, which the server uses to push updates to the browser without being asked

Two separate live connections exist: Vite's own HMR WebSocket for stylesheet updates, and a dedicated WebSocket for chapter-content changes made outside the editor. The latter is kept separate because it must also work without Vite's dev server; stylesheet updates don't need that, in the sense that they only exist with Vite's dev server in the first place. A production serve has no Vite instance, so stylesheet changes there currently have no live-update path at all; see "Stylesheet updates" below.

```mermaid
flowchart LR
    Client["Client (browser)"] -->|save / ask for preview| Server[Server]
    Server -->|"pushes stylesheet updates (Vite HMR socket, dev only)"| Client
    Server -->|"pushes chapter-change notifications (dedicated socket)"| Client
```

## Saving and previewing

When you type, two separate things happen on their own small delay, not on every keystroke:

- The browser sends your current text to the server, and the server writes it to the chapter's file on disk. The browser can't do this itself; it has no access to your files
- The browser also asks the server for a fresh preview render

These are kept apart on purpose. If saving is slow for some reason, that shouldn't block the active preview. And if something goes wrong rendering the preview, that shouldn't risk data loss on the saved content.

```mermaid
sequenceDiagram
    participant Client as Client (browser)
    participant Server as Server
    participant Files as Host filesystem

    Client->>Server: send current text (after a short pause)
    Server->>Files: write it to chapter file on disk
    Client->>Server: ask for a fresh preview (after a short pause, separately)
    Server-->>Client: rendered content
```

## Pagination and caching

Page breaks aren't computed by the server. The browser renders the chapter into a hidden iframe and hands it to paged.js, a library that lays the content out page by page: it's the thing deciding where a page ends, pushing an overflowing paragraph to the next one. This has to happen client-side because it depends on how the content actually measures and flows in a real browser layout engine, not just its HTML structure.

paged.js does this destructively: it tears the content apart and rebuilds it as a sequence of page elements, which would produce visible layout thrashing in the active frame. So it always runs in a second, hidden iframe first. Once paged.js finishes, the finished page elements are moved (not re-rendered, the DOM nodes) into the visible frame.

```mermaid
flowchart TD
    Edit["Edited chapter content"] --> Layout
    subgraph Hidden["Hidden iframe"]
        Layout["paged.js lays out pages"]
    end
    subgraph Visible["Visible iframe"]
        Shown["Page elements shown to you"]
    end
    Layout -->|move finished page elements| Shown
```

The result is cached per chapter, keyed by chapter slug. This cache lives only in the browser's memory, not in any storage that survives a reload, so a full page reload discards it; every chapter is repaginated from scratch.

Opening a chapter that's already in the cache skips paged.js entirely: its page elements are moved into the visible frame again. Editing a chapter invalidates only that chapter's entry; every other chapter's cached pages stay valid. The first load of a book is the one exception: every chapter is paginated upfront, cold, before anything is shown.

```mermaid
flowchart LR
    Cache[("Cache, keyed by chapter")]

    Layout["paged.js finishes a chapter"] -->|store result| Cache
    Switch["Switching to a cached chapter"] -->|skip layout, reuse| Cache
    Cache -->|move page elements| Shown["Visible iframe"]
```

Because each chapter is paginated in isolation, page numbers aren't known until the other chapters' page counts are known too. After any chapter's page count changes, the client walks the full chapter list and patches each cached chapter's starting page number to match, without re-running paged.js on any of them.

```mermaid
flowchart LR
    Change["A chapter's page count changes"] --> Walk["Walk the full chapter list"]
    Walk --> Patch["Patch each cached chapter's\nstarting page number"]
    Patch --> Cache[("Cache, keyed by chapter")]
```

## Chapter management

Each of these operations is a request that mutates server-side state, and the server replies with the book's whole up-to-date chapter list rather than just confirming the one change. Another change (e.g., a reorder or delete issued from a second tab) could land in between the request and the response, so a reply that only confirmed "your one change worked" could leave the browser holding a chapter list that's already wrong. Replying with the full, freshly-read list sidesteps that: the browser performs a full replace rather than a partial reconciliation.

If a chapter is edited some other way (e.g., directly on disk), there's no request for the server to reply to. Instead the server notices the change itself and pushes a notification over its own dedicated live connection (separate from the one Vite's HMR uses for stylesheet updates), which the browser responds to by fetching that same up-to-date list, resynchronizing without disrupting in-progress edits.

```mermaid
sequenceDiagram
    participant Files as Host filesystem
    participant Server as Server
    participant Client as Client (browser)

    Files->>Server: chapter file changed outside the editor
    Server->>Client: push notification (live connection)
    Client->>Server: fetch up-to-date chapter list
    Server-->>Client: updated chapter list
```

## Stylesheet updates

Every stylesheet in Shelfmade, whether it's editor chrome CSS or book content CSS, is served to the browser as a raw, unprocessed file rather than run through Vite's normal dev pipeline. That's deliberate: it keeps serving identical between development and an installed copy of Shelfmade. The tradeoff is that none of these files get Vite's native "edit it, see it update, no reload" handling, since that only works for files Vite's own pipeline knows about. So, in dev, the server watches for stylesheet changes and notifies the browser over the live connection.

There are two different reactions to that message, depending on what changed:

- A change to editor chrome CSS swaps the stylesheet in place with no visual interruption
- A change to book content CSS is treated more carefully, since it might shift where pages break, so the browser throws away its cached, already-paginated chapters and redoes the layout work

Anything else that changes outside Vite's normal pipeline and isn't one of those two known stylesheet kinds falls back to a full-page reload, the same thing Vite itself does when it can't apply an update any more precisely.

```mermaid
flowchart TD
    FileChange["A file changes outside Vite's pipeline"] --> Server[Dev server]
    Server -->|"editor chrome CSS changed"| Swap["Swap it in instantly"]
    Server -->|"book content CSS changed"| Redo["Forget cached pages, redo layout"]
    Server -->|"anything else"| Reload["Full page reload"]
```

This whole mechanism is dev-only. It's built on the filesystem watchers that feed Vite's own HMR socket, and a production serve doesn't run Vite at all. A production serve's editor chrome is a fixed, pre-built bundle, so that half doesn't need live updates. Book content CSS is still genuinely editable under a production serve, but there's currently no watcher wired up for it there, so an edit to it won't be reflected until the next full reload you trigger yourself.
