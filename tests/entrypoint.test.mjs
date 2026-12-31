import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// 004 T012: the container entrypoint stops before start-up on bad settings.
const entrypoint = new URL("../scripts/docker-entrypoint.mjs", import.meta.url);
const run = (env) =>
  spawnSync(process.execPath, [entrypoint.pathname, "--check"], {
    env: { PATH: process.env.PATH, ...env },
    encoding: "utf8",
  });

test("missing Supabase settings stop the image with exit 64", () => {
  const result = run({});
  assert.equal(result.status, 64);
  assert.match(result.stderr, /SUPABASE_URL: required/);
  assert.match(result.stderr, /SUPABASE_PUBLISHABLE_KEY: required/);
});

test("a secret key is refused without printing it", () => {
  const secret = "sb_secret_never_print_this_value";
  const result = run({
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_PUBLISHABLE_KEY: secret,
  });
  assert.equal(result.status, 64);
  assert.ok(!result.stderr.includes(secret));
  assert.ok(!result.stdout.includes(secret));
});

test("valid local settings pass the check", () => {
  const result = run({
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local",
  });
  assert.equal(result.status, 0, result.stderr);
});
