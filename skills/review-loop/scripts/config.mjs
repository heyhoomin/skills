// The review loop's bindings: the values a consumer gave review-loop's params
// (skill-solidly.yml). The composer writes them to
// `<consumer root>/skill-solidly/resolved.json`:
//
//   { "version": 1,
//     "packages": { "review-loop": { "repo": "…", "sha": "…", "path": "skill-solidly/packages/heyhoomin-skills/skills/review-loop" } },
//     "bindings": { "review-loop": { "base_branch": "main", "round_cap": 5, "reviewers": ["claude", "codex"], … } } }
//
// The composer writes every param, defaults included, so this file has no
// defaults of its own: skill-solidly.yml stays their only source. A missing
// file, package entry or param, or a malformed one, is an error: the loop
// never runs with settings nobody chose.
//
// configFrom is pure; readResolved and loadConfig do the file and git I/O.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { firstRoundOnlySet, reviewersNamed } from "./lib.mjs";

export const PACKAGE = "review-loop";
export const RESOLVED_PATH = "skill-solidly/resolved.json";
export const ISSUE_TRACKERS = ["none", "github", "linear"];

const missing = (what) =>
  new Error(`${what}; install review-loop with skill-solidly and run "skill-solidly sync"`);

/**
 * The effective config from a parsed resolved.json (or null when there is
 * none). Known params are validated; other bindings of this package (skill and
 * file params such as `claude_reviewer`) are passed through as given.
 */
export function configFrom(resolved) {
  if (resolved === null || resolved === undefined) throw missing(`no ${RESOLVED_PATH}`);
  if (typeof resolved !== "object" || Array.isArray(resolved))
    throw new Error(`${RESOLVED_PATH} must hold a JSON object`);
  if (resolved.version !== 1)
    throw new Error(
      `${RESOLVED_PATH} has version ${JSON.stringify(resolved.version)}; this review-loop reads version 1`,
    );
  const b = resolved.bindings?.[PACKAGE];
  if (b === undefined) throw missing(`${RESOLVED_PATH} has no bindings for ${PACKAGE}`);
  if (typeof b !== "object" || b === null || Array.isArray(b))
    throw new Error(`bindings["${PACKAGE}"] must be an object`);
  for (const param of [
    "base_branch",
    "issue_tracker",
    "round_cap",
    "reviewers",
    "first_round_only",
    "defer_nits_from_round",
  ]) {
    if (!Object.hasOwn(b, param)) throw missing(`bindings["${PACKAGE}"] has no ${param}`);
  }

  const out = { source: RESOLVED_PATH, ...b };
  if (typeof b.base_branch !== "string" || b.base_branch.trim() === "")
    throw new Error(`base_branch must be a non-empty string, got ${JSON.stringify(b.base_branch)}`);
  if (!ISSUE_TRACKERS.includes(b.issue_tracker))
    throw new Error(
      `issue_tracker must be one of ${ISSUE_TRACKERS.join(", ")}, got ${JSON.stringify(b.issue_tracker)}`,
    );
  if (!Number.isInteger(b.round_cap) || b.round_cap < 1)
    throw new Error(`round_cap must be a whole number of at least 1, got ${JSON.stringify(b.round_cap)}`);
  // Throws on an unknown name; an empty list would make every round empty.
  if (reviewersNamed(b.reviewers).length === 0)
    throw new Error("reviewers must name at least one reviewer");
  out.reviewers = [...b.reviewers];
  firstRoundOnlySet(b.first_round_only); // throws on an unknown name or a non-list
  out.first_round_only = [...b.first_round_only];
  if (!Number.isInteger(b.defer_nits_from_round) || b.defer_nits_from_round < 1)
    throw new Error(
      `defer_nits_from_round must be a whole number of at least 1, got ${JSON.stringify(b.defer_nits_from_round)}`,
    );
  return out;
}

/**
 * The consumer root: the git top level of the working directory, or, when that
 * has no resolved.json and is itself a submodule (an agent working inside
 * skill-solidly/packages/heyhoomin-skills), the superproject.
 */
export function findRoot(cwd = process.cwd()) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  let top;
  try {
    top = git("rev-parse", "--show-toplevel");
  } catch {
    return cwd;
  }
  if (existsSync(join(top, RESOLVED_PATH))) return top;
  try {
    const sup = git("rev-parse", "--show-superproject-working-tree");
    if (sup && existsSync(join(sup, RESOLVED_PATH))) return sup;
  } catch {
    // not a submodule
  }
  return top;
}

/**
 * The parsed resolved.json, or null when there is none. $SKILL_SOLIDLY_RESOLVED
 * names another file (tests, or a consumer that keeps it elsewhere).
 */
export function readResolved({ root = findRoot(), env = process.env } = {}) {
  const file = env.SKILL_SOLIDLY_RESOLVED || join(root, RESOLVED_PATH);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`can't read ${file}: ${err.message}`);
  }
}

export function loadConfig(opts) {
  return configFrom(readResolved(opts));
}
