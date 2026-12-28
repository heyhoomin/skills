# reviewer-claude

The Claude reviewer for [review-loop](../review-loop/). Once per review round it reviews one PR read-only, closes its own threads whose fix landed, and posts one GitHub `COMMENT` review with a result marker the loop waits for. It never approves, requests changes, edits or pushes.

The finding itself is the skill bound to `finder`, by default [review-find](../review-find/), which knows nothing about PRs. This package is the CI side around it: it loads the round, gives the finder the PR's diff and body, drops what was already raised, and posts the rest with the loop's markers.

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with one part (a building block, not meant for an agent's menu): `reviewer`, which is this folder.

## How it runs

review-loop's reviewer job (`skills/review-loop/workflows/claude-review.yml`, which skill-solidly vendors into the consumer repo) starts it when a PR comment starts with `@claude /pr-review`. The workflow's prompt gives it its run inputs: repository, PR number, round, trigger comment id, the helper command, the path bound to `finder`, and the finder's `code_review`. The contract is at the top of [`SKILL.md`](SKILL.md).

It runs in Claude Code's `dontAsk` mode, where the only Bash it may run is the helper's own commands (`pr-review.mjs git|info|state|collect|claude-review|claude-reply`, as prefix rules). So it posts by passing its review in the command itself: `claude-review --json '<json>'`, or the same JSON on stdin from a quoted heredoc. `claude-reply` takes `--json '{"body":"…"}'` or `--body`. Claude Code's permission check reads that command before the shell does. In some versions it splits at a `|` even inside quotes, and refuses the whole call. In the JSON, the reviewer therefore writes `|`, `&`, `;` and `'` as `\u007c`, `\u0026`, `\u003b` and `\u0027`. The helper JSON-parses its input, so the posted text is unchanged. Step 4 of [`SKILL.md`](SKILL.md) has the rule; `test/pr-review.test.mjs` in review-loop runs the form through a shell.

## Params

| Param | Default |
|---|---|
| `finder` | [review-find](../review-find/), in this repo (same commit) |

Bind your own skill to `finder` to change how the reviewer finds problems. It must take review-find's inputs and return its findings schema, which is all this reviewer relies on. The code review skill it wraps (`code_review`, by default Matt Pocock's `code-review`) is now review-find's param.

**Moving from an earlier commit:** `code_review` moved from this package to review-find. If your `skill-solidly.yml` sets `args.reviewer-claude.code_review`, rename the key to `args.review-find.code_review`. Do it in the same bump: `sync` doesn't reject the old key, so your override would quietly stop applying and the default would review instead.
