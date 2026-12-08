---
area: editor-ui
tags:
  - codemirror
  - lezer
  - syntax-highlighting
---

# Note: lezer tags dont predict CM6 span merging

## Context

Heading styling for the chapter body editor maps each markdown heading level to a font size and weight:

```text
tags.heading1 .. tags.heading6
```

While building this, the question came up of how the leading heading marker (the `#` characters) would be styled relative to the heading text that follows it.

## Observations

The lezer markdown grammar assigns the heading marker a different tag than the heading text:

```text
tags.heading1 .. tags.heading6
tags.processingInstruction
```

Checking the live DOM showed something that this tag mapping alone did not predict. The rendered line displayed the marker and the heading text as one uniform heading-weight span, with no distinction between them.

## Analysis

Reading the tag-mapping source only shows how lezer classifies syntax nodes. It does not show how CodeMirror composes those classifications into rendered highlight spans. The two were not the same here: different tags on adjacent nodes did not produce visibly different rendering.

The specific mechanism CodeMirror uses to merge the two differently-tagged spans into one rendered span was not determined. Only the outcome was confirmed, by checking the live DOM directly.

## Conclusions

Confirmed: the heading marker and heading text carry different lezer tags, yet render as a single uniform heading-weight span in CodeMirror:

```text
processingInstruction (marker)
headingN (text)
```

Ruled out: predicting CodeMirror's rendered highlight boundaries from the lezer tag-mapping source alone.

Key insight: a node's assigned tag does not predict how CodeMirror merges adjacent highlight spans at render time. When debugging CodeMirror syntax highlighting, verify against the live DOM rather than reasoning from tag definitions in source.
