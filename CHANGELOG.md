# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-17

### Added

- `shelfmade serve` to run the editor from a pre-built bundle ([#25])

### Changed

- Raised minimum supported Node version to 22.22.2

### Fixed

- Rapid book renames could revert to an older title ([#16])
- Component CSS broke build and PDF export ([#15])
- Live preview ignored book and component CSS changes ([#9])
- CSS live reload stopped working after a chapter edit ([#20])
- Editor chrome CSS edits forced a full page reload ([#21])
- Editor chrome layout shifted on load ([#22])
- Index page content shifted from a font swap ([#23])
- Reselecting an externally edited chapter showed stale content ([#24])
- Preview went blank when switching back to a previously-edited chapter ([#26])

### Security

- Updated `cross-spawn` to fix a vulnerability
- Updated `minimatch` to fix a vulnerability
- Updated `toml` to fix a prototype pollution vulnerability
- Updated `katex` to fix a prototype pollution vulnerability

## [0.4.0] - 2026-12-07

### Added

- Link from the visual editor back to the books page, in the topbar breadcrumb
- Ability to rename books from their row menu on the books page
- Empty state for books page when there are no books yet
- Per-chapter pagination caching (book-wide page numbers and instant chapter switching) ([#10])
- Automatic browser reload when runtime assets change in dev ([#8])
- Fade at the top and bottom of the chapter list when there's more to scroll to

### Changed

- New book slugs no longer change if the book is renamed
- Chapters start on a new page by default
- Typing in a chapter no longer repaginates the whole book, fixing editor lag ([#6])
- Live preview shows only the chapter being edited, instead of the full book ([#6])
- Live preview no longer waits on the chapter save to update

### Fixed

- Chapter navigation scrollbar ([#1])
- Stale runtime files being served during dev ([#7])
- Pagination crash on cold load with slow-loading images ([#12])
- Empty directories left behind in builds
- Book-delete dialog showing the previous book's typed title
- Blank lines at the top of a chapter not persisting on save ([#11])
- Same blank-line loss when renaming or reordering chapters ([#13])
- Frontmatter separator shown as editable body text
- Frontmatter parsing breaking on hand-edited chapter files
- Stale title flash on rename commit

### Removed

- Dead "+ New book" button in the static-build index page

## [0.3.0] - 2026-11-27

### Added

- Create and delete books from the index page
- Collapsible chapter sidebar for adding, renaming, reordering, and deleting chapters
- Empty-book editor state with a shortcut to add the first chapter
- Warning and reload option when an open chapter changes outside Shelfmade
- Support for non-Latin book titles

### Changed

- Books are discovered from `books/<slug>/` directories
- Move book metadata to `book.json`, with optional layouts and components in `book.config.ts`

### Fixed

- Firefox previews stalling during pagination
- Previews remounting incorrectly after rapid changes
- Book styles leaking into the editor interface

## [0.2.1] - 2026-11-22

### Fixed

- Dev server failing when Shelfmade is installed from npm
- Index page hydration error

## [0.2.0] - 2026-11-21

### Added

- Index page for browsing books
- Two-pane book editor that allows editing chapter content with live preview
- Autosave that allows editing chapters without manually saving
- Vite-powered dev server for instant index page and book preview updates
- CI workflow that allows the project to run automated checks on every change

### Fixed

- Firefox losing paragraph-ending content during pagination
- Blank page race when mounting a book preview
- Style flash when loading a book preview
- Preview flicker/hang on remount after an edit

## [0.1.0] - 2026-11-17

### Added

- `shelfmade init` to scaffold a new book project
- `shelfmade dev` to preview a book with live reload while editing
- `shelfmade build` to render all books in a project
- `shelfmade pdf` to export a print-ready, print-accurate PDF
- Content written in MDX, with design built as reusable components
- Automatic, print-accurate pagination, handling widows, orphans, and other print layout rules
- Support for multiple books and stylesheets in one project
- MIT licence

[Unreleased]: https://github.com/meowpow-png/shelfmade/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/meowpow-png/shelfmade/releases/tag/v0.5.0
[0.4.0]: https://github.com/meowpow-png/shelfmade/releases/tag/v0.4.0
[0.3.0]: https://github.com/meowpow-png/shelfmade/releases/tag/v0.3.0
[0.2.1]: https://github.com/meowpow-png/shelfmade/releases/tag/v0.2.1
[0.2.0]: https://github.com/meowpow-png/shelfmade/releases/tag/v0.2.0
[0.1.0]: https://github.com/meowpow-png/shelfmade/releases/tag/v0.1.0
[#1]: https://github.com/meowpow-png/shelfmade/issues/1
[#6]: https://github.com/meowpow-png/shelfmade/issues/6
[#7]: https://github.com/meowpow-png/shelfmade/issues/7
[#8]: https://github.com/meowpow-png/shelfmade/issues/8
[#9]: https://github.com/meowpow-png/shelfmade/issues/9
[#10]: https://github.com/meowpow-png/shelfmade/issues/10
[#11]: https://github.com/meowpow-png/shelfmade/issues/11
[#12]: https://github.com/meowpow-png/shelfmade/issues/12
[#13]: https://github.com/meowpow-png/shelfmade/issues/13
[#15]: https://github.com/meowpow-png/shelfmade/issues/15
[#16]: https://github.com/meowpow-png/shelfmade/issues/16
[#20]: https://github.com/meowpow-png/shelfmade/issues/20
[#21]: https://github.com/meowpow-png/shelfmade/issues/21
[#22]: https://github.com/meowpow-png/shelfmade/issues/22
[#23]: https://github.com/meowpow-png/shelfmade/issues/23
[#24]: https://github.com/meowpow-png/shelfmade/issues/24
[#25]: https://github.com/meowpow-png/shelfmade/issues/25
[#26]: https://github.com/meowpow-png/shelfmade/issues/26
