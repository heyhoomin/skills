# reviewer-claude

The Claude reviewer for [review-loop](../review-loop/). Once per review round it reviews one PR read-only, closes its own threads whose fix landed, and posts one GitHub `COMMENT` review with a result marker the loop waits for. It never approves, requests changes, edits or pushes.

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with one part (a building block, not meant for an agent's menu): `reviewer`, which is this folder.

## How it runs

review-loop's reviewer job (`skills/review-loop/workflows/claude-review.yml`, which skill-solidly vendors into the consumer repo) starts it when a PR comment starts with `@claude /pr-review`. The workflow's prompt gives it its run inputs: repository, PR number, round, trigger comment id, the helper command and the path bound to `code_review`. The contract is at the top of [`SKILL.md`](SKILL.md).

It runs in Claude Code's `dontAsk` mode, where the only Bash it may run is the helper's own commands (`pr-review.mjs git|info|state|collect|claude-review|claude-reply`, as prefix rules). So it posts by passing its review in the command itself: `claude-review --json '<json>'`, or the same JSON on stdin from a quoted heredoc. `claude-reply` takes `--json '{"body":"…"}'` or `--body`. Claude Code's permission check reads that command before the shell does. In some versions it splits at a `|` even inside quotes, and refuses the whole call. In the JSON, the reviewer therefore writes `|`, `&`, `;` and `'` as `\u007c`, `\u0026`, `\u003b` and `\u0027`. The helper JSON-parses its input, so the posted text is unchanged. Step 4 of [`SKILL.md`](SKILL.md) has the rule; `test/pr-review.test.mjs` in review-loop runs the form through a shell.

## Params

| Param | Default |
|---|---|
| `code_review` | Matt Pocock's `code-review` skill (`mattpocock/skills/skills/engineering/code-review`, pinned) |

The reviewer wraps the code review skill (Standards and Spec passes) and adds Correctness and Security subagents plus a refute pass. What counts as blocking is generic (bug, security exposure, data loss, broken contract, broken build or deploy); the consumer's `## Code Review Rules` in `AGENTS.md` refine it.
