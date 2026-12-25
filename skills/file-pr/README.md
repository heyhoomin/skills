# file-pr

A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with one skill, `file-pr`: open a pull request the way the repo expects, then hand off to whatever comes next.

It pushes the branch, links the issue, writes the body, records the settled **Decisions** reviewers must respect, opens the PR, and runs the skill bound to `after_open`.

## Params

| Param | Default | What it does |
|---|---|---|
| `base_branch` | `main` | The PR's target |
| `issue_tracker` | `none` (also `github`, `linear`) | Generic issue linking when `issue_linker` is unset |
| `issue_linker` | none | A skill that decides which issue the PR is for (or creates one): bind your own to encode a team's issue rules |
| `pr_body` | Matt Pocock's `pr` skill, pinned | How the body is written; bind your own wrapper to change it |
| `after_open` | none | A skill to run once the PR is open, e.g. `review-loop:start-review` |

## Example

```yaml
# skill-solidly.yml in your repo
dependencies:
  file-pr: heyhoomin/skills/skills/file-pr#main
  review-loop: heyhoomin/skills/skills/review-loop#main
enable:
  - file-pr:file-pr
  - review-loop:review-round
args:
  file-pr:
    after_open: review-loop:start-review
```

