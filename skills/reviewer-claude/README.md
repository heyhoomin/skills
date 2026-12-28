# reviewer-claude

The Claude reviewer for [review-loop](../review-loop/). Once per review round it reviews one PR read-only, closes its own threads whose fix landed, and posts one GitHub `COMMENT` review with a result marker the loop waits for. It never approves, requests changes, edits or pushes.

The finding itself is the skill bound to `finder`, by default [review-find](../review-find/), which knows nothing about PRs. This package is the CI side around it: it loads the round, gives the finder the PR's diff and body, drops what was already raised, and posts the rest with the loop's markers.

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with one part (a building block, not meant for an agent's menu): `reviewer`, which is this folder.

## How it runs

review-loop's reviewer job (`skills/review-loop/workflows/claude-review.yml`, which skill-solidly vendors into the consumer repo) starts it when a PR comment starts with `@claude /pr-review`. The workflow's prompt gives it its run inputs: repository, PR number, round, trigger comment id, the helper command, the path bound to `finder`, and the finder's `code_review`. The contract is at the top of [`SKILL.md`](SKILL.md).

It runs in Claude Code's `dontAsk` mode, where the only Bash it may run is the helper's read commands (`pr-review.mjs git|info|state|collect`, as prefix rules). It posts nothing itself: it ends its turn with its review and any follow-ups on its own threads in one fenced `pr-review` block, and the workflow's next step (`pr-review.mjs claude-post`) reads that from the run's log and posts it, with the same checks (`COMMENT` only, the round's result marker, replies only in Claude's threads). An earlier version had the model pass the review JSON inside a Bash command, which the permission check refused whenever an escape went wrong.

## Params

| Param | Default |
|---|---|
| `finder` | [review-find](../review-find/), in this repo (same commit) |

Bind your own skill to `finder` to change how the reviewer finds problems. It must take review-find's inputs and return its findings schema, which is all this reviewer relies on. The code review skill it wraps (`code_review`, by default Matt Pocock's `code-review`) is now review-find's param.

**Moving from an earlier commit:** `code_review` moved from this package to review-find. If your `skill-solidly.yml` sets `args.reviewer-claude.code_review`, rename the key to `args.review-find.code_review`. Do it in the same bump: `sync` doesn't reject the old key, so your override would quietly stop applying and the default would review instead.
