# review-find

Finds the real problems in a diff. It runs four passes in fresh contexts: Standards and Spec, from the code review skill it wraps, plus its own Correctness and Security. A refute pass then drops every finding it can't stand behind, and it returns the rest as JSON. It reads code and never edits, posts or pushes.

It knows nothing about pull requests, threads, rounds or markers. Its callers supply the diff, the spec and how to run git, and do what their context needs with the findings:

- [reviewer-claude](../reviewer-claude/), review-loop's Claude reviewer in CI, posts them as a GitHub review;
- review-loop's self-review triages them before the PR's first round.

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with one part, `find` (this folder): a building block, not meant for an agent's menu.

## Params

| Param | Default |
|---|---|
| `code_review` | Matt Pocock's `code-review` skill (`mattpocock/skills/skills/engineering/code-review`, pinned) |

## The contract

A caller binds a skill to its own `finder` param (default: this package) and gives it the inputs at the top of [`SKILL.md`](SKILL.md). It gets back a JSON array of findings in the schema at the end of that file. Any skill bound in this package's place must take the same inputs and return the same schema: that is all its callers rely on.

What counts as blocking is generic (a bug, a security exposure, data loss, a broken contract, a broken build or deploy). The repo's `## Code Review Rules` in `AGENTS.md` refine it.
