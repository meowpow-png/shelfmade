---
name: issues
description: Creates a GitHub issue in this repo. Use when the user asks to file a bug report, open an issue, or create a GitHub issue for something found in this project.
---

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

Notes:

- The issue is attributed to the token's owner, not a bot
- Template auto-labeling only works through the web UI, not the API

## Template fields

Read `.github/ISSUE_TEMPLATE/bug_report.yml`. Mirror its fields as `##` headers in the body.

## Content rules

- Fields describing the problem must trace to code read this session (file:line). No speculation.
- Fields describing the environment must come from a value actually checked. Never guess.
- Anything not directly checkable: ask the user.

## Before posting

- Propose a title, don't assume it's final
- Show the full title and body to the user
- Get explicit go-ahead on both
- Don't POST until confirmed

## Known false alarm

A new issue may not show on the repo's `/issues` list page right away due to GitHub indexing lag. Confirm success via the API response status and `html_url` instead. Don't retry or create a duplicate.
