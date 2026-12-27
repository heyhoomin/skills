---
name: start-review
description: Start the PR review loop on an open PR. Triggers round 1 (one @-mention comment per enabled reviewer), then watches the PR so the review-round skill runs when the round comes back. Use right after a PR is opened (for example as file-pr's `after_open`), or to put an existing PR through the loop.
---

# Start the review loop

The loop: each reviewer in the `reviewers` binding (any of CodeRabbit, Claude and Codex) is triggered by an @-mention comment. All of them review round 1; after that, the reviewers in `first_round_only` (by default CodeRabbit) return only when new work lands (review-round → "Fixes and new work"). You then drive the rounds with the [review-round](../review-round/SKILL.md) skill until the loop converges or reaches `round_cap`. The loop's rules live in that skill.

**Parameters.** This skill reads review-loop's bindings: `reviewers`, `first_round_only`, `round_cap`. Take them from the Bindings list of the wrapper that loaded this skill, or run `$H config`, which prints them as `skill-solidly/resolved.json` sets them (with the package defaults for anything unset).

`$H` is `node <review-loop>/scripts/pr-review.mjs`, run from the repo root, where `<review-loop>` is this package's install path: the Package line of the wrapper that loaded this skill, or `packages["review-loop"].path` in `skill-solidly/resolved.json` (usually `skill-solidly/packages/heyhoomin-skills/skills/review-loop`).

Run this from an interactive coding-agent session (cloud or local), not from a GitHub App. The loop posts as the developer's account, and CodeRabbit ignores comments from bots.

## 1. Before round 1

- The PR is open and your local HEAD is its pushed head.
- The PR body has a **Decisions** section listing choices reviewers must not re-raise (the file-pr skill writes one). If it's missing, add one now: reviewers re-raising settled choices is the most common way a loop wastes rounds. Use "None beyond the repo's `AGENTS.md` rules." when there are none.
- Skip the loop only for the cases in review-round → "When not to run the loop", and say in the PR that it was skipped and why.

## 2. Trigger round 1

```bash
$H trigger --pr <pr>
```

This posts one comment per reviewer in `reviewers`: `@coderabbitai review`, `@claude /pr-review`, `@codex review`. Each carries a hidden round marker and the Claude Code footer. It refuses if your local HEAD isn't the PR's pushed head.

## 3. Watch it

- **Cloud session:** if the session can subscribe to the PR's activity, do it, so review events wake the session even if it restarts.
- **Every session:** run `$H wait --pr <pr>` in the background (a background shell with a 60-minute timeout). It exits once every reviewer has answered or timed out.

When it exits, run the [review-round](../review-round/SKILL.md) skill.

## 4. Tell the developer

One line: review round 1 is running on the PR (as a link), naming the reviewers.
