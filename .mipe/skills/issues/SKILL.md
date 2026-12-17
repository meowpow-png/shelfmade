---
name: issues
description: Creates a GitHub issue in this repo. Use when the user asks to file a bug report, open an issue, or create a GitHub issue for something found in this project.
---

Read `docs/ISSUES.md` alongside this skill; it defines the labels referenced below.

## Auth

- Requires `GITHUB_TOKEN` in the environment (fine-grained PAT, scoped to this repo, `Contents: write` + `Issues: write`)
- Not set: stop and ask the user for it. Don't try another auth path
- No `gh`, `curl`, or `ssh`. Use Node's built-in `https` module for a direct POST

## Request

```
POST https://api.github.com/repos/{owner}/{repo}/issues
Authorization: Bearer <GITHUB_TOKEN>
Accept: application/vnd.github+json
```

- Get `{owner}/{repo}` from `git remote get-url origin`
- Set `type: "Bug"` explicitly in the payload (this repo has issue types enabled; don't use `labels` for this)
- Decide the label and include it in the same payload's `labels` array; don't post first and label after

Notes:

- The issue is attributed to the token's owner, not a bot
- Template auto-labeling only works through the web UI, not the API

## Issue index memory

Before filing, check memory for `<repo>_github_issues_index.md`.

- Exists: read it first, cheaper than re-fetching and it catches duplicates
- Doesn't exist: build one from the open-issues fetch, same format (summary, link, snapshot date, re-fetch disclaimer)

After the POST succeeds, append the new issue's entry to the index immediately. Don't trigger a full re-fetch of every issue just to stay in sync.

Keep it in sync live: update an issue's entry right away whenever its state changes in conversation, e.g. a comment, close, or label/type change.

## Template fields

Read the matching file in `.github/ISSUE_TEMPLATE/` for the issue type being filed

## Content rules

- No em dashes, anywhere
- Fields describing the problem must trace to code read this session (file:line)
- Fields describing the environment must come from a value actually checked
- Anything not directly checkable: ask the user
- Never inline code for commit hashes or file:line refs

### Titles

- State the problem, not the mechanism
- Plain sentence fragment, no trailing period

### Body

- Mirror the template's fields as `##` headers, regardless of issue type
- Plain prose for narrative fields
- Reproduction steps: numbered, concrete actions
- Group detail into short bullet lists, don't thread it through sentences
- Inline code only for things a user types or sees (e.g., command, selector, a property name)
- Note explicitly if found via code review instead of live repro

## Before posting

- Propose a title, don't assume it's final
- Show the full title and body, plus the proposed label(s), to the user
- Get explicit go-ahead on all of it
- Don't POST until confirmed

## Known false alarm

A new issue may not show on the repo's `/issues` list page right away due to GitHub indexing lag. Confirm success via the API response status and `html_url` instead. Don't retry or create a duplicate.
