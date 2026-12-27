// The git reads `trigger` makes to tell new work from review fixes. Kept apart
// from lib.mjs (pure) and pr-review.mjs (the CLI), so tests can run it against
// real repositories, shallow ones included. Every call takes `cwd`.

import { execFileSync } from "node:child_process";
import { newWorkCommits, newWorkLogArgs } from "./lib.mjs";

/**
 * The new-work commits pushed between two heads: `{ newWork, newWorkCommits }`.
 * Fetches `origin/<baseRef>` first, so commits a merge of the base brought in
 * are left out. Throws, asking for --new-work or --fixes-only, when the range
 * can't be read whole.
 *
 * A shallow clone is deepened before anything is read. In one, git log stops
 * at the shallow boundary and still exits 0, so a commit behind it is silently
 * left out and the range looks like fixes. Checking that fromHead is an
 * ancestor of head isn't enough: through a merge, fromHead can be reachable by
 * one parent while the other parent is cut off.
 */
export function classifyCommits(fromHead, head, baseRef, { cwd = process.cwd() } = {}) {
  const git = (args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const refuse = (why) =>
    new Error(
      `can't read the commits ${fromHead}..${head.slice(0, 12)} (${why}): pass --new-work or --fixes-only`,
    );
  try {
    if (git(["rev-parse", "--is-shallow-repository"]) === "true")
      git(["fetch", "-q", "--unshallow", "origin"]);
  } catch {
    throw refuse("deepening the shallow clone failed");
  }
  let baseTip;
  try {
    // The base branch's tip as of now: the PR's base.sha can lag behind it, and
    // a merge of the base may have brought in anything up to its tip.
    git(["fetch", "-q", "origin", baseRef]);
    baseTip = git(["rev-parse", "FETCH_HEAD"]);
  } catch {
    throw refuse(`fetching ${baseRef} failed`);
  }
  try {
    git(["merge-base", "--is-ancestor", "--end-of-options", fromHead, head]);
  } catch {
    throw refuse(`${fromHead} isn't an ancestor of the head: history rewritten, or not fetched`);
  }
  let log;
  try {
    log = git(newWorkLogArgs(fromHead, head, baseTip));
  } catch {
    throw refuse("git log failed");
  }
  const commits = newWorkCommits(log.split("\n").filter(Boolean));
  return { newWork: commits.length > 0, newWorkCommits: commits };
}
