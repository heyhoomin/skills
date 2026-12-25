---
name: review-round
description: Process one finished round of the PR review loop on a PR you filed, and start the next. Waits until every enabled reviewer (CodeRabbit, Claude, Codex) has answered the round's @-mention triggers or timed out, collects every finding, fixes or punts each one with the review-address-or-punt skill (asking the developer only when a finding changes the premise of a recorded decision), replies on every thread, pushes, posts the round summary, and either triggers the next round or stops (converged, or the `round_cap` cap). Use after start-review, or whenever a PR's review round has come back.
---

# Review round

The PR review loop, from the side of the agent that filed the PR. The [start-review](../start-review/SKILL.md) skill triggers round 1 on an open PR (the file-pr package can run it right after opening one). This skill handles each round after that, until the loop stops. It runs in an interactive coding-agent session (cloud or local), never as a GitHub App:

- It posts as the developer's account, because CodeRabbit ignores comments from bots and the Claude reviewer workflow only runs for people with write access.
- Every comment carries the Claude Code footer, so it's always clear an agent wrote it. `$H` adds the footer for you.

`$H` is `node <review-loop>/scripts/pr-review.mjs`, run from the repo root, where `<review-loop>` is this package's install path: the Package line of the wrapper that loaded this skill, or `packages["review-loop"].path` in `skill-solidly/resolved.json` (usually `skill-solidly/packages/heyhoomin-skills/skills/review-loop`). It holds every GitHub read and write the loop makes; its commands are listed in its header. `<pr>` is the PR number.

**Parameters.** This skill reads review-loop's bindings: `round_cap` (default 5), `reviewers` (default claude, codex), `base_branch`, `issue_tracker`, and `triage_reference` (through review-address-or-punt). Take them from the Bindings list of the wrapper that loaded this skill, or run `$H config`. `$H` itself reads `round_cap` and `reviewers` from `skill-solidly/resolved.json`, so its `trigger` and `state` already apply them.

## The loop in one picture

```
start-review ─► round 1 ──► wait for all ──► review-round ──┬─► converged: stop, hand to humans
             (1 comment per      (or timeout)     (fix / punt,  ├─► round_cap reached: stop, ask the developer
              reviewer)                            reply, push,  ├─► escalation open: stop, ask the developer
                                                   summary)      └─► continue: trigger round n+1 ─► wait …
```

**Everything is on the PR.** The trigger comments, the reviewers' threads, every reply and resolve, and one round summary per round together are the log. Hidden markers on those comments carry the loop's state (format: header of `scripts/lib.mjs`), so a new session can pick up any PR with `$H state --pr <pr>`.

## Reviewers

Every reviewer is triggered the same way, by an @-mention comment the filing agent posts, and answers the same four questions. The registry is `REVIEWERS` in `scripts/lib.mjs`; the `reviewers` binding chooses which of them run. Only the enabled ones are triggered, and only their columns below apply.

| | CodeRabbit | Claude | Codex (GPT) |
|---|---|---|---|
| **Trigger** | `@coderabbitai review` | `@claude /pr-review` → the consumer's Claude review workflow (`templates/consumer-claude-review.yml`) → the skill bound to `claude_reviewer` | `@codex review` |
| **Posts as** | `coderabbitai[bot]` | `github-actions[bot]` or `claude[bot]` (findings carry a `pr-review-finding` marker) | a bot whose login names Codex, e.g. `chatgpt-codex-connector[bot]` |
| **Done when** | its reply says "Review finished", it posts a review with a body, or its summary comment leaves "review in progress" | it posts its `pr-review-result` marker for the round | it posts a review or a comment, reacts 👍 (no findings), or its "Codex Review Summary" comment leaves "🔄 Running" |
| **Timeout** | 40 min | 45 min | 30 min |
| **Closes a fixed thread** | itself, on its next review, once it can verify the fix | the filing agent, when Claude's next review lists it under "Fixed" (its token can't resolve threads) | the filing agent, when Codex's next round doesn't raise it again |
| **Reads rules from** | `AGENTS.md` files, `.coderabbit.yaml` | the `## Code Review Rules` in `AGENTS.md`, through the skill bound to its `code_review` | the `## Code Review Rules` in `AGENTS.md` |

**Severity mapping.** Each reviewer's own scale maps to blocking, nit or pre-existing:

| Reviewer says | Blocking | Nit | Pre-existing |
|---|---|---|---|
| CodeRabbit | Critical, Major; Minor when it's a real defect | Minor (style), Trivial, Nitpick, refactor suggestions | "Outside diff range" items the PR didn't touch |
| Claude | 🔴 | 🟡 | 🟣 |
| Codex | P0, P1; P2 or P3 when it's a real defect (bug, security, data loss, broken contract or deploy) | P2 or P3 that isn't a defect | a defect in code the PR didn't touch |

## One round

### 1. Wait for the round to finish

```bash
$H state  --pr <pr>     # round n, summarized?, may start next?, cap
$H wait   --pr <pr>     # blocks until every reviewer of round n is done / skipped / failed / timeout
```

Run `wait` in the background. It exits when the round is complete, and that wakes you. In a cloud session subscribed to the PR's activity, a review event also wakes it after a restart. Then run `$H wait` again to confirm the round is complete; one review arriving doesn't mean all of them have.

A reviewer that is `skipped`, `failed` or `timeout` doesn't hold up the round. Note it in the summary. A failed or timed-out Claude review can be re-run by hand: Actions → Claude PR Review → Run workflow, with the PR, the round, and the round's Claude `triggerCommentId` from `$H status`. Without the trigger id the loop ignores the run's result. `$H result --pr <pr> --round <n> --reviewer claude` then shows its result. If the same reviewer fails twice in a row, say so to the developer: something is misconfigured (see review-loop's README → Setup).

### 2. Conflicts, then CI, then threads

Before you read a single thread, look at the PR itself (`$H info --pr <pr>`). This order comes from pstack's `babysit` skill: a fix pushed onto a conflicted or red PR gets reviewed against code that is about to change.

1. **Merge conflict** (`mergeable: false`, or `mergeableState: "dirty"`): resolve it first by merging the base in, not by rebasing, so the reviewers' threads keep pointing at commits that exist. `mergeable: null` means GitHub is still working it out: ask again in a minute.
2. **CI failing** (`ci.failing`, which covers check runs and commit statuses): fix the failures first. They count as this round's blocking findings, and go in the round summary. A failure that has nothing to do with the PR (a flaky job, an outage) is a re-run, not a fix: re-run it once, and if it fails again, say so in the summary. `ci.pending` doesn't hold you up. If `ci` is `{ unavailable: … }` (the token couldn't read checks, or GitHub failed), run `info` once more. If it's still unavailable, read both sources another way, paging each with `per_page=100&page=N`: `gh api repos/<owner>/<repo>/commits/<head>/check-runs` and `…/commits/<head>/status` (commit statuses are a separate endpoint and permission). If either stays unreadable, CI is still unknown. Name the reason in the round summary; the round can't converge with CI unknown (step 8).
3. **Then the threads**, below. The reviewers' own checks (`claude-review`, `claude`, `CodeRabbit`) are reviewers, not CI: `ci` leaves them out (`REVIEWER_CHECKS` in `lib.mjs`), and their result comes from step 1.

### 3. Collect

```bash
$H collect --pr <pr> --all > /tmp/round.json
```

You get every review thread, with `new` (opened this round), `lastSpeaker` and `resolved` set, and the review bodies posted this round. Turn them into **findings**:

- **Open threads where the reviewer spoke last** are findings. A follow-up on an earlier thread counts too: the reviewer isn't satisfied with the last reply.
- **Review bodies** carry findings that have no thread. Each is a finding with `ref: review:<id>`:
  - CodeRabbit's nitpicks and "outside diff range" items.
  - Claude's "Still open" items (a fix it checked and found still wrong; it doesn't reply on a thread twice) and its "Outside the diff" items.
- **Codex threads you replied "Fixed" to**, where Codex's round has now finished without raising them again, and **Claude threads its review body lists under "Fixed"**: resolve them (`$H resolve --pr <pr> --comment <rootCommentId>`). They're settled, not findings.
- Ignore threads where you spoke last and the reviewer hasn't answered (waiting on the reviewer), and threads already resolved.

**Ping-pong stop:** if a thread already has two of your replies and the reviewer still disagrees, don't reply a third time. Escalate it to the developer.

### 4. Decide: review-address-or-punt

Load the decisions: the **Decisions** section of the PR body, and any decision table recorded on the linked issue (per `issue_tracker`). Hand the findings, the decisions, `base_branch` (or the PR's actual base from `$H info`) and the earlier threads to the [review-address-or-punt](../review-address-or-punt/SKILL.md) skill. It edits the code and returns one outcome per finding: addressed, punted with a category, or escalated.

### 5. Escalations

An escalation means a reviewer found something that may change the premise of a decision the developer or the plan made.

- **Interactive session:** ask the developer now, one question per escalation, with your recommendation first. Then treat each answer as an address or a punt, and record a changed decision in the PR body's Decisions section.
- **No developer present:** finish everything else, post the summary with state `needs-developer` listing the questions, and stop.

### 6. Check, commit, push

Only if something was addressed:

```bash
git add <every file the fixes changed or added>   # `commit -a` would leave new files out
git commit -m "review: round <n> fixes"           # add the issue reference if the repo's commit convention wants one
git push                                          # fix whatever the repo's hooks report
```

A change under `.github/workflows/` needs a token allowed to push workflow files (a GitHub App token usually isn't; the developer's session token usually is).

### 7. Reply on every finding

After the push, so replies can name the commit:

- **Addressed:** reply `Fixed in <sha>: <how>`, name the other instances you fixed, and say how you proved it (the finding's `proof`: the test that failed before and passes now). Leave the thread open; its reviewer closes it (see the table). Don't @-mention the reviewer. CodeRabbit re-checks fixed threads on its next review, and each @-mention counts against its hourly limit.
- **Punted:** reply with the reason and its category, then resolve the thread.
- **Already settled:** reply with a link to the earlier reply, then resolve.
- **Items in a review body** (no thread): answer them in the round summary, not one comment each.
- **Check a claim before you reply with it.** CodeRabbit saves what you tell it on a thread as a *learning* (its reply ends with "Learnings added") and uses it in later reviews of the same files. A wrong reply therefore misleads every later review, not just this one, so measure first.
- **To remove a wrong learning,** a person (not `$H`) replies inside the thread that saved it, with only `@coderabbitai Undo the learning "<phrase copied from the learning>"`. Observed: the same line fails as a top-level PR comment, and with the Claude Code footer that `$H reply` appends. So hand the developer that exact line and the thread link: in chat when a developer is present, otherwise in the round summary with the `@` left off (written `coderabbitai Undo the learning "…"`), so the summary doesn't send its own failing call; the developer adds the `@` back when posting it in the thread. The fallback is CodeRabbit's learnings page in its web app, which needs CodeRabbit's Admin role.

```bash
$H reply   --pr <pr> --to <rootCommentId> --body-file reply.md
$H resolve --pr <pr> --comment <rootCommentId>
```

### 8. Decide whether there is another round

**First, re-read CI on the head you pushed.** Step 2 read CI before this round's fixes, and the push made a new head. Run `$H info` again and wait until `ci.pending` is empty (up to 30 minutes; past that, say in the summary which checks were still pending). Until the new head's checks register, `ci` reads empty (nothing failing or pending, `passed: 0`). That isn't a result: wait and read again if the repo runs CI on PRs. If `ci` is unavailable, use step 2's fallback. A new failure the PR caused is a blocking finding of this round: fix it and push, then read CI again. A failure unrelated to the PR is handled as in step 2: one re-run, never a fix.

Then take the **first** outcome below that applies, in this order:

1. **Needs the developer:** an escalation is still unanswered. Stop.
2. **Stop early, before the cap, and ask the developer** (summary state `needs-developer`) when the loop shows it isn't converging:
   - **A bug class came back.** A finding in a class you addressed in an earlier round of this PR, in code the earlier fix touched or the same kind of place. The fix approach isn't holding, and another round of patches won't hold either.
   - **Fixes breed findings.** This round brought at least as many new blocking findings as the previous round fixed, and most of them sit in lines those fixes changed. The count isn't falling, so another round won't bring it to zero.

   The cap is a backstop for these, not the first signal. pstack's `babysit` and addyosmani's `doubt-driven-development` both stop at three passes. The default `round_cap` is five: with several reviewers, a PR that is converging can still need a fourth or fifth round just to review its last fixes. Past that, rethink or split the change.
3. **Continue:** this round was below `round_cap`, and it brought new blocking findings (from a reviewer, or a CI failure the PR caused) that you fixed. The fixes need review, so start round n+1. If CI is unknown, or an unrelated failure is still red, say so in the summary; the next round reads CI again.
4. **CI not settled** (summary state `needs-developer`): CI is still unknown (step 2), or a failure unrelated to the PR is still red after its one re-run. Fixing code can't settle either. This comes before Capped and Converged, so the developer is never told the PR is ready while a check is red or unread. Stop.
5. **Capped:** this was round `round_cap` (`cap` in `$H state`). Stop, and ask the developer whether to rethink the approach rather than keep patching. Blocking findings still turning up after that many rounds usually means the approach is the problem.
6. **Converged:** this round brought **no new blocking finding**, from any reviewer or from CI, and CI is known and green. Nits alone never start a round; they were fixed or punted in this one. Stop.

### 9. Post the round summary

One comment per round (`$H summary --pr <pr> --round <n> --state <continue|converged|capped|needs-developer> --body-file summary.md`):

```markdown
### Review round 2 of 5: continue

| Reviewer | State | New blocking | New nits | Fixed | Punted | Escalated |
|---|---|---|---|---|---|---|
| CodeRabbit | done | 1 | 3 | 3 | 1 (style) | 0 |
| Claude | done | 1 | 0 | 1 | 0 | 0 |
| Codex | timeout | – | – | – | – | – |

**Bug classes fixed across the PR:** missing `.min(1)` on required fields (4 places).
**CodeRabbit review-body items:** nitpick on `a.ts:12` fixed in abc1234; outside-diff note on `b.ts:40` punted (out of scope, filed #42).
**Rule suggestions:** each `rule_suggestion` from this round, or none.
**Next:** round 3 triggered.
```

"of 5" is `round_cap`. Like everything on GitHub, keep it free of secrets and personal data.

### 10. Next

- **Continue:** `$H trigger --pr <pr>` starts round n+1 for every enabled reviewer. It refuses if your local HEAD isn't the pushed PR head, if the round has no summary, or past the cap. Then go back to step 1.
  - If posting a trigger fails partway, `trigger` names the reviewers it posted and the command that finishes the round (`--round <n> --reviewers <rest>`). `--round` only re-triggers the open round, before its summary.
  - Going past the cap, or on after a `converged` or `needs-developer` summary, takes `--override`. Pass it only when the developer said to.
- **Converged or capped:** tell the developer the PR is ready for human review, with the PR link and a one-line tally. A bot can't request a team review, so the developer requests it. Put every `rule_suggestion` to the developer as a follow-up change (a guard test, a `## Code Review Rules` line, or a triage pattern). Collect them from the **Rule suggestions** line of every round summary on the PR, not only this round's.

## When not to run the loop

Skip the loop (and say so in the PR) for PRs whose diff is generated or mechanical:

- version bumps or changelog stamps produced by a release script;
- back-merges of one long-lived branch into another, which get their own review;
- release PRs;
- anything the developer says to skip.
