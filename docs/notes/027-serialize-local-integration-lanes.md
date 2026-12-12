---
area: tests
tags:
  - playwright
  - contention
  - flakiness
---

# Note: Serialize local integration lanes

## Context

An earlier note found that the chromium and firefox integration projects contend for CPU when they run at the same time on one machine. It fixed that for CI by giving each project its own runner. That fix only covers CI. Locally, running both projects through the combined integration command still launches both single workers at once on the same machine. The same contention is still possible there.

That gap showed up concretely while investigating a locally-reported failure in the serve project's cache header spec, alongside two other specs failing in the same run. All three looked consistent with the same contention pattern rather than with a bug in any individual spec.

## Observations

The reported local run failed three specs together:

```text
tests/integration/serve/cache-control.spec.ts (chromium-integration)
tests/integration/editor/frontmatter-exempt.spec.ts (firefox-integration)
tests/integration/editor/pagination-css-fetch-dedup.spec.ts (firefox-integration)
```

Reading the cache header spec and its production code turned up nothing that explains a cache-control header going missing or wrong under normal conditions. The other two specs were not read in this pass. The testing documentation confirms both integration projects are pinned to a single worker each. It also confirms a cross-process lock already exists specifically to stop their sandboxes and dev servers from overlapping. That lock only makes sense as a guard if the two can otherwise run side by side.

## Analysis

The question was whether to isolate the spec that failed, or whichever spec was running on the other project at the same moment. Both would be treating the symptom. The earlier CI note already diagnosed the real mechanism. Two independently-serial projects can still race each other for the host's CPU if nothing stops them from running concurrently. The CI fix, separate runners, removes the shared CPU entirely. That option is not available to a local run on one machine. A dedicated server per spec would not address this either. The testing documentation reserves that kind of isolation for a spec that needs a different starting sandbox. Here the contention is between projects, not between specs sharing one project's server.

Playwright's own project dependency feature already serializes the build project behind its setup project in this config. The same mechanism can order the two integration projects relative to each other within a single invocation, without touching any spec.

## Conclusions

Not confirmed, but not ruled out either: the three specs failing together in one local run is consistent with the cross-project CPU contention mechanism from the earlier CI note. This was not reproduced or verified in isolation. It remains a working hypothesis rather than a confirmed root cause.

Ruled out: isolating cache-control.spec.ts or either of the other two specs with a dedicated server. None of them need a different starting sandbox. That is the only reason the testing documentation gives for that kind of isolation.

Decision: added a dependency from firefox-integration on chromium-integration. A local run that selects both now always runs them one after the other instead of concurrently. This has no effect on CI. Each CI runner only ever has one of the two projects in scope to begin with, so there is nothing for the dependency to order there.
