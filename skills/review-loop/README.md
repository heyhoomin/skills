# review-loop

A PR review loop for coding agents. The agent that opened a PR triggers several AI reviewers at once (Claude, Codex, CodeRabbit), waits for all of them, fixes or punts every finding with a written reason, replies on every thread, and starts the next round, until the loop converges, needs the developer, or reaches a round cap. All of the loop's state lives on the PR in hidden comment markers, so any session can pick a PR up where another left off.

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md).

## Skills

| Skill | Role | What it does |
|---|---|---|
| `start-review` | entry point | Trigger round 1 on an open PR and watch it. Bind it as [file-pr](../file-pr/)'s `after_open` to start reviews when a PR opens. |
| `review-round` | entry point | Process one finished round and decide whether there is another. |
| `review-address-or-punt` | part | Decide each finding: address (the whole bug class), punt (with a category) or escalate. Used by `review-round`. |

The Claude reviewer is a separate package in this repo, [reviewer-claude](../reviewer-claude/), bound through `claude_reviewer`.

| Path | What it is |
|---|---|
| `scripts/pr-review.mjs` | The helper (`$H` in the skills): every GitHub read and write the loop makes, through the [gh-pr](../gh-pr/) package (a dependency, same repo and commit). |
| `scripts/lib.mjs` | The loop's pure logic: markers, rounds, per-reviewer done detection, CI summary, what the Claude reviewer may post. |
| `scripts/config.mjs` | Reads the consumer's bindings from `skill-solidly/resolved.json`. |
| `workflows/claude-review.yml` | The Claude reviewer job, as a reusable workflow that skill-solidly vendors into the consumer (`workflows: claude-review` in this package's manifest). |
| `templates/consumer-claude-review.yml` | The small workflow a consumer copies to start that job on `@claude /pr-review` and by hand. |

## Params

| Param | Default | Used by |
|---|---|---|
| `base_branch` | `main` | review-round's fallback when the PR's base can't be read |
| `issue_tracker` | `none` (also `github`, `linear`) | filing follow-ups for out-of-scope findings |
| `round_cap` | `5` | `pr-review.mjs trigger` and `state`, review-round |
| `reviewers` | `[claude, codex]` (also `coderabbit`) | which reviewers `trigger` posts for |
| `first_round_only` | `[coderabbit]` | which reviewers review only the first round of each count (round 1, and any round with new work); the rest review every round. CodeRabbit's lower plans rate-limit it per PR author; on a bigger plan, set `[]` |
| `defer_nits_from_round` | `3` | from this round of a count on, a round that fixes no blocking finding files its right nits as follow-up issues instead of fixing them (`lateRound` in `pr-review.mjs state`). The cap round always does. Set `1` to defer from the start, or `round_cap` to defer only in the cap round |
| `claude_reviewer` | `../reviewer-claude` (this repo) | the reusable workflow's prompt |
| `extra_patterns` | none | review-address-or-punt: the repo's own triage patterns, in `patterns.md`'s format |
| `followup_filer` | none | review-round and review-address-or-punt: the skill that files a follow-up issue (it should look for a match first and apply a small-chore label when asked); without it, follow-ups go through `issue_tracker` |
| `micro_criteria` | none | review-address-or-punt: a file saying which deferred nits are small and self-contained enough to file with a small-chore label (`followup.micro`); without it, none are |
| `merge_skill` | none | review-round step 1: the skill to use when merging the base into the PR branch |
| `triage_reference` | pstack's `bugbot-triage.md` (a file, pinned) | review-address-or-punt |

`pr-review.mjs` reads them from `<repo root>/skill-solidly/resolved.json` → `bindings["review-loop"]`, where skill-solidly writes every param, defaults included; it keeps no defaults of its own and fails if the file is missing. Its `config` command prints what it sees.

## Setup in a consumer repo

1. Add the package with skill-solidly (`dependencies: { review-loop: heyhoomin/skills/skills/review-loop#<ref> }`) and enable the entry points you want, then commit what `skill-solidly sync` writes.
2. Add a `## Code Review Rules` section to your root `AGENTS.md`: what blocks and what is a nit in this repo. Every reviewer reads it.
3. For Claude:
   - vendor the reviewer job: add `workflows: { review-loop:claude-review: .github/workflows/review-loop-claude-review.yml }` to your `skill-solidly.yml` and run `skill-solidly sync`. It writes the job from this package's template at the commit you pin, so it runs from your own repo: no cross-repo `uses:`, no Actions allow-list entry, and a pin bump shows the job's real diff;
   - copy `templates/consumer-claude-review.yml` to `.github/workflows/`, and add the `CLAUDE_CODE_OAUTH_TOKEN` secret.

   A GitHub App token can't push changes under `.github/workflows/`, so push pin bumps that change the vendored job from a session or by hand. If you have a general `@claude` workflow, make it skip comments starting with `@claude /pr-review`.
4. For Codex and CodeRabbit: install their GitHub apps. CodeRabbit ignores comments from bots, so the loop must run from a session that posts as a person.
5. The agent needs `gh` authenticated as the developer, with access to the repo's PRs, issues and checks.

## Tests

Run `npm test` from the repo root. Node 20 or later; no dependencies.
