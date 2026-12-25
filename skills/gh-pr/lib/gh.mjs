// The GitHub API through the `gh` CLI (`gh api`), so it uses whatever auth
// the agent's gh has. Every call is synchronous and throws on failure.
import { execFileSync } from "node:child_process";
import { parseRepo } from "./repo.mjs";

export { parseRepo };

/** Run `gh api <args>`, optionally with stdin; returns stdout. */
export function gh(args, input) {
  return execFileSync("gh", ["api", ...args], {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

export const getJson = (path) => JSON.parse(gh([path]));
export const sendJson = (method, path, body) =>
  JSON.parse(gh(["-X", method, path, "--input", "-"], JSON.stringify(body)));

/**
 * Every page of a list endpoint (gh's --paginate can stop after one page).
 * `unwrap` picks the list out of endpoints that wrap each page in an object.
 */
export function getAll(path, unwrap = (page) => page) {
  const out = [];
  for (let page = 1; ; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = unwrap(getJson(`${path}${sep}per_page=100&page=${page}`));
    out.push(...batch);
    if (batch.length < 100) return out;
  }
}

/** Every check run on a commit; that endpoint wraps its page in { check_runs }. */
export function checkRunsFor({ owner, repo }, sha) {
  return getAll(`repos/${owner}/${repo}/commits/${sha}/check-runs`, (p) => p.check_runs);
}

/** The latest commit status per context (some deploy-preview integrations report this way). */
export function statusesFor({ owner, repo }, sha) {
  return getAll(`repos/${owner}/${repo}/commits/${sha}/status`, (p) => p.statuses);
}

/** The repo to act on: an explicit owner/name, else $GH_REPO, else the `origin` remote. */
export function repoSlug(explicit) {
  if (explicit) return parseRepo(`/${explicit}`);
  if (process.env.GH_REPO) return parseRepo(`/${process.env.GH_REPO}`);
  return parseRepo(execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }));
}
