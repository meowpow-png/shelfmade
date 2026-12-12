---
area: dev-server
tags:
  - serve
  - compression
  - performance
---

# Note: gzip encode cost exceeds loopback savings

## Context

While looking into a bundle size warning on the chrome build, I checked whether the static file server used by the serve command compresses its responses. It doesn't: the file serving path pipes a read stream straight to the response with no content encoding, so the editor chunk ships uncompressed at its full size.

Adding on-the-fly gzip looked like an easy win at first and I picked it as the recommended fix. Before implementing it, I stopped to ask whether compression is worth it at all given that this server only ever serves over loopback.

## Observations

I confirmed the server binds to 127.0.0.1 only. The serve command never listens on a routable interface, so every request it answers is local machine to local machine, not over a real network link.

I ran a synthetic benchmark using the chunk's actual bytes, with a Node HTTP client and server both on loopback:

- Uncompressed transfer: about 1.16ms median
- Pre-gzipped transfer: about 0.44ms median
- Gzip encode cost: about 11.3ms
- Gunzip decode cost (Node's zlib, not a browser's native decoder): about 1.8ms

## Analysis

Transfer time does shrink with compression, by about 0.7ms, so the benefit isn't literally zero. But encoding on every request costs roughly 11ms, which dwarfs that saving by more than an order of magnitude. Doing it per request is a clear net loss.

Caching the compressed bytes once, as part of the static build, would remove the encode cost from the request path. What's left after that is a transfer saving of about 0.7ms against a decode cost of about 1.8ms, which is a wash rather than a win.

The benchmark has a real limitation: it's Node talking to Node over loopback, not a browser. Real browsers decode gzip natively in C++, which is likely faster than Node's gunzipSync, and that would weaken the case for compression even further. I didn't verify this against an actual shelfmade serve process with a browser DevTools trace, so the exact numbers are directional, not final.

## Conclusions

Confirmed: for a loopback-only server, per-request gzip is a net loss, and even precomputed gzip is at best a wash given decode cost.

Ruled out: on-the-fly compression as a performance win for the static asset path in its current deployment shape.

Not verified: the precise numbers in a real browser rather than a synthetic Node-to-Node benchmark.

Decision: skipped adding compression to the static file serving path. This should be revisited if the serve command ever gains a way to bind to a real network interface, since the loopback assumption is the entire basis for this conclusion, and at that point it should be re-measured with a real browser trace instead of a synthetic benchmark.
