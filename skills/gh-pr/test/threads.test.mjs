// threads.mjs runs the real `gh` through gh.mjs. These tests put a fake `gh`
// first on PATH: it logs each call's arguments and answers from a queue, in
// order, so no test reaches the network and every call is checked.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { listThreads, resolveThread, threadsApi } from "../lib/threads.mjs";

const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.FAKE_GH_DIR;
fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify(process.argv.slice(2)) + "\\n");
const queue = JSON.parse(fs.readFileSync(path.join(dir, "queue.json"), "utf8"));
const next = queue.shift();
fs.writeFileSync(path.join(dir, "queue.json"), JSON.stringify(queue));
if (!next) { process.stderr.write("fake gh: no reply queued\\n"); process.exit(99); }
if (next.exit) { process.stderr.write(next.stderr || "fake gh: failed\\n"); process.exit(next.exit); }
process.stdout.write(typeof next.json === "string" ? next.json : JSON.stringify(next.json));
`;

let dir;
let saved;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gh-pr-threads-"));
  writeFileSync(join(dir, "gh"), FAKE_GH);
  chmodSync(join(dir, "gh"), 0o755);
  reply();
  saved = { PATH: process.env.PATH, FAKE_GH_DIR: process.env.FAKE_GH_DIR, API: process.env.GH_PR_THREADS_API };
  process.env.PATH = `${dir}${delimiter}${process.env.PATH}`;
  process.env.FAKE_GH_DIR = dir;
  delete process.env.GH_PR_THREADS_API;
});

afterEach(() => {
  for (const [key, name] of [["PATH", "PATH"], ["FAKE_GH_DIR", "FAKE_GH_DIR"], ["API", "GH_PR_THREADS_API"]]) {
    if (saved[key] === undefined) delete process.env[name];
    else process.env[name] = saved[key];
  }
  rmSync(dir, { recursive: true, force: true });
});

/** Queue the fake gh's replies, in call order: { json } or { exit }. */
function reply(...replies) {
  writeFileSync(join(dir, "queue.json"), JSON.stringify(replies));
}

/** Every call's arguments after `gh`, in order (gh.mjs prepends `api`). */
function calls() {
  const file = join(dir, "calls.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

/** The value of `-f name=...` / `-F name=...` in a call, or undefined. */
function field(args, name) {
  const at = args.findIndex((a, i) => i > 0 && (args[i - 1] === "-f" || args[i - 1] === "-F") && a.startsWith(`${name}=`));
  return at === -1 ? undefined : args[at].slice(name.length + 1);
}

const slug = { owner: "octo-org", repo: "example-repo" };

const page = (nodes, endCursor = null) => ({
  json: {
    data: {
      repository: {
        pullRequest: { reviewThreads: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } },
      },
    },
  },
});

const node = (id, commentIds, { isResolved = false, isOutdated = false } = {}) => ({
  id,
  isResolved,
  isOutdated,
  comments: { nodes: commentIds.map((databaseId) => ({ databaseId })) },
});

test("threadsApi: GH_PR_THREADS_API forces graphql or ccr without calling gh", () => {
  process.env.GH_PR_THREADS_API = "graphql";
  assert.equal(threadsApi(), "graphql");
  process.env.GH_PR_THREADS_API = "ccr";
  assert.equal(threadsApi(), "ccr");
  assert.deepEqual(calls(), []);
});

test("threadsApi: graphql when a probe query succeeds", () => {
  reply({ json: { data: { viewer: { login: "someone" } } } });
  assert.equal(threadsApi(), "graphql");
  assert.deepEqual(calls(), [["api", "graphql", "-f", "query={viewer{login}}"]]);
});

test("threadsApi: ccr when the probe query is refused", () => {
  reply({ exit: 1, stderr: "GraphQL is not allowed\n" });
  assert.equal(threadsApi(), "ccr");
  assert.equal(calls().length, 1);
});

test("threadsApi: any other GH_PR_THREADS_API value falls back to detection", () => {
  process.env.GH_PR_THREADS_API = "rest";
  reply({ exit: 1 });
  assert.equal(threadsApi(), "ccr");
  assert.equal(calls().length, 1);
});

test("listThreads ccr: reads the ccr route and shapes each thread", () => {
  reply({
    json: [
      { resolved: false, outdated: true, comment_ids: [11, 12], path: "a.mjs" },
      { resolved: true, outdated: false, comment_ids: [13] },
    ],
  });
  assert.deepEqual(listThreads(slug, 7, "ccr"), [
    { id: null, resolved: false, outdated: true, commentIds: [11, 12] },
    { id: null, resolved: true, outdated: false, commentIds: [13] },
  ]);
  assert.deepEqual(calls(), [["api", "repos/octo-org/example-repo/pulls/7/ccr/review_threads"]]);
});

test("listThreads graphql: follows every page and shapes each thread", () => {
  reply(
    page([node("T1", [1, 2], { isOutdated: true }), node("T2", [3], { isResolved: true })], "CUR1"),
    page([node("T3", [])], "CUR2"),
    page([node("T4", [4])]),
  );
  assert.deepEqual(listThreads(slug, 42, "graphql"), [
    { id: "T1", resolved: false, outdated: true, commentIds: [1, 2] },
    { id: "T2", resolved: true, outdated: false, commentIds: [3] },
    { id: "T3", resolved: false, outdated: false, commentIds: [] },
    { id: "T4", resolved: false, outdated: false, commentIds: [4] },
  ]);
  const made = calls();
  assert.equal(made.length, 3);
  for (const args of made) {
    assert.equal(args[1], "graphql");
    assert.match(field(args, "query"), /reviewThreads\(first:100, after:\$after\)/);
    assert.equal(field(args, "owner"), "octo-org");
    assert.equal(field(args, "repo"), "example-repo");
    // -F, so gh sends the PR number as an Int, as the query declares it.
    assert.equal(args[args.indexOf("pr=42") - 1], "-F");
  }
  assert.deepEqual(made.map((args) => field(args, "after")), [undefined, "CUR1", "CUR2"]);
});

test("listThreads: without an api argument, detects one first", () => {
  reply({ exit: 1 }, { json: [{ resolved: false, outdated: false, comment_ids: [5] }] });
  assert.deepEqual(listThreads(slug, 3), [{ id: null, resolved: false, outdated: false, commentIds: [5] }]);
  assert.deepEqual(calls().map((args) => args[1]), ["graphql", "repos/octo-org/example-repo/pulls/3/ccr/review_threads"]);
});

test("listThreads: a gh failure is thrown, not swallowed", () => {
  reply({ exit: 1, stderr: "HTTP 404\n" });
  assert.throws(() => listThreads(slug, 7, "ccr"));
  reply(page([node("T1", [1])], "CUR1"), { exit: 1, stderr: "HTTP 502\n" });
  assert.throws(() => listThreads(slug, 7, "graphql"));
});

test("resolveThread ccr: posts to the comment's resolve route", () => {
  reply({ json: {} });
  assert.deepEqual(resolveThread(slug, 9, 1234, "ccr"), { resolved: true, commentId: 1234 });
  assert.deepEqual(calls(), [["api", "-X", "POST", "repos/octo-org/example-repo/pulls/9/ccr/comments/1234/resolve"]]);
});

test("resolveThread graphql: finds the thread holding the comment and resolves it by id", () => {
  reply(
    page([node("T1", [1, 2])], "CUR1"),
    page([node("T2", [3, 4])]),
    { json: { data: { resolveReviewThread: { thread: { isResolved: true } } } } },
  );
  assert.deepEqual(resolveThread(slug, 9, 4, "graphql"), { resolved: true, commentId: 4, threadId: "T2" });
  const made = calls();
  assert.equal(made.length, 3);
  const mutation = made[2];
  assert.match(field(mutation, "query"), /^mutation\(\$id:ID!\)\{ resolveReviewThread\(input:\{threadId:\$id\}\)/);
  assert.equal(field(mutation, "id"), "T2");
});

test("resolveThread graphql: a comment in no thread throws and resolves nothing", () => {
  reply(page([node("T1", [1, 2])]));
  assert.throws(() => resolveThread(slug, 9, 99, "graphql"), /no review thread contains comment 99/);
  assert.equal(calls().length, 1);
});
