# Learned review-triage patterns

This package's own catalogue of review findings that can be punted without arguing them again, for
[review-address-or-punt](SKILL.md). It sits next to the catalogue in the file bound to
`triage_reference` (by default pstack's Bugbot triage reference). Where the two disagree,
this file wins. Never add patterns to the upstream file.

A pattern never covers a finding on that reference's "Ask by default" list. Read the list
there; it isn't copied here, so it can't drift, and nothing in this file narrows it.

Add each pattern in this shape:

```markdown
### <short pattern name>

- Confidence: candidate | recurring | strong
- Skip when: <conditions that must all be true>
- Do not skip when: <risk boundaries>
- Example signal: <phrases or code context that identify the pattern>
- Source: <PR link and thread; no secrets or personal data>
```

Use `candidate` for one or two examples, `recurring` after several PRs confirm it, and
`strong` only when it is narrow, verified repeatedly, and low-risk. A pattern that can be
checked mechanically belongs in a guard test instead, and one about what reviewers should
flag belongs in `## Code Review Rules` in `AGENTS.md`.

## Patterns

None yet.
