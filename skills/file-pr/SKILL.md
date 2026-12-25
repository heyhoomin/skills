---
name: file-pr
description: Open a pull request the way this repo expects. Pushes the branch, links the issue (per `issue_tracker`, or the skill bound to `issue_linker`), writes the body with the skill bound to `pr_body` plus a Decisions section that reviewers must respect, opens the PR into `base_branch`, then runs the skill bound to `after_open` (for example a review loop). Use whenever you open a PR.
---

# File a PR

**Parameters.** This skill reads file-pr's bindings: `base_branch`, `issue_tracker`, `issue_linker`, `pr_body`, `after_open`. Take them from the Bindings list of the wrapper that loaded this skill, or from `bindings["file-pr"]` in `skill-solidly/resolved.json`. A binding shown as none is unset: use this skill's own default steps for it.

## 1. Ready to push

- All work is committed.
- The change has whatever extras the repo's `AGENTS.md` or `CONTRIBUTING.md` require of a PR (a changelog entry, docs, migration notes).
- Push the branch: `git push -u origin <branch>`. Fix whatever the repo's hooks report.

## 2. The issue

If `issue_linker` is bound, run that skill: it decides which issue this PR is for (or creates one) and how to reference it. Otherwise, per `issue_tracker`:

- **`github`:** find the issue this work is for and put `Closes #<n>` (or `Refs #<n>` when the PR doesn't finish it) in the body.
- **`linear`:** put the issue's identifier in the PR title or body the way the repo's Linear integration expects, so the PR links to it.
- **`none`:** skip this step.

Never use a placeholder issue. If the repo's `AGENTS.md` says more about linking issues, follow it.

## 3. The body

Write the body with the skill bound to `pr_body` (by default Matt Pocock's `pr`: a summary sketch, evidence, and merge danger). If the repo has a PR template (`.github/pull_request_template.md` or similar), keep its headings and fill them with that skill's content. Include whatever evidence the repo's contributing guide asks for.

## 4. The Decisions section

Reviewers re-raising settled choices wastes review rounds: in one study of CodeRabbit comments, a quarter of the rejected ones were trade-offs the team had already made. So the body states the decisions up front, and reviewers are told to respect them. Review tools that read the PR body (such as review-loop's reviewers, in heyhoomin/skills) rely on this section.

Collect the choices a reviewer might otherwise question:

- **From the plan:** a decision table or plan recorded on the linked issue, if there is one, with who decided.
- **From this session:** product or technical choices the developer made in chat, such as "no migration, backfill lazily".
- **From the repo:** an `AGENTS.md` rule the change follows where a reviewer might suggest otherwise.

Write it as its own subsection of the body:

```markdown
#### Decisions

Reviewers: these are settled. Raise one only with evidence it didn't weigh (a bug, a security or data exposure, a fact that changes its premise).

| Decision | Why | Decided by |
|---|---|---|
| Lazy backfill, no migration | rows are read rarely; a migration would lock the table | developer, in session |
| Reuse the existing parser instead of a new one | repo rule in AGENTS.md | repo rule |
| One endpoint per tenant, not per user | issue #42 plan | plan |
```

Keep it short: only choices a reviewer could plausibly flag. Never put secrets or personal data in it. If there are none, write "None beyond the repo's `AGENTS.md` rules."

## 5. Open the PR

Open it into `base_branch`, unless the developer or the session's instructions name another target.

## 6. After it's open

If `after_open` is bound, run that skill now with the PR number (for example review-loop's `start-review`, which triggers the first review round). Otherwise stop here.

## 7. Tell the developer

Give the PR link (as a link, with `owner/repo#n`), the issue link if there is one, and one line on what happens next (what `after_open` started, if anything).
