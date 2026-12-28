#!/usr/bin/env node
// The PR review loop's GitHub half. Every read and write the start-review and
// review-round skills make on a PR goes through here, so the skills never
// hand-roll API calls and the loop's state stays in the PR's markers (see
// lib.mjs). Pure logic and its tests: lib.mjs, test/pr-review.test.mjs.
//
// In a consumer repo this file lives at
// skill-solidly/packages/<checkout>/review-loop/scripts/pr-review.mjs; run it from the
// consumer's root. Its settings (round_cap, reviewers, …) are the consumer's
// bindings in skill-solidly/resolved.json, read by config.mjs, with the
// defaults from skill-solidly.yml when there are none.
//
// Usage (all commands print JSON on stdout):
//   pr-review.mjs config                                the effective bindings (no --pr)
//   pr-review.mjs state    --pr N                       where the loop stands
//   pr-review.mjs trigger  --pr N [--round R] [--reviewers a,b] [--new-work | --fixes-only]
//                          [--no-head-check] [--override]
//                          posts one trigger per reviewer in the `reviewers` binding
//                          (--reviewers: a subset of it); --round re-triggers the open round;
//                          --override (past the cap, after a stop summary) only when the
//                          developer asked for it.
//                          A new round is "new work" when a non-merge commit since the newest
//                          head CodeRabbit was triggered on (or a --fixes-only round's head)
//                          doesn't start with "review:" (lib.REVIEW_FIX_SUBJECT):
//                          it restarts the count and triggers every enabled reviewer; otherwise
//                          first-round-only reviewers (CodeRabbit) sit it out.
//                          --new-work / --fixes-only overrule that reading.
//   pr-review.mjs status   --pr N [--round R]           each reviewer's state
//   pr-review.mjs wait     --pr N [--round R] [--interval S]
//   pr-review.mjs collect  --pr N [--round R] [--all]     open (or all) threads + review bodies
//   pr-review.mjs reply    --pr N --to COMMENT_ID (--body T | --body-file F)
//   pr-review.mjs resolve  --pr N --comment COMMENT_ID
//   pr-review.mjs summary  --pr N --round R --state S (--body T | --body-file F) [--override]
//                          refuses "converged" when the PR head moved after the round was
//                          triggered (an unreviewed push), and "continue" or "converged" while a
//                          reviewer is rate-limited; --override only when the developer asked
//   pr-review.mjs result   --pr N --round R --reviewer claude [--since ISO] [--trigger ID]
//                          its latest result for the round posted after --since: the one naming
//                          --trigger, or, without it, one from a run started by hand with no trigger
//   pr-review.mjs stats    (--prs 3,6,7 | --last N | both)  read-only, no --pr: across those PRs, how
//                          each loop ended and the rounds converged loops took; per reviewer, its
//                          results (done, timeout, rate-limited, failed, …), minutes to done, and
//                          findings by its own label, by round and by the filing agent's reply
//                          (lib.loopStats). --last: the N most recent PRs with a trigger marker,
//                          among the 100 most recent PRs. Posts nothing.
//
// The Claude reviewer in CI (the skill bound to `claude_reviewer`) may run
// only the read commands below (info, state, collect, git) and has no other
// GitHub access; claude-review and claude-reply stay for posting by hand:
//   pr-review.mjs info           --pr N                 title, body, base, head, merge state, the
//                                                      head's CI (failing, pending), and Claude's
//                                                      earlier reviews (round, status, commitId)
//   pr-review.mjs state | collect                       as above
//   pr-review.mjs claude-post    --pr N --round R [--trigger ID] --execution-file F
//                          the workflow's step after the reviewer, not the reviewer: posts
//                          the review and replies from the reviewer's final ```pr-review
//                          block (lib.claudePostFrom), checked as below
//   pr-review.mjs claude-review  --pr N --round R [--trigger ID] [--json T]   post its review (JSON
//                                                      on stdin without --json); checked by checkClaudeReview
//   pr-review.mjs claude-reply   --pr N --to ROOT_ID (--body T | --json '{"body":T}')
//                                                      follow up in its own thread
//                          The reviewer writes `|`, `&`, `;` and `'` in its JSON as \u007c,
//                          \u0026, \u003b and \u0027 (lib.mjs, before claudeReviewFrom).
//   pr-review.mjs git <log|show|diff|merge-base|rev-parse> [args...]
//                          read the PR's checkout under pr/ (git's own output, not JSON);
//                          options are checked against lib.reviewerGitRefusal's allow-list
//
// Repository: --repo owner/name, else $GH_REPO, else the `origin` remote.
// Review threads: GitHub GraphQL, or the REST routes under pulls/{n}/ccr/ in a
// Claude Code cloud session, where GraphQL is refused. Detected per call;
// force one with GH_PR_THREADS_API=graphql|ccr (the gh-pr package).
//
// Every comment this posts carries the Claude Code footer (lib.ensureFooter):
// the filing agent posts under the developer's account, and the footer says an
// agent wrote it.

import { execFileSync } from "node:child_process";
import { checkRunsFor, getAll, getJson, gh, repoSlug as ghRepoSlug, sendJson, statusesFor } from "../../gh-pr/lib/gh.mjs";
import { listThreads, resolveThread, threadsApi } from "../../gh-pr/lib/threads.mjs";
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.mjs";
import {
  assertClaudeThread,
  reviewerGitRefusal,
  claudeBodyFrom,
  claudeReviewFrom,
  claudePostFrom,
  finalMessageFrom,
  buildThreads,
  checkClaudeReview,
  claudeFollowUpBody,
  ciSummary,
  claudeReviews,
  convergedRefusal,
  ensureFooter,
  loopState,
  loopStats,
  rateLimitedRefusal,
  newWorkPlan,
  parseArgs,
  parseRound,
  reviewBodies,
  reviewerByName,
  reviewersFor,
  reviewersNamed,
  reviewersRefusal,
  roundStatus,
  roundsFrom,
  summaryBody,
  triggerBody,
  triggerRefusal,
} from "./lib.mjs";
import { classifyCommits } from "./git-history.mjs";

// ---------------------------------------------------------------------------
// GitHub plumbing comes from the gh-pr package (same repo, same commit).

/** The head's CI summary, or null with the reason when this token can't read checks. */
function ciFor(slug, sha) {
  try {
    return ciSummary(checkRunsFor(slug, sha), statusesFor(slug, sha));
  } catch (err) {
    return { unavailable: err.message };
  }
}

const repoSlug = (opts) => ghRepoSlug(opts.repo);

// ---------------------------------------------------------------------------
// Reading the PR

function fetchEvents({ owner, repo }, pr) {
  return {
    issueComments: getAll(`repos/${owner}/${repo}/issues/${pr}/comments`),
    reviews: getAll(`repos/${owner}/${repo}/pulls/${pr}/reviews`),
    prReactions: getAll(`repos/${owner}/${repo}/issues/${pr}/reactions`),
  };
}

function reactionsFor({ owner, repo }, ...rounds) {
  const out = {};
  for (const t of rounds.flatMap((r) => Object.values(r.triggers))) {
    out[t.id] = getAll(`repos/${owner}/${repo}/issues/comments/${t.id}/reactions`);
  }
  return out;
}

function pickRound(issueComments, wanted) {
  const rounds = roundsFrom(issueComments);
  const round = wanted ? rounds.find((r) => r.round === wanted) : rounds.at(-1);
  if (!round)
    throw new Error(
      wanted ? `no trigger comments for round ${wanted}` : "no review round triggered yet",
    );
  return round;
}

function statusOf(slug, pr, wantedRound) {
  const events = fetchEvents(slug, pr);
  const round = pickRound(events.issueComments, wantedRound);
  return roundStatus(round, events, { reactionsByTrigger: reactionsFor(slug, round) });
}

// ---------------------------------------------------------------------------
// Commands

const commands = {
  // Listed for the usage line; main() runs it before parsing --options.
  git() {},

  config(_slug, _opts, config) {
    return config;
  },

  state(slug, opts, config) {
    const { issueComments } = fetchEvents(slug, opts.pr);
    return {
      ...loopState(issueComments, loopOpts(config)),
      rounds: roundsFrom(issueComments),
    };
  },

  trigger(slug, opts, config) {
    const { owner, repo } = slug;
    const pull = getJson(`repos/${owner}/${repo}/pulls/${opts.pr}`);
    const head = pull.head.sha;
    if (!opts["no-head-check"]) {
      const local = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      if (local !== head) {
        throw new Error(
          `local HEAD ${local.slice(0, 8)} is not the PR head ${head.slice(0, 8)}: push first, so reviewers see what you have; if someone else pushed, merge the PR head in (never rebase)`,
        );
      }
    }
    const { issueComments } = fetchEvents(slug, opts.pr);
    const state = loopState(issueComments, loopOpts(config));
    const round = opts.round !== undefined ? parseRound(opts.round) : state.nextRound;
    const rounds = roundsFrom(issueComments);
    const firstRoundOnly = config.first_round_only;
    const { newWork, fixesOnly, newWorkCommits } = detectNewWork(
      rounds,
      round,
      head,
      pull.base,
      { ...opts, firstRoundOnly },
    );
    const refusal = triggerRefusal(state, round, { override: Boolean(opts.override), newWork });
    if (refusal) throw new Error(refusal);
    // Resolve every name before posting anything, so a typo can't leave the
    // round half-triggered. Only reviewers the consumer enabled may be posted.
    const enabled = reviewersNamed(config.reviewers);
    const reviewers = opts.reviewers
      ? String(opts.reviewers)
          .split(",")
          .map((n) => {
            const r = reviewerByName(n.trim());
            if (!enabled.includes(r))
              throw new Error(
                `reviewer "${r.name}" is not enabled (the reviewers binding is ${config.reviewers.join(", ")})`,
              );
            return r;
          })
      : reviewersFor(round, { newWork, enabled, firstRoundOnly });
    // A round that becomes new work here starts a count, and new work CodeRabbit
    // hasn't seen (even in a round already marked) is for it to review: either
    // way the trigger must bring it in.
    if (newWork && (newWorkCommits.length > 0 || !rounds.find((r) => r.round === round)?.newWork)) {
      const bad = reviewersRefusal(reviewers, { newWork, enabled, firstRoundOnly });
      if (bad) throw new Error(bad);
    }
    const posted = [];
    for (const reviewer of reviewers) {
      const body = triggerBody(reviewer, { round, head: head.slice(0, 12), newWork, fixesOnly });
      try {
        const c = sendJson("POST", `repos/${owner}/${repo}/issues/${opts.pr}/comments`, { body });
        posted.push({ reviewer: reviewer.name, commentId: c.id, url: c.html_url });
      } catch (err) {
        // The round's expected reviewers are its trigger comments, so a missing
        // one would never be waited for. Fail loudly and say how to finish.
        const rest = reviewers.slice(posted.length).map((r) => r.name);
        throw new Error(
          `posting the ${reviewer.name} trigger failed (${err.message}). Posted: ${posted.map((p) => p.reviewer).join(", ") || "none"}. ` +
            `Finish the round with: trigger --pr ${opts.pr} --round ${round} --reviewers ${rest.join(",")}`,
        );
      }
    }
    return { round, head, newWork, newWorkCommits, posted };
  },

  result(slug, opts) {
    const reviewer = reviewerByName(opts.reviewer ?? "claude");
    const round = parseRound(opts.round);
    const events = { ...fetchEvents(slug, opts.pr), reactions: [] };
    // --trigger is optional: a run started by hand may have been given none.
    // The workflow's guard passes its run's start time, so a result an earlier
    // run posted for the same round can't stand in for this run's.
    const createdAt = opts.since ?? "1970-01-01T00:00:00Z";
    if (Number.isNaN(Date.parse(createdAt)))
      throw new Error(`--since must be an ISO time, got ${createdAt}`);
    const since = { id: triggerId(opts), round, createdAt, head: null };
    return { reviewer: reviewer.name, round, ...reviewer.classify(since, events) };
  },

  stats(slug, opts, config) {
    // Each PR's reads fail on their own: loopStats lists a PR that carries an
    // error under `unreadable` and keeps the others.
    const prs = statsPrs(slug, opts).map(({ number, events, error }) => {
      if (error) return { number, error };
      try {
        return {
          number,
          ...events,
          reviewComments: getAll(`repos/${slug.owner}/${slug.repo}/pulls/${number}/comments`),
          reactionsByTrigger: reactionsFor(slug, ...roundsFrom(events.issueComments)),
        };
      } catch (e) {
        return { number, error: e.message };
      }
    });
    return loopStats(prs, loopOpts(config));
  },

  status(slug, opts) {
    return statusOf(slug, opts.pr, opts.round !== undefined ? parseRound(opts.round) : null);
  },

  async wait(slug, opts) {
    const interval = Number(opts.interval ?? 60) * 1000;
    let failures = 0;
    for (;;) {
      let s;
      try {
        s = statusOf(slug, opts.pr, opts.round !== undefined ? parseRound(opts.round) : null);
        failures = 0;
      } catch (err) {
        // A GitHub blip shouldn't end a 40-minute wait; five in a row should.
        if (++failures >= 5) throw err;
        process.stderr.write(`[pr-review] poll failed (${failures}/5): ${err.message}\n`);
        await new Promise((r) => setTimeout(r, interval));
        continue;
      }
      process.stderr.write(
        `[pr-review] round ${s.round}: ${s.reviewers.map((r) => `${r.reviewer}=${r.state}`).join(" ")}\n`,
      );
      if (s.allTerminal) return s;
      await new Promise((r) => setTimeout(r, interval));
    }
  },

  collect(slug, opts) {
    const { owner, repo } = slug;
    const events = fetchEvents(slug, opts.pr);
    const round = pickRound(
      events.issueComments,
      opts.round !== undefined ? parseRound(opts.round) : null,
    );
    const since = Object.values(round.triggers)
      .map((t) => t.createdAt)
      .sort()[0];
    const reviewComments = getAll(`repos/${owner}/${repo}/pulls/${opts.pr}/comments`);
    const threads = buildThreads(reviewComments, listThreads(slug, opts.pr, threadsApi()), {
      since,
    });
    return {
      round: round.round,
      since,
      openThreads: threads.filter((t) => !t.resolved),
      // --all: settled threads too, so a reviewer can avoid re-raising them.
      ...(opts.all ? { resolvedThreads: threads.filter((t) => t.resolved) } : {}),
      reviewBodies: reviewBodies(events.reviews, { since }),
    };
  },

  reply(slug, opts) {
    const { owner, repo } = slug;
    const c = sendJson(
      "POST",
      `repos/${owner}/${repo}/pulls/${opts.pr}/comments/${opts.to}/replies`,
      {
        body: ensureFooter(bodyFrom(opts)),
      },
    );
    return { commentId: c.id, url: c.html_url };
  },

  resolve(slug, opts) {
    return resolveThread(slug, opts.pr, Number(opts.comment), threadsApi());
  },

  info({ owner, repo }, opts) {
    const p = JSON.parse(gh([`repos/${owner}/${repo}/pulls/${opts.pr}`]));
    const reviews = getAll(`repos/${owner}/${repo}/pulls/${opts.pr}/reviews`);
    return {
      title: p.title,
      body: p.body,
      base: p.base.ref,
      head: p.head.sha,
      draft: p.draft,
      // null while GitHub is still computing it; ask again in a minute.
      mergeable: p.mergeable,
      mergeableState: p.mergeable_state,
      ci: ciFor({ owner, repo }, p.head.sha),
      claudeReviews: claudeReviews(reviews),
    };
  },

  "claude-review"({ owner, repo }, opts) {
    const trigger = triggerId(opts);
    const review = checkClaudeReview(claudeReviewFrom(opts, () => readFileSync(0, "utf8")), {
      round: parseRound(opts.round),
      trigger,
    });
    const r = sendJson("POST", `repos/${owner}/${repo}/pulls/${opts.pr}/reviews`, review);
    return { reviewId: r.id, url: r.html_url };
  },

  // The CI workflow's step after the reviewer: posts the review and replies
  // from the reviewer's final message (lib.claudePostFrom), with the checks
  // claude-review and claude-reply apply. Not on the reviewer's allow-list.
  "claude-post"(slug, opts) {
    const { owner, repo } = slug;
    if (typeof opts["execution-file"] !== "string") throw new Error("give --execution-file");
    const { review, replies } = claudePostFrom(finalMessageFrom(readFileSync(opts["execution-file"], "utf8")));
    const checked = checkClaudeReview(review, { round: parseRound(opts.round), trigger: triggerId(opts) });
    const posted = [];
    // Replies first: the review carries the round's result marker, which ends
    // the round for the loop. A reply refused (not Claude's thread) doesn't
    // stop the review.
    for (const r of replies) {
      try {
        assertClaudeThread(JSON.parse(gh([`repos/${owner}/${repo}/pulls/comments/${r.to}`])));
        const c = sendJson("POST", `repos/${owner}/${repo}/pulls/${opts.pr}/comments/${r.to}/replies`, {
          body: claudeFollowUpBody(r.body),
        });
        posted.push({ to: r.to, commentId: c.id });
      } catch (e) {
        posted.push({ to: r.to, error: e.message });
      }
    }
    const rv = sendJson("POST", `repos/${owner}/${repo}/pulls/${opts.pr}/reviews`, checked);
    return { reviewId: rv.id, url: rv.html_url, replies: posted };
  },

  "claude-reply"(slug, opts) {
    const { owner, repo } = slug;
    // --body only: the reviewer has no Write tool, and a --body-file would
    // let it post any file on the runner.
    const body = claudeFollowUpBody(claudeBodyFrom(opts));
    assertClaudeThread(JSON.parse(gh([`repos/${owner}/${repo}/pulls/comments/${opts.to}`])));
    const c = sendJson("POST", `repos/${owner}/${repo}/pulls/${opts.pr}/comments/${opts.to}/replies`, { body });
    return { commentId: c.id, url: c.html_url };
  },

  summary(slug, opts, config) {
    const { owner, repo } = slug;
    const round = parseRound(opts.round);
    const body = summaryBody(bodyFrom(opts), { round, state: opts.state });
    const limited = rateLimitedRefusal(statusOf(slug, opts.pr, round), opts.state, {
      override: Boolean(opts.override),
    });
    if (limited) throw new Error(limited);
    if (opts.state === "converged") {
      // Read the head after the (paginated) event fetch, so a push during it is seen.
      const { issueComments } = fetchEvents(slug, opts.pr);
      const head = getJson(`repos/${owner}/${repo}/pulls/${opts.pr}`).head.sha;
      const refusal = convergedRefusal(issueComments, round, head, {
        override: Boolean(opts.override),
        roundCap: config.round_cap,
      });
      if (refusal) throw new Error(refusal);
    }
    const c = sendJson("POST", `repos/${owner}/${repo}/issues/${opts.pr}/comments`, { body });
    return { commentId: c.id, url: c.html_url };
  },
};

/**
 * Whether round `round` is new work: any non-merge commit that isn't a review
 * fix, pushed since the newest head CodeRabbit was triggered on or a
 * `--fixes-only` round's head (lib.newWorkPlan), leaving out what the base
 * branch has (a merge of the base). Round 1 starts the count anyway, so it is
 * never marked.
 *
 * A re-trigger of the open round keeps its classification, and on a newer head
 * reads from the same baseline, so nothing CodeRabbit hasn't seen goes unread.
 * A round's markers can only add new work, never take it back.
 */
function detectNewWork(rounds, round, head, base, opts) {
  const plan = newWorkPlan(rounds, round, head, {
    newWork: Boolean(opts["new-work"]),
    fixesOnly: Boolean(opts["fixes-only"]),
    firstRoundOnly: opts.firstRoundOnly,
  });
  if (!plan.classifyFrom)
    return { newWork: plan.newWork, fixesOnly: Boolean(plan.fixesOnly), newWorkCommits: [] };
  const found = classifyCommits(plan.classifyFrom, head, base.ref);
  return { newWork: plan.already || found.newWork, newWorkCommits: found.newWorkCommits };
}

/**
 * The PRs `stats` reads, with their events: --prs's, then --last N's (the most
 * recent PRs with a trigger marker, among the 100 most recent, not counting
 * --prs's), each once.
 */
function statsPrs(slug, opts) {
  const wanted =
    opts.prs === undefined ? [] : String(opts.prs).split(",").map((n) => wholeNumber(n.trim(), "--prs"));
  const last = opts.last === undefined ? 0 : wholeNumber(opts.last, "--last");
  if (wanted.length === 0 && last === 0) throw new Error("give --prs 3,6,7 and/or --last N");
  const fetchOne = (number) => {
    try {
      return { number, events: fetchEvents(slug, number) };
    } catch (e) {
      return { number, error: e.message };
    }
  };
  const out = [...new Set(wanted)].map(fetchOne);
  if (last === 0) return out;
  const recent = getJson(
    `repos/${slug.owner}/${slug.repo}/pulls?state=all&sort=created&direction=desc&per_page=100`,
  );
  let found = 0;
  for (const p of recent) {
    if (found >= last) break;
    if (out.some((o) => o.number === p.number)) continue;
    const one = fetchOne(p.number);
    // A PR that can't be read may or may not have a loop: list it, but don't count it toward N.
    if (one.error) {
      out.push(one);
      continue;
    }
    if (roundsFrom(one.events.issueComments).length === 0) continue;
    out.push(one);
    found++;
  }
  return out;
}

function wholeNumber(value, flag) {
  const n = typeof value === "string" && value !== "" ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1)
    throw new Error(`${flag} takes whole numbers of at least 1, got ${JSON.stringify(value)}`);
  return n;
}

/** loopState's options from the bindings. */
function loopOpts(config) {
  return { roundCap: config.round_cap, deferNitsFrom: config.defer_nits_from_round };
}

/** --trigger as a comment id, or null when absent or empty (a run started by hand). */
function triggerId(opts) {
  if (opts.trigger === undefined || opts.trigger === true || opts.trigger === "") return null;
  const id = Number(opts.trigger);
  if (!Number.isInteger(id) || id < 1)
    throw new Error(`--trigger must be a comment id, got ${opts.trigger}`);
  return id;
}

function bodyFrom(opts) {
  if (opts["body-file"]) return readFileSync(opts["body-file"], "utf8");
  if (opts.body) return String(opts.body);
  throw new Error("give --body or --body-file");
}

/**
 * `git <sub> ...args` in pr/, the PR's checkout, for the CI reviewer: no
 * shell, no pager, no external diff or textconv, and no config but pr/'s own.
 */
function runReviewerGit([sub, ...args]) {
  const refusal = reviewerGitRefusal(sub, args);
  if (refusal) throw new Error(refusal);
  const noDrivers = ["log", "show", "diff"].includes(sub) ? ["--no-ext-diff", "--no-textconv"] : [];
  const out = execFileSync("git", ["-C", "pr", sub, ...noDrivers, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_PAGER: "cat" },
  });
  process.stdout.write(out);
}

async function main() {
  if (process.argv[2] === "git") {
    runReviewerGit(process.argv.slice(3));
    return;
  }
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  const run = commands[cmd];
  if (!run) {
    process.stderr.write(`usage: pr-review.mjs <${Object.keys(commands).join("|")}> --pr N ...\n`);
    process.exit(64);
  }
  const config = loadConfig();
  if (cmd === "config") {
    process.stdout.write(JSON.stringify(config, null, 2) + "\n");
    return;
  }
  if (!opts.pr && cmd !== "stats") throw new Error("--pr N is required");
  const out = await run(repoSlug(opts), opts, config);
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
}

main().catch((err) => {
  const msg = err.stderr ? `${err.message}\n${err.stderr}` : err.message;
  process.stderr.write(`pr-review: ${msg}\n`);
  process.exit(1);
});
