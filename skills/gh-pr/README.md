# gh-pr

GitHub pull-request plumbing for skills' scripts, through the `gh` CLI. A [skill-solidly](https://github.com/heyhoomin/skill-solidly) package in [heyhoomin/skills](../../README.md) with no skills of its own: other packages in this repo import it by relative path (same repo, same commit) and declare it as a dependency (`gh-pr: ../gh-pr`).

| Module | What it has |
|---|---|
| `lib/gh.mjs` | `gh` (run `gh api`), `getJson`, `sendJson`, `getAll` (every page of a list endpoint), `checkRunsFor`, `statusesFor`, `repoSlug` |
| `lib/threads.mjs` | `listThreads`, `resolveThread`, `threadsApi`: review threads through GraphQL, or the REST routes under `pulls/{n}/ccr/` in a Claude Code cloud session (force one with `GH_PR_THREADS_API=graphql\|ccr`) |
| `lib/repo.mjs` | `parseRepo` (pure) |

Node 20 or later; no dependencies.
