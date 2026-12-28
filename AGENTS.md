# AGENTS.md

Agent skills packaged for [skill-solidly](https://github.com/heyhoomin/skill-solidly): one package per folder under `skills/`, each with its own `skill-solidly.yml`, README and (where it has scripts) tests. This repo also uses two of its packages itself, as local packages: `file-pr` to open PRs and `review-loop` to review them (root `skill-solidly.yml`).

- **Tests:** `npm test` (Node 20 and 22 in CI).
- **Commits:** the subject starts with the package it changes (`review-loop: …`, `reviewer: …`). Review fixes during the review loop start with `review:`.
- **Generated files:** `.agents/skills/`, `.claude/skills/`, `skill-solidly/` and `.github/workflows/review-loop-claude-review.yml` are written by `skill-solidly sync`. Change `skill-solidly.yml` or the package, then sync; never edit them by hand.
- **Docs move with the code.** A change to a command, param or input form updates the package's README and the skills that describe it.

## Code Review Rules

Skill text is code here: a `SKILL.md` is the program an agent runs, so ambiguous or wrong instructions are bugs, not style.

Blocking (🔴), beyond the reviewer's generic list:

- **The Claude reviewer job's trust boundary.** Anything that lets the PR under review run code or reach more access in `workflows/claude-review.yml`: running anything from `pr/`, a raw `git`/`gh` or wider `Bash(...)` rule in the allow-list, a dropped deny rule, a push-capable token, a helper command that reads or writes outside its checks (`reviewerGitRefusal`, `checkClaudeReview`, `assertClaudeThread`).
- **Consumer contracts.** Consumers pin this repo by commit. A change that breaks a pinned consumer on its next bump without saying so: a param renamed or retyped, a helper command's flags or JSON output, a marker format (`pr-review-*`), the vendored workflow's inputs or secrets.
- **A vendored workflow change the PR body doesn't name.** Consumers see it only in their vendored file's diff on a pin bump, so the PR must say what changed in `workflows/` and why.
- **An instruction the reviewer can't follow under its own permissions**, such as a command shape `dontAsk` refuses (see reviewer-claude's step 4).

Not blocking: wording and layout of skill docs, unless an agent could misread the instruction.
