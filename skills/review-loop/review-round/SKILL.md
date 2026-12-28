---
name: review-round
description: Process one finished round of the PR review loop on a PR you filed, and start the next. Waits until every reviewer the round triggered has answered or timed out (of the enabled reviewers, those in `first_round_only`, by default CodeRabbit, review only the first round of each count, and the rest every round), collects every finding, fixes or punts each one with the review-address-or-punt skill (asking the developer only when a finding changes the premise of a recorded decision), replies on every thread, pushes, posts the round summary, and either triggers the next round or stops (converged, or `round_cap` rounds counted). New work pushed mid-loop restarts the count, so every review fix must be committed with a subject starting `review:`. Use after start-review, or whenever a PR's review round has come back.
---

# Review round

The PR review loop, from the side of the agent that filed the PR. The [start-review](../start-review/SKILL.md) skill triggers round 1 on an open PR (the file-pr package can run it right after opening one). This skill handles each round after that, until the loop stops. It runs in an interactive coding-agent session (cloud or local), never as a GitHub App:

- It posts as the developer's account, because CodeRabbit ignores comments from bots and the Claude reviewer workflow only runs for people with write access.
- Every comment carries the Claude Code footer, so it's always clear an agent wrote it. `$H` adds the footer for you.

`$H` is `node <review-loop>/scripts/pr-review.mjs`, run from the repo root, where `<review-loop>` is this package's install path: the Package line of the wrapper that loaded this skill, or `packages["review-loop"].path` in `skill-solidly/resolved.json` (usually `skill-solidly/packages/heyhoomin-skills/skills/review-loop`). It holds every GitHub read and write the loop makes; its commands are listed in its header. `<pr>` is the PR number.

**Parameters.** This skill reads review-loop's bindings: `round_cap` (default 5), `reviewers` (default claude, codex), `first_round_only` (default coderabbit), `defer_nits_from_round` (default 3), `base_branch`, `issue_tracker`, `followup_filer`, `micro_criteria`, `merge_skill`, and `triage_reference` and `extra_patterns` (through review-address-or-punt). Take them from the Bindings list of the wrapper that loaded this skill, or run `$H config`. `$H` itself reads `round_cap`, `reviewers`, `first_round_only` and `defer_nits_from_round` from `skill-solidly/resolved.json`, so its `trigger` and `state` already apply them.

**The repo's own rules.** The wrapper that loaded this skill may carry notes below its generated block, and context files with a condition each. They are this repo's rules for the loop (where its decisions are recorded, a check to run before pushing, PRs to skip, a commit subject convention): follow them, and where they are more specific than this file, they win.

## The loop in one picture

```
start-review ─► round 1 ──► wait for the  ──► review-round ──┬─► converged: stop, hand to humans
             (1 comment per    round's reviewers   (fix / punt,  ├─► cap round done: stop, ask the developer
              reviewer)                             reply, push,  ├─► escalation open: stop, ask the developer
                                                    summary)      └─► continue: trigger round n+1 ─► wait …
```

**Everything is on the PR.** The trigger comments, the reviewers' threads, every reply and resolve, and one round summary per round together are the log. Hidden markers on those comments carry the loop's state (format: header of `scripts/lib.mjs`), so a new session can pick up any PR with `$H state --pr <pr>`.

## Reviewers

Every reviewer is triggered the same way, by an @-mention comment the filing agent posts, and answers the same four questions. The registry is `REVIEWERS` in `scripts/lib.mjs`; the `reviewers` binding chooses which of them run. Only the enabled ones are triggered, and only their columns below apply.

| | CodeRabbit | Claude | Codex (GPT) |
|---|---|---|---|
| **Reviews** | by default, the first round of each count: round 1, and any round with new work (see "Fixes and new work") | every round | every round |
| **Trigger** | `@coderabbitai review` | `@claude /pr-review` → the consumer's Claude review workflow (`templates/consumer-claude-review.yml`, which runs the job skill-solidly vendors from `workflows/claude-review.yml`) → the skill bound to `claude_reviewer` | `@codex review` |
| **Posts as** | `coderabbitai[bot]` | `github-actions[bot]` or `claude[bot]` (findings carry a `pr-review-finding` marker) | a bot whose login names Codex, e.g. `chatgpt-codex-connector[bot]` |
| **Done when** | its reply says "Review finished", it posts a review of the triggered head with a body, or its summary comment leaves "review in progress" and names the triggered head as the commit it covered. A rate-limit notice (reply or summary) is `rate-limited`, never done (step 1) | it posts its `pr-review-result` marker for the round | it posts a review or a comment, reacts 👍 (no findings), or its "Codex Review Summary" comment leaves "🔄 Running" |
| **Timeout** | 40 min | 45 min | 30 min |
| **Closes a fixed thread** | itself: its chat reply to your "Fixed in" checks the fix and resolves the thread, also in rounds it doesn't review | the filing agent, when Claude's next review lists it under "Fixed" (its token can't resolve threads) | the filing agent, when Codex's next round doesn't raise it again |
| **Reads rules from** | `AGENTS.md` files, `.coderabbit.yaml` | the `## Code Review Rules` in `AGENTS.md`, through its finder (review-find) and the skill bound to the finder's `code_review` | the `## Code Review Rules` in `AGENTS.md` |

### Fixes and new work: the count

CodeRabbit is rate-limited per PR author (Essentials: 5 reviews an hour, falling to 1 an hour at 60 reviews in 7 days), so by default it reviews only the first round of each **count**. In the loops this was measured on, almost all of its unique finds after round 1 were Minor or nits, and most of those were in new work pushed mid-loop, which no round had shown it. The reviewers that review only a count's first round are the `first_round_only` binding (default `[coderabbit]`); on a plan with a bigger allowance it can be `[]`, and then every reviewer reviews every round. The rest of this section says "CodeRabbit" for them. The count still matters with none of them: the cap and late rounds (`defer_nits_from_round`) count from its start.

- **A count starts** at round 1, and again at any round where a commit that isn't a review fix landed since the newest head CodeRabbit was triggered on (what CodeRabbit hasn't seen). That round triggers every reviewer, CodeRabbit included, and the `round_cap` cap (default 5) counts again from it. New work may restart the loop after a `converged` summary without `--override`; after `capped` or `needs-developer` it still needs the developer.
- **`trigger` tells them apart by commit subject.** A non-merge commit whose subject starts with `review:` is a review fix; any other subject is new work. Commits the base branch already has (a merge of the base) are left out. `trigger` prints the commits it counted as new work (`newWorkCommits`).
- **So every commit that answers a finding, from any reviewer or from CI, must have a subject starting with `review:`** (step 6). No exceptions: a `fix:`, `test:` or `ci:` subject on a fix restarts the count, which spends a CodeRabbit review and resets the cap. If the repo squash-merges, the squash replaces these subjects on the base branch, so the prefix costs nothing there.
- **Commit new work under its own subject,** never inside a `review:` commit, so CodeRabbit gets to review it.
- If `trigger` miscounts, overrule it when you start the round: `--fixes-only` (a misnamed fix) or `--new-work`. Say which in the round summary. `--fixes-only` is recorded in the round's markers, so later rounds read new work from that round's head and don't count the misnamed commit again. A round already posted can be marked new work (`--new-work`, with CodeRabbit), never un-marked. A re-trigger on a newer head also reads what CodeRabbit hasn't seen, and refuses to leave CodeRabbit out when that holds new work.

**Severity mapping.** Each reviewer's own scale maps to blocking, nit or pre-existing:

| Reviewer says | Blocking | Nit | Pre-existing |
|---|---|---|---|
| CodeRabbit | Critical, Major; Minor when it's a real defect | Minor (style), Trivial, Nitpick, refactor suggestions | "Outside diff range" items the PR didn't touch |
| Claude | 🔴 | 🟡 | 🟣 |
| Codex | P0, P1; P2 or P3 when it's a real defect (bug, security, data loss, broken contract or deploy) | P2 or P3 that isn't a defect | a defect in code the PR didn't touch |

## One round

### 1. Wait for the round to finish

```bash
$H state  --pr <pr>     # round n, counted, summarized?, may start next?, cap
$H wait   --pr <pr>     # blocks until every reviewer of round n is done / skipped / failed / timeout / rate-limited
```

Run `wait` in the background. It exits when the round is complete, and that wakes you. In a cloud session subscribed to the PR's activity (start-review subscribes it), a review event also wakes it after a restart. Then run `$H wait` again to confirm the round is complete; one review arriving doesn't mean all of the round's reviewers have.

A reviewer that is `skipped`, `failed` or `timeout` doesn't hold up the round. Note it in the summary. A **`rate-limited`** one does: it reviewed nothing (CodeRabbit over its hourly allowance; `detail` gives the retry time when CodeRabbit said one). Re-trigger it once the limit frees up, with `$H trigger --pr <pr> --round <n> --reviewers coderabbit` (`send_later` or a background `sleep` to wait), then `$H wait` again. `summary` refuses `continue` and `converged` while it stays rate-limited, because a first-round-only reviewer reviews only the first round of a count and no later round would bring it back. A timeout doesn't hold the round even for CodeRabbit: a push after a no-findings pass overwrites the summary that showed it. Instead, read its summary before you push, and note in the round summary what it showed. If it is still limited after two retries, ask the developer. The first time you see a notice, paste its wording (no secrets or personal data in it) into the round summary, and tell the developer, so `RATE_LIMIT_NOTICE` in review-loop's `scripts/lib.mjs` can be pinned to it upstream. A failed or timed-out Claude review can be re-run by hand: Actions → Claude PR Review → Run workflow, with the PR, the round, and the round's Claude `triggerCommentId` from `$H status`. Without the trigger id the loop ignores the run's result. `$H result --pr <pr> --round <n> --reviewer claude` then shows its result. If the same reviewer fails twice in a row, say so to the developer: something is misconfigured (see review-loop's README → Setup).

### 2. Conflicts, then CI, then threads

Before you read a single thread, look at the PR itself (`$H info --pr <pr>`). This order comes from pstack's `babysit` skill: a fix pushed onto a conflicted or red PR gets reviewed against code that is about to change.

1. **Merge conflict** (`mergeable: false`, or `mergeableState: "dirty"`): resolve it first by merging the base in, not by rebasing, so the reviewers' threads keep pointing at commits that exist. If `merge_skill` is bound, use that skill for anything beyond a trivial conflict. `mergeable: null` means GitHub is still working it out: ask again in a minute.
2. **CI failing** (`ci.failing`, which covers check runs and commit statuses): fix the failures first. They count as this round's blocking findings, and go in the round summary. A failure that has nothing to do with the PR (a flaky job, an outage) is a re-run, not a fix: re-run it once, and if it fails again, say so in the summary. `ci.pending` doesn't hold you up. If `ci` is `{ unavailable: … }` (the token couldn't read checks, or GitHub failed), run `info` once more. If it's still unavailable, read both sources another way, paging each with `per_page=100&page=N`: `gh api repos/<owner>/<repo>/commits/<head>/check-runs` and `…/commits/<head>/status` (commit statuses are a separate endpoint and permission). If either stays unreadable, CI is still unknown. Name the reason in the round summary; the round can't converge with CI unknown (step 8).
3. **Then the threads**, below. The reviewers' own checks (`claude-review`, `claude`, `CodeRabbit`) are reviewers, not CI: `ci` leaves them out (`REVIEWER_CHECKS` in `lib.mjs`), and their result comes from step 1.

### 3. Collect

```bash
$H collect --pr <pr> --all > /tmp/round.json
```

You get every review thread, with `new` (opened this round), `lastSpeaker` and `resolved` set, and the review bodies posted this round. Turn them into **findings**:

- **Open threads where the reviewer spoke last** are findings. A follow-up on an earlier thread counts too: the reviewer isn't satisfied with the last reply. One exception: on a thread you punted and left open (step 7), a reviewer reply is a finding only if it brings new evidence. An acknowledgement, such as CodeRabbit's automatic reply that ends "Learnings added", isn't one; leave the thread open and move on.
- **Review bodies** carry findings that have no thread. Each is a finding with `ref: review:<id>`:
  - CodeRabbit's nitpicks and "outside diff range" items.
  - Claude's "Still open" items (a fix it checked and found still wrong; it doesn't reply on a thread twice) and its "Outside the diff" items.
- **Codex threads you replied "Fixed" to**, where Codex's round has now finished without raising them again, and **Claude threads its review body lists under "Fixed"**: resolve them (`$H resolve --pr <pr> --comment <rootCommentId>`). They're settled, not findings.
- Ignore threads where you spoke last and the reviewer hasn't answered (waiting on the reviewer), and threads already resolved.
- **Except a CodeRabbit thread you replied "Fixed in" to** that CodeRabbit still hasn't answered by this step of the next round. Its chat has a separate allowance, which can run out too, and it no longer reviews every round, so nobody else will close it. Check the fix against the finding yourself, resolve the thread, and list it in the summary as "resolved without CodeRabbit's confirmation". Never converge with one still open.

**Ping-pong stop:** if a thread already has two of your replies and the reviewer still disagrees, don't reply a third time. Escalate it to the developer.

### 4. Decide: review-address-or-punt

Load the decisions: the **Decisions** section of the PR body, and any decision table recorded on the linked issue (per `issue_tracker`). Hand the [review-address-or-punt](../review-address-or-punt/SKILL.md) skill the findings, the decisions, `base_branch` (or the PR's actual base from `$H info`), the earlier threads, whether this is the cap round (step 10), whether it is a late round (`lateRound` in `$H state`: the count's round `defer_nits_from_round`, default 3, or later), and `fixedOutside`: whether step 2 fixed a CI failure the PR caused. It edits the code and returns one outcome per finding: addressed, punted with a category, or escalated. From here on, use the `severity` it returns as each finding's label.

### 5. Escalations

An escalation means a reviewer found something that may change the premise of a decision the developer or the plan made.

- **Interactive session:** ask the developer now, one question per escalation, with your recommendation first. Then treat each answer as an address or a punt, and record a changed decision in the PR body's Decisions section.
- **In a late round, an answer can change the nits.** When an answer turns an escalation into a fix, this round now fixes a blocking finding. So run review-address-or-punt again on the nits it deferred, with `fixedOutside: true`: the right, cheap ones are now fixed (except in the cap round).
- **No developer present:** finish everything else, post the summary with state `needs-developer` listing the questions, and stop. Deferred nits are filed in step 7 as usual: no answer can come in this session to change them.

### 6. Check, commit, push

**Never push while this round's CodeRabbit is still reviewing or rate-limited**: `$H status` shows it `pending`, `started` or `rate-limited` (a round that didn't trigger CodeRabbit has no row for it). When it finds nothing it posts no review, and its only sign of a finished pass is its summary comment. A push makes it overwrite that comment with the "auto reviews are disabled" notice, so the pass can no longer be seen (observed). The same edit erases a rate-limit notice, and then CodeRabbit ends as a timeout, which doesn't hold the round. So fixes for findings that came in early wait until that no longer holds.

Only if something was addressed. The subject **must** start with `review:` ("Fixes and new work" above), whoever raised the finding:


```bash
git add <every file the fixes changed or added>   # `commit -a` would leave new files out
git commit -m "review: round <n> fixes"           # add the issue reference if the repo's commit convention wants one
git push                                          # fix whatever the repo's hooks report
```

A change under `.github/workflows/` needs a token allowed to push workflow files (a GitHub App token usually isn't; the developer's session token usually is).

### 7. Reply on every finding

After the push, so replies can name the commit:

- **Addressed:** reply `Fixed in <sha>: <how>`, name the other instances you fixed, and say how you proved it (the finding's `proof`: the test that failed before and passes now). Leave the thread open; its reviewer closes it (see the table). Don't @-mention the reviewer. CodeRabbit answers your reply in chat, checks the fix and resolves the thread itself; an @-mention would count against its hourly review limit.
- **Punted:** reply with the reason and its category, then resolve the thread. A punted **blocking** finding stays **open**, whatever its category, so the developer finds it on the PR, and step 10 links it. A `deferred` nit is filed first (next bullet), so its reply can link the issue, then resolved like any punt.
- **File each `deferred` nit**, from a thread or a review body, before its reply or summary line, and link the issue in the reply or the summary. File it as "Filing a follow-up" (below) says, with `followup.title`, `followup.body`, the PR and its linked issue, and `followup.micro`. If it matches an existing issue that lacks the small-chore label while `followup.micro` is true, add the label only when that issue's whole scope passes the same test as the worker's (the `micro_criteria` file allows it and its fix needs no design decision). Otherwise leave it unlabelled and say so in the reply or the summary.
- **Already settled:** reply with a link to the earlier reply, then resolve it, unless it is a blocking finding: that stays open, as above.
- **Items in a review body** (no thread): answer them in the round summary, not one comment each.
- **Check a claim before you reply with it.** CodeRabbit saves what you tell it on a thread as a *learning* (its reply ends with "Learnings added") and uses it in later reviews of the same files. A wrong reply therefore misleads every later review, not just this one, so measure first.
- **To remove a wrong learning,** a person (not `$H`) replies inside the thread that saved it, with only `@coderabbitai Undo the learning "<phrase copied from the learning>"`. Observed: the same line fails as a top-level PR comment, and with the Claude Code footer that `$H reply` appends. So hand the developer that exact line and the thread link: in chat when a developer is present, otherwise in the round summary with the `@` left off (written `coderabbitai Undo the learning "…"`), so the summary doesn't send its own failing call; the developer adds the `@` back when posting it in the thread. The fallback is CodeRabbit's learnings page in its web app, which needs CodeRabbit's Admin role.

```bash
$H reply   --pr <pr> --to <rootCommentId> --body-file reply.md
$H resolve --pr <pr> --comment <rootCommentId>
```

### 8. Decide whether there is another round

**First, re-read CI on the head you pushed.** Step 2 read CI before this round's fixes, and the push made a new head. Run `$H info` again and wait until `ci.pending` is empty (up to 30 minutes; past that, say in the summary which checks were still pending). Until the new head's checks register, `ci` reads empty (nothing failing or pending, `passed: 0`). That isn't a result: wait and read again if the repo runs CI on PRs. If it does and no check has registered after 30 minutes, CI is unknown (outcome 4). If `ci` is unavailable, use step 2's fallback. A new failure the PR caused is a blocking finding of this round: fix it and push, then read CI again. A failure unrelated to the PR is handled as in step 2: one re-run, never a fix.

Then take the **first** outcome below that applies, in this order:

1. **Needs the developer:** an escalation is still unanswered. Stop.
2. **Stop early, before the cap, and ask the developer** (summary state `needs-developer`) when **a bug class came back**: a finding in a class you addressed in an earlier round of this PR, in code the earlier fix touched or the same kind of place. The fix approach isn't holding, and another round of patches won't hold either.

   An earlier rule also stopped the loop when a round brought at least as many new blocking findings as the previous round fixed. It was removed: after a round that fixed none, any one finding tripped it, so it stopped a loop that was converging (observed in a round 4). The cap and the late-round nit rule (step 4) bound the loop instead.

   The cap is a backstop for this, not the first signal. pstack's `babysit` and addyosmani's `doubt-driven-development` both stop at three passes. The default `round_cap` is five: with several reviewers, a PR that is converging can still need a fourth or fifth round just to review its last fixes. Past that, rethink or split the change.
3. **Continue:** this was a round before the cap round (step 10), and the PR head moved after the round's triggers: you pushed a fix to a blocking finding, to a CI failure the PR caused or to a nit, or a merge of the base (step 2), or someone else pushed. A merge of the base isn't new work, so the next round leaves out the first-round-only reviewers (CodeRabbit); pass `--new-work` when the merge changes what the PR does ("Fixes and new work"). Every push needs review, a nit fix too: in one observed loop, one nit fix brought three new defects, among them a test that could no longer fail. So start round n+1. If CI is unknown, or an unrelated failure is still red, say so in the summary; the next round reads CI again.
4. **CI not settled** (summary state `needs-developer`): CI is still unknown (step 2, or no check registered within the wait above), checks are still pending after the 30-minute wait above, or a failure unrelated to the PR is still red after its one re-run. Fixing code can't settle any of these. This comes before Capped and Converged, so the developer is never told the PR is ready while a check is pending, red or unread. Stop.
5. **Converged:** this round brought **no new blocking finding**, from any reviewer or from CI, that you didn't fix or punt. A punted blocking finding doesn't count, whatever its category: nothing changed for it, its thread stays open (step 7), and the summary's **Blocking findings punted** line links it for the human reviewer. Converged also needs CI known and green, and **the PR head unmoved since the round's triggers** (nobody pushed), so every reviewer saw it. A punted nit never starts a round; a nit you fixed does, through Continue. `$H summary --state converged` checks this: it refuses when the PR head moved after the round's triggers. This applies in the cap round too: a clean cap round converges. Stop.
6. **Capped:** this was the cap round (step 10), and it didn't converge. Stop, and ask the developer whether to rethink the approach rather than keep patching. Blocking findings still turning up after that many rounds usually means the approach is the problem (Anthropic's Claude Code team uses the same point to ask the author to reconsider). Say in the summary which pushed commits no round reviewed, whoever pushed them.

### 9. Post the round summary

One comment per round (`$H summary --pr <pr> --round <n> --state <continue|converged|capped|needs-developer> --body-file summary.md`):

```markdown
### Review round 2 (count 2 of 5): continue

| Reviewer | State | New blocking | New nits | Fixed | Punted | Escalated |
|---|---|---|---|---|---|---|
| CodeRabbit | not triggered (no new work) | – | – | – | – | – |
| Claude | done | 2 | 3 | 4 | 1 (style) | 0 |
| Codex | timeout | – | – | – | – | – |

**Bug classes fixed across the PR:** missing `.min(1)` on required fields (4 places).
**Blocking findings punted:** a link and the category for each, or none.
**Deferred nits:** the issue each was filed as, with its thread, or for an item in a review body, that review. Or none.
**Review-body items:** Claude's outside-diff note on `b.ts:40` punted (out of scope, filed #42).
**Rule suggestions:** each `rule_suggestion` from this round, or none.
**Next:** round 3 triggered.
```

"of 5" is `round_cap`. Like everything on GitHub, keep it free of secrets and personal data.

### 10. Next

**The cap round** is the last round the loop allows: the count's round `round_cap` (`$H state` shows `counted` and `cap`), or, when the developer allowed more rounds past it, the last of those. Steps 4 and 8 refer to it.

- **Continue:** `$H trigger --pr <pr>` starts round n+1 for the enabled reviewers: CodeRabbit only when new work landed ("Fixes and new work"). Check its `newWorkCommits` against what you pushed. It refuses if your local HEAD isn't the pushed PR head, if the round has no summary, or past the cap. If someone else pushed, your HEAD is behind: merge the PR head in (`git fetch origin <branch> && git merge FETCH_HEAD`, never a rebase), then trigger. Then go back to step 1.
  - If posting a trigger fails partway, `trigger` names the reviewers it posted and the command that finishes the round (`--round <n> --reviewers <rest>`). `--round` only re-triggers the open round, before its summary.
  - Going past the cap, or on after a `converged` or `needs-developer` summary, takes `--override`, except that new work may follow a `converged` summary, since it starts a new count. After `capped` it still needs the developer. Pass it only when the developer said to.
- **Whenever the loop stops** (converged, capped or `needs-developer`), link everything left for the developer: each item on the **Blocking findings punted** line (its thread stays open, step 7) and each issue on the **Deferred nits** line of every round's summary, unless a later round fixed it: a later `Fixed in <sha>` reply on its thread, or for an item in a review body, a later summary that says so. The thread state can't tell you: a fixed thread stays open until its reviewer closes it.
- **Converged or capped:** tell the developer the PR is ready for human review, with the PR link and a one-line tally. A bot can't request a team review, so the developer requests it. Put every `rule_suggestion` to the developer as a follow-up change (a guard test, a `## Code Review Rules` line, or a triage pattern). Collect them from the **Rule suggestions** line of every round summary on the PR, not only this round's.

## Filing a follow-up

Step 7 files deferred nits, and review-address-or-punt names out-of-scope follow-ups worth filing. Each has a title, a body, the PR it came from, the PR's linked issue (the related issue), and a `micro` flag.

- **`followup_filer` bound:** run that skill with them. It is the repo's way of filing an issue: it looks for an existing match before it files, and it applies the repo's small-chore label when `micro` is true. Link what it returns.
- **Otherwise, per `issue_tracker`:** `github`: search open issues for the same title first (`gh issue list --search`), then `gh issue create` with a link to the PR; `linear`: the session's Linear tools, the same search first; `none`: list it in the round summary as a suggested follow-up instead.
- **`micro`** is only ever true when `micro_criteria` is bound: that file says which follow-ups are small and self-contained enough for a batch label. With no file, nothing is labelled.

Like everything on GitHub, keep issues free of secrets and personal data.

## When not to run the loop

Skip the loop (and say so in the PR) for PRs whose diff is generated or mechanical:

- version bumps or changelog stamps produced by a release script;
- back-merges of one long-lived branch into another, which get their own review;
- release PRs;
- anything the developer says to skip;
- anything the repo's notes in the wrapper list.
