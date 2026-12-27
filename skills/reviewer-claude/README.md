# reviewer-claude

The Claude reviewer for [review-loop](../review-loop/). Once per review round it reviews one PR read-only, closes its own threads whose fix landed, and posts one GitHub `COMMENT` review with a result marker the loop waits for. It never approves, requests changes, edits or pushes.

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with one part (a building block, not meant for an agent's menu): `reviewer`, which is this folder.

## How it runs

review-loop's reviewer job (`skills/review-loop/workflows/claude-review.yml`, which skill-solidly vendors into the consumer repo) starts it when a PR comment starts with `@claude /pr-review`. The workflow's prompt gives it its run inputs: repository, PR number, round, trigger comment id, the helper command and the path bound to `code_review`. The contract is at the top of [`SKILL.md`](SKILL.md).

## Params

| Param | Default |
|---|---|
| `code_review` | Matt Pocock's `code-review` skill (`mattpocock/skills/skills/engineering/code-review`, pinned) |

The reviewer wraps the code review skill (Standards and Spec passes) and adds Correctness and Security subagents plus a refute pass. What counts as blocking is generic (bug, security exposure, data loss, broken contract, broken build or deploy); the consumer's `## Code Review Rules` in `AGENTS.md` refine it.
