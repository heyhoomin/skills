import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRepo } from "../lib/repo.mjs";

test("parseRepo reads https, ssh and proxy remotes", () => {
  assert.deepEqual(parseRepo("https://github.com/octo-org/example-repo.git"), { owner: "octo-org", repo: "example-repo" });
  assert.deepEqual(parseRepo("git@github.com:octo-org/example-repo.git\n"), { owner: "octo-org", repo: "example-repo" });
  assert.deepEqual(parseRepo("http://proxy@127.0.0.1:1234/git/octo-org/example-repo"), { owner: "octo-org", repo: "example-repo" });
  assert.throws(() => parseRepo("nonsense"), /can't read owner\/repo/);
});
