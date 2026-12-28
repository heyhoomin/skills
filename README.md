<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/heyhoomin-logo-dark.svg">
    <img src="assets/heyhoomin-logo.svg" alt="heyhoomin" width="320">
  </picture>
</p>

# heyhoomin/skills

Agent skills for coding agents (Claude Code, Codex and others), packaged for [skill-solidly](https://github.com/heyhoomin/skill-solidly). Each folder under `skills/` is its own package with its own parameters; they share this repo and its commits. A one-skill package is simply the skill's folder (`skills/<name>/SKILL.md`), as in other skill repos; a package with several skills has one folder per skill (`skills/<package>/<skill>/SKILL.md`).

| Package | Entry points | Parts | What it does |
|---|---|---|---|
| [file-pr](skills/file-pr/) | `file-pr` | | Open a PR the way the repo expects (issue, body, Decisions section), then run the skill bound to `after_open` |
| [review-loop](skills/review-loop/) | `start-review`, `review-round` | `review-address-or-punt` | A multi-reviewer PR review loop (Claude, Codex, CodeRabbit) driven round by round until it converges |
| [reviewer-claude](skills/reviewer-claude/) | | `reviewer` | The Claude reviewer review-loop runs in CI |
| [review-find](skills/review-find/) | | `find` | Finds and refutes the problems in a diff, for any caller: the CI reviewer, a self-review |
| [gh-pr](skills/gh-pr/) | | | GitHub pull-request plumbing that other packages' scripts import (no skills) |

Entry points are meant for an agent's menu; parts are building blocks other skills use. skill-solidly puts only what you enable on the menu, and parts only on explicit opt-in.

## Use

```yaml
# skill-solidly.yml in your repo
targets: [claude, codex]
dependencies:
  file-pr: heyhoomin/skills/skills/file-pr#main
  review-loop: heyhoomin/skills/skills/review-loop#main
enable:
  - file-pr:file-pr
  - review-loop:review-round
  - { skill: review-loop:start-review, invocation: explicit }
settings:
  issue_tracker: github
args:
  file-pr:
    after_open: review-loop:start-review
```

Then run `skill-solidly sync` and commit the result. See each package's README for its parameters and setup.

## This repo's own PRs

This repo uses its own `file-pr` and `review-loop` as local packages (root [`skill-solidly.yml`](skill-solidly.yml)), so its PRs go through the same review loop as a consumer's. The Claude reviewer job runs from the default branch, so a PR that changes the loop or the reviewer is reviewed by the version already merged; its change applies from the next PR on. To review such a PR with its own changes, run the job by hand after merge, or on a branch with `workflow_dispatch`.

## Tests

```sh
npm test
```

## License

MIT
