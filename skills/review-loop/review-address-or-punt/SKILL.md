---
name: review-address-or-punt
description: The decision worker of the PR review loop. Takes one round's findings from every reviewer (CodeRabbit, Claude, Codex) plus the PR's recorded decisions, and for each finding decides ADDRESS (fix it, and every other instance of the same bug class in the PR), PUNT (with a categorized reason) or ESCALATE (it changes the premise of a decision only the developer can revisit). Edits the code; returns the outcomes and reply texts. Called by the review-round skill; it does not post, push or loop.
---

# Review: address, punt or escalate

The [review-round](../review-round/SKILL.md) skill collects a round's findings and hands them here. This skill makes the decision for each one and edits the code. review-round then posts the replies, resolves threads, pushes and decides whether there is another round. The PR's threads are the record of every decision; there is no separate ledger.

**Parameters.** `triage_reference` (a file), `extra_patterns` (a file, or none), `issue_tracker`, `followup_filer` (a skill, or none) and `micro_criteria` (a file, or none), from review-loop's bindings: the Bindings list of the wrapper that loaded this skill, or `bindings["review-loop"]` in `skill-solidly/resolved.json`.

## Upstream: the triage reference, wrapped

This skill wraps the file bound to `triage_reference`. By default that is pstack's Bugbot triage reference (`michael-denyer/pstack-claude`, `plugins/pstack/skills/poteto-mode/references/bugbot-triage.md`): a fix / dismiss / ask rubric for review-bot comments, a list of findings to ask about by default, and a catalogue of learned skip patterns.

Read it at the path the binding gives. If the file is missing, its package isn't checked out: run `git submodule update --init --depth 1 <the package's path from resolved.json>`. If it's still missing, say so in your output and decide with this file alone. Use it with these overrides. Where they conflict, this file wins. (They are written for the default reference; with another one, apply them where its terms match.)

- **The rubric maps onto ours:** `fix` is **address**, `dismiss` is **punt** (with one of our categories), `ask` is **escalate**. Its pointers to babysit and "the lowest owning PR" don't apply: you fix in this PR, and review-round posts and resolves.
- **We escalate less than upstream asks.** Upstream says "when in doubt, ask". Here you escalate only when a finding may change the premise of a recorded decision (step 5). When in doubt about a finding, address it.
- **Its "Ask by default" list is our never-punt-on-a-pattern list.** Read the list there; it isn't copied here, so it can't drift. A finding in one of its categories is never punted because it matches a learned pattern, whichever catalogue the pattern is in. Nor is it punted as `convention` or `style`, and it is punted as `by-design` only when the reply quotes the Decisions row that weighed this point. The other punts still apply: `already-settled`, `out-of-scope`, and `false-positive` with the code or the run that disproves it (step 3).
- **Learned patterns come from up to three catalogues:** upstream's, this package's [`patterns.md`](patterns.md), and the repo's own file bound to `extra_patterns`, all in the same format. A finding that matches a pattern's "Skip when" and none of its "Do not skip when" may be punted. Name the pattern and its catalogue in the reply. Where they disagree, the repo's file wins, then `patterns.md`, then upstream.
- **Never edit the upstream file.** New patterns go in `patterns.md` (see the last section).

## Input

From review-round:

- **`findings`**: every new finding this round, normalized to `{ reviewer, ref, path, line, severity, claim, body }`. `ref` is the thread's root comment id, or `review:<id>` for an item in a review body. `severity` is already mapped to `blocking`, `nit` or `pre-existing` (mapping table in review-round).
- **`decisions`**: the PR body's **Decisions** section, plus any decision table recorded on the linked issue.
- **`base`**: the PR's base branch, so `git diff --merge-base origin/<base>` is the PR's diff.
- **`earlier`**: this PR's earlier threads, open and resolved, with the replies already posted.
- **`capRound`**: true in the cap round, the last round the loop allows (review-round step 10 defines it). No round after it reviews what this one pushes.
- **`lateRound`**: true from the count's round `defer_nits_from_round` on (the binding; default 3; `lateRound` in `$H state`), the cap round included. Step 6 defers nits in these rounds.
- **`fixedOutside`**: true when this round already fixes a blocking finding that isn't in `findings`: a CI failure the PR caused, fixed in review-round step 2, or an escalation the developer's answer turned into a fix (review-round step 5). Step 6 counts it as an addressed blocking finding.

## For each finding, in this order

**First, check each nit's label.** A "nit" that is a bug, a security or data exposure, data loss, or a broken contract or deploy (and anything else the repo's `## Code Review Rules` in `AGENTS.md` call blocking) is blocking, whatever the reviewer called it. Decide it as blocking. Then decide the blocking findings before the nits: step 6 needs to know whether this round addresses any.

**1. Merge duplicates.** Two reviewers often report one defect. Group findings only when they point at the same defect: the same code, described in different words. Two findings in the same bug class at different places are separate findings, each decided on its own (one missing `await` can be deliberate and the other a bug). Decide each group once and reply on each finding in it. **A defect that two reviewers found independently is presumed real:** don't punt it as `pattern`, `convention` or `style`, or as `by-design` unless the reply quotes the Decisions row that weighed this point. A `false-positive` punt needs the code or the run that disproves it (step 3); `already-settled` and `out-of-scope` still apply.

**2. Settled already?** If an earlier thread on this PR already settled this point, the outcome is **punt / already-settled**. That covers a punt with its reason, or a fix the reviewer accepted. The reply links the earlier reply and adds no new argument. Re-arguing settled points is what keeps a review loop from converging. The one exception: if the code at HEAD has the defect again (a later commit brought it back), it isn't settled. Go on to step 3 as a new finding.

**3. Real?** Read the code at HEAD, not just the reviewer's excerpt. When a cheap command settles it (run the test the finding says is wrong, or the input it says breaks), run it. A red run confirms the finding only if it fails on the behaviour the finding describes; a failure in unrelated setup confirms nothing. A green run disproves it only if the command checks that exact behaviour: a test that asserts only `toBeDefined()` passes whether the value is right or not. If the concern doesn't hold, the outcome is **punt / false-positive**, and the reply quotes the code or the run that shows it. If it matches a learned pattern (see Upstream above), the outcome is **punt / pattern**, naming the pattern.

**4. In scope?** A real problem this PR didn't introduce or touch is **punt / out-of-scope**. If it's worth doing, file a follow-up as review-round's "Filing a follow-up" says (`followup_filer` if bound, else per `issue_tracker`) and put the issue reference in the reply. With neither (`issue_tracker: none`), list it in the reply as a suggested follow-up instead.

**5. Against a recorded decision?** Check the finding against `decisions` and the repo's `AGENTS.md` rules.

- **It brings something the decision didn't weigh**, such as a correctness bug, a security or data exposure, data loss, or a fact that changes the decision's premise. The outcome is **escalate**. Write one short paragraph for the developer covering the decision, what the reviewer found, why it may change the premise, and your recommendation. Don't change the code yet.
- **It just prefers another option the decision already weighed.** The outcome is **punt / by-design**. The reply names the decision and where it was made, for example "Decided in the plan on #42: …" or "Developer's call in this PR: …".
- **It goes against a standing repo convention.** The outcome is **punt / convention**, and the reply names the rule.

A blocking correctness or security finding is **never** punted on a decision alone. Either it is wrong (false-positive, with evidence), or it is escalated.

**6. Taste?** A nit you disagree with, or one that is right but not worth a change, is **punt / style**. A nit that is right and cheap is addressed, and review-round then reviews the fix in another round.

**Late rounds defer right nits instead of fixing them** when `capRound` is true, or when `lateRound` is true and this round addresses no blocking finding (`fixedOutside` counts). A fixed nit costs a whole review round. Late in a loop those rounds mostly find nits in the last nit fix (observed: a round-4 nit whose fix brought another nit in round 5, and three round-3 nit fixes that brought a blocking finding in round 4). In the cap round no round would review the fix at all. So a right nit that is worth doing is **punt / deferred**, with a `followup`: the issue's title and body, and `micro: true` only where the file bound to `micro_criteria` allows that label and the fix needs no design decision (a nit with more than one reasonable fix is a normal issue; with no `micro_criteria`, `micro` is always false). Don't file it: review-round files it in its step 7, after any escalation is answered in the session (an answer can turn the round into one that fixes a blocking finding). The reply says the nit is right and will be tracked as an issue, to be done later in a PR with its own review. A late round that addresses a blocking finding is reviewed again anyway, so its right, cheap nits are addressed as usual, except in the cap round.

**7. Otherwise, address it, and the whole bug class.**

- Name the class in a few words, for example "missing `.min(1)` on a required schema field" or "async call without `await` in a handler".
- **Search the PR's changed code for every other instance**, using `git diff --merge-base origin/<base>` and a search over the files it touches. Fix them all in this round, so no reviewer has to find them one per round.
- **If the class is about behaviour, not text, list the instances instead of grepping for them.** Races, stale async results, missing cleanup and unguarded state changes share no code pattern. Write down the list: every operation the class could affect, against every event that could break it. For example: "async ops in the dialog: search, submit, retry; events that make a result stale: the dialog reopens, a newer request of the same kind". Check each pair, fix the ones that break, and put the list in the finding's `instances`, so the reply shows what was covered and not just what was fixed. (Observed: guarding two of three async operations against a reopen, without checking the third, let a reviewer find the third case a round later.)
- An instance outside the PR's changes is out of scope. Don't fix it. If it matters, file a follow-up and say so in the reply.
- Make the smallest change that fixes the root cause, per the repo's `AGENTS.md` rules. Don't refactor nearby code.
- **Prove the fix.** When the defect can be shown, show it first and then show it gone: a test that fails before the fix and passes after, or the command that broke and now works. For a new test, check that it fails against the old code (revert the fix, run it, restore). Put what you ran in `proof`. When the defect can't be shown (a doc or wording fix), set `proof` to null.

A punt is a decision with a reason, not a way out of work. When you aren't sure a blocking finding is wrong, address it.

## Output

Return one entry per finding to review-round:

```json
{
  "ref": "1234567890",
  "reviewer": "coderabbit",
  "severity": "blocking",
  "outcome": "addressed",
  "category": null,
  "class": "async-call-without-await",
  "instances": ["src/routes/users.ts:42", "src/routes/users.ts:88"],
  "reply": "Fixed: both handlers now await the save, so a failed write returns an error instead of a 200 (2 places in this PR: users.ts:42 and :88).",
  "proof": "new test save-failure.test.ts fails on the old handlers and passes now"
}
```

- `outcome` is `addressed`, `punted` or `escalated`.
- `category` is set for punts only: `already-settled`, `false-positive`, `pattern`, `out-of-scope`, `by-design`, `convention`, `style` or `deferred` (right, and filed as a follow-up issue instead of fixed, in a late round; step 6).
- `severity` is the finding's label after the label check above: a nit that the check made blocking is returned as `blocking`. review-round uses it, not the reviewer's label.
- `followup` is set for `deferred` punts only: `{ title, body, micro }` (step 6).
- `proof` is set for addressed findings: what you ran to show the defect and its fix, or null.
- `pattern` is set for `pattern` punts: the pattern's name and which catalogue it came from.
- `reply` is the thread reply: one to three plain sentences, without `@`-mentions. review-round adds the commit sha to replies for addressed findings once it has pushed.
- For an `escalated` finding, `reply` is the question for the developer.

## Turn repeat punts into rules

A finding that keeps coming back gets fixed at the source, not PR by PR: corrections become guards. When you punt a kind of finding that this PR, or the same reviewer on an earlier PR, has hit before, return a `rule_suggestion` to review-round. Use the strongest form that fits:

1. **A guard test or lint rule**, when the rule can be checked mechanically. It fails the build, so no reviewer has to raise it again.
2. **A line in `## Code Review Rules`** of the narrowest `AGENTS.md`, when it is about what reviewers should flag. CodeRabbit and Codex read those sections; they don't read this skill.
3. **A triage pattern** (in the file bound to `extra_patterns`, or upstream in [`patterns.md`](patterns.md) when it is general), when it is about how to triage, as a `candidate`. Promote it to `recurring` after it holds on several PRs, and to `strong` only when it is narrow and keeps holding.

Your `rule_suggestion` is the exact text: the test to write, the line to add, or the pattern entry.

Repo-specific patterns go in the file bound to `extra_patterns` (the repo owns it, so suggest the entry there). Patterns that would help every repo can be proposed upstream to review-loop's `patterns.md`.
