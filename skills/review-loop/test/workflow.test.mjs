// The Claude reviewer job is a template that skill-solidly vendors into the
// consumer repo. These tests keep it a template that runs only from the
// consumer's own repo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(pkg, path), "utf8");
const template = read("workflows/claude-review.yml");

test("the manifest declares the vendored workflow", () => {
  assert.match(read("skill-solidly.yml"), /^workflows:.*\n  claude-review: workflows\/claude-review\.yml$/m);
});

test("the job uses no action from another repo but GitHub's own and claude-code-action", () => {
  const uses = [...template.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  assert.ok(uses.length > 0);
  for (const u of uses) assert.match(u, /^(actions\/[\w-]+|anthropics\/claude-code-action)@/, `unexpected uses: ${u}`);
});

test("every placeholder is one skill-solidly knows, naming this repo's packages", () => {
  const placeholders = [...template.matchAll(/\{\{skill-solidly ([^{}]*)\}\}/g)].map((m) => m[1].trim());
  assert.deepEqual(placeholders.sort(), [
    "binding review-loop claude_reviewer",
    "binding? review-find code_review",
    "binding? reviewer-claude finder",
    "checkouts",
    "path review-loop",
  ]);
  // Only placeholders: nothing else that looks like one but isn't.
  assert.equal(template.match(/\{\{\s*skill-solidly/g).length, placeholders.length);
});

test("the consumer's caller runs the vendored copy from its own repo", () => {
  const caller = read("templates/consumer-claude-review.yml");
  assert.match(caller, /^\s+uses: \.\/\.github\/workflows\/review-loop-claude-review\.yml\b/m);
  assert.match(caller, /review-loop:claude-review: \.github\/workflows\/review-loop-claude-review\.yml/);
  assert.doesNotMatch(caller, /uses: heyhoomin\//);
});

test("the reviewer gets git only through the helper's checked command", () => {
  const allowed = template.match(/allowed="([^"]*)"/)[1];
  // The subagent tool under both of its names (see the workflow's comment).
  assert.equal(allowed, "Read,Glob,Grep,Agent,Task");
  // Read commands only: the model posts nothing (see the next test).
  assert.match(template, /for cmd in git info state collect; do/);
  // Raw `git -C pr log|show|diff` would accept --output=<file>.
  assert.doesNotMatch(template, /Bash\(git /);
  assert.doesNotMatch(read("../reviewer-claude/SKILL.md"), /git -C pr/);
});

test("the reviewer has no write command; a trusted step posts its review", () => {
  const loop = template.match(/for cmd in ([^;]*); do/)[1].split(/\s+/);
  for (const write of ["claude-review", "claude-reply", "claude-post", "reply", "resolve", "summary", "trigger"])
    assert.ok(!loop.includes(write), `${write} is on the reviewer's allow-list`);
  const step = template.slice(template.indexOf("- name: Post the reviewer's review"));
  assert.match(step, /pr-review\.mjs" claude-post /);
  assert.match(step, /--execution-file/);
  // A refused reply doesn't fail the post, but it shows on the run.
  assert.match(step, /::warning::reply to comment/);
  // Before the guard, so a failed post still ends in a failed result.
  assert.ok(template.indexOf("- name: Post the reviewer's review") < template.indexOf("- name: Post a failed result"));
});

test("the reviewer runs in dontAsk mode, with edits and secret-bearing reads denied", () => {
  // The action defaults to auto mode, where calls no allow rule covers can
  // still run; dontAsk makes the allow-list a limit.
  assert.match(template, /^\s+--permission-mode dontAsk$/m);
  assert.match(template, /^\s+--disallowedTools "\$\{\{ steps\.args\.outputs\.denied \}\}"$/m);
  const denied = template.match(/echo "denied=([^"]*)"/)[1].split(",");
  for (const rule of ["Edit", "Write", "NotebookEdit", "Read(./.git/**)", "Read(./pr/.git/**)", "Read(//proc/**)"]) {
    assert.ok(denied.includes(rule), `missing deny rule ${rule}`);
  }
  assert.doesNotMatch(template, /--permission-mode (auto|acceptEdits|bypassPermissions)/);
  assert.doesNotMatch(template, /dangerously-skip-permissions/);
});

test("the reviewer job never holds a push-capable token", () => {
  // Whatever the reviewer can read it may post, so only the run's own
  // contents: read token is on the runner, never the Claude App's.
  assert.match(template, /^\s+github_token: \$\{\{ github\.token \}\}$/m);
  assert.doesNotMatch(template, /id-token: write/);
});
