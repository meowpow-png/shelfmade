# Benchmarking

Preview repaginates the whole book on every edit, because there's no per-chapter caching yet. That cost is invisible on a short book, but it grows with page count, and nobody has actually measured where it starts to hurt. This generates a large synthetic book so that cost is reproducible on demand, instead of waiting to run into it on a real project.

## Generating a bench book

The generator writes a synthetic book into a gitignored directory under `scripts/`:

```sh
npm run bench:generate -- --chapters 40 --paragraphs 15 --words 100
```

Content is lorem ipsum, cycled continuously across chapters rather than reset per paragraph. Chapter count, paragraphs per chapter, and words per paragraph are all adjustable through the flags above, so the generated book can be sized to whatever scale is being tested. The output location is adjustable too, and each run wipes and regenerates it, so it's safe to rerun with a different size without cleaning up first.

The generated book carries the same page-number footer as the example books, so pagination is visible once it renders. It also links the local package into the generated project the same way the test sandboxes do, which is why the output has to stay under the repo rather than a system temp directory: dependency resolution walks up the directory tree looking for the repo's installed packages, and a directory outside the repo would never reach them.

## Running it

```sh
just benchmark
```

Builds the project, generates a bench book with sane defaults, and serves it. Pass chapters, paragraphs, and words positionally to override the defaults:

```sh
just benchmark 100 20 150
```

Generating and serving can also run as separate steps, useful when only the book needs regenerating without restarting the server:

```sh
npm run bench:generate -- --chapters 100
npm run bench:dev
```

Serving on its own doesn't generate anything, it just serves whatever is already there. Generate first, and make sure the project itself has been built at least once, since serving reads from the built output rather than source.
