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
| `scripts/lib.mjs` | The loop's pure logic: markers, rounds, per-reviewer done detection, CI summary, what the Claude reviewer may post, stats across PRs. |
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

## Stats: what the loop's markers say across PRs

`pr-review.mjs stats` reads what loops left on a set of PRs and posts nothing, so you can ask, for example, whether a reviewer is worth its timeout:

```bash
node <review-loop>/scripts/pr-review.mjs stats --prs 3,6,7     # these PRs
node <review-loop>/scripts/pr-review.mjs stats --last 20       # the 20 most recent PRs with a trigger marker
```

It prints JSON (`lib.loopStats`):

- `loops`: how many PRs, their final state (the last round's summary state: `converged`, `capped`, `needs-developer`, `continue`; or `in progress` with no summary yet, `not started` with no trigger), and `roundsToConverge` (n, median, max) over the converged ones.
- `reviewers.<name>`: rounds `triggered`; `results`, its state in each round as `status` reads it (`done`, `timeout`, `rate-limited`, `failed`, `skipped`, or `pending`/`started` for a round still running); `minutesToDone` from trigger to result, beside its `timeoutMinutes`; `findings`, `roundsWithFindings`, `byLabel` and `byRound`; `threadReplies`, how its threads were answered by anyone but a reviewer (`addressed`: a reply starting "Fixed in"; `replied, not fixed`; `no reply`); and `puntCategories` for the replied-not-fixed ones.
- `prs`: each PR's rounds, final state, per-round results and finding count.
- `unreadable`: PRs whose events couldn't be fetched or read, each with its error (for example a failed GitHub read, or a trigger marker naming an unknown reviewer). With `--last`, an unreadable PR is listed but doesn't count toward N. They're left out of the totals, so one bad PR doesn't sink the report.

What the numbers can't tell you:

- **Findings are counted as the reviewers labeled them**, not as review-round mapped them: Claude's `blocking`/`nit`/`pre-existing` marker, CodeRabbit's `Major`, `Minor`, … (or its kind, such as `Refactor suggestion`, when it gives no severity), Codex's `P0`–`P3` badge, else `unlabeled`. A Minor that review-address-or-punt treated as blocking still counts as Minor. A finding is a thread a reviewer opened after round 1's first trigger, plus the items CodeRabbit counts in its review bodies (`Nitpick`, `Outside diff range`); Claude's and Codex's review-body items aren't counted. Duplicates across reviewers count once per reviewer.
- **Replies are unattributed**: the filing agent posts under the developer's account, so a reply from anyone but a reviewer counts, a bystander's too. Read `threadReplies` as "how the threads were answered", not as the agent's own record.
- **Outcomes come from reply text**: the filing agent's replies carry no marker. "Fixed in" is review-round's wording for a fix; anything else it replied (a punt, an escalation, an already-settled link) is `replied, not fixed`. A punt category is counted only where the reply names one as review-address-or-punt spells it (`out-of-scope` anywhere; a one-word one like `style` in backticks or right after "punt"), so `none named` is common.
- **Results are read the way `status` reads them**, after the fact: a reviewer that answered a round late can read as `done` for it, with minutes past its timeout. A round still running reads `pending` or `started`.
- `--last` looks at the 100 most recent PRs only. Findings on a thread are attributed to the round open when the thread was opened.

## Tests

Run `npm test` from the repo root. Node 20 or later; no dependencies.
