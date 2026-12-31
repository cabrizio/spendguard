import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LOCAL_SUPABASE_URL,
  appOrigin,
  checkSettings,
  isLocalSupabase,
  publishableKey,
  supabaseUrl,
} from "../src/lib/env.ts";
import {
  expectedOrigin,
  isSameOrigin,
  secureCookies,
} from "../src/lib/origin.ts";

// 004 contracts/runtime.md#settings. Synthetic values only.
const key = "sb_publishable_test_0123456789";
const hosted = {
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: key,
  APP_ORIGIN: "https://spendguard.example",
  MAIL_FROM: "SpendGuard <noreply@spendguard.example>",
  RESEND_API_KEY: "re_test_0123456789",
  STEP_UP_SECRET: "0123456789abcdef0123456789abcdef",
};
const local = {
  SUPABASE_URL: LOCAL_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: key,
};
const names = (problems) => problems.map((p) => p.split(":")[0]);
const without = (env, name) => {
  const copy = { ...env };
  delete copy[name];
  return copy;
};

test("a complete hosted configuration passes", () => {
  const { settings, problems } = checkSettings(hosted);
  assert.deepEqual(problems, []);
  assert.equal(settings.mode, "hosted");
  assert.equal(settings.signupMode, "open");
  assert.equal(settings.port, 3000);
});

test("local and demo configurations need no hosted settings", () => {
  assert.deepEqual(checkSettings(local).problems, []);
  assert.equal(checkSettings(local).settings.mode, "local");
  const demo = checkSettings({});
  assert.deepEqual(demo.problems, []);
  assert.equal(demo.settings.mode, "demo");
  // Blank lines copied from .env.example count as unset.
  const blanks = checkSettings({ SUPABASE_URL: "", APP_ORIGIN: " " });
  assert.equal(blanks.settings.mode, "demo");
  assert.deepEqual(blanks.problems, []);
});

test("the image requires Supabase settings", () => {
  const { problems } = checkSettings({}, { requireSupabase: true });
  assert.deepEqual(names(problems), [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
  ]);
});

test("each missing hosted setting is named", () => {
  for (const name of [
    "SUPABASE_PUBLISHABLE_KEY",
    "APP_ORIGIN",
    "RESEND_API_KEY",
    "STEP_UP_SECRET",
  ]) {
    assert.deepEqual(names(checkSettings(without(hosted, name)).problems), [
      name,
    ]);
  }
  assert.deepEqual(
    names(checkSettings(without(hosted, "MAIL_FROM")).problems),
    ["MAIL_FROM"],
  );
  // INVITATION_FROM remains a fallback sender, as in src/lib/mail.ts.
  const legacy = {
    ...without(hosted, "MAIL_FROM"),
    INVITATION_FROM: "a@b.example",
  };
  assert.deepEqual(checkSettings(legacy).problems, []);
});

test("malformed settings are rejected", () => {
  const cases = {
    SUPABASE_URL: [
      "http://abcdefghijklmnop.supabase.co",
      "https://abcdefghijklmnop.supabase.co/rest/v1",
      "abcdefghijklmnop.supabase.co",
    ],
    SUPABASE_PUBLISHABLE_KEY: [
      "anon",
      "sb_secret_0123456789",
      "sb_publishable_ x",
    ],
    APP_ORIGIN: [
      "http://spendguard.example",
      "https://spendguard.example/",
      "https://spendguard.example/app",
      "spendguard.example",
    ],
    MAIL_FROM: ["SpendGuard", "Name <not-an-address>"],
    RESEND_API_KEY: ["sk_live_123"],
    STEP_UP_SECRET: ["short"],
    SIGNUP_MODE: ["closed", "Approved"],
    PORT: ["0", "65536", "3000abc", "-1"],
  };
  for (const [name, values] of Object.entries(cases)) {
    for (const value of values) {
      const { problems } = checkSettings({ ...hosted, [name]: value });
      assert.deepEqual(names(problems), [name], `${name}=${value}`);
    }
  }
});

test("messages name the setting but never its value", () => {
  const secret = "sb_secret_do_not_print_me";
  const { problems } = checkSettings({
    ...hosted,
    SUPABASE_PUBLISHABLE_KEY: secret,
    STEP_UP_SECRET: "tiny-value",
    RESEND_API_KEY: "xx_do_not_print_me",
  });
  assert.equal(problems.length, 3);
  for (const problem of problems) {
    assert.match(problem, /^[A-Z_]+: /);
    for (const value of [secret, "tiny-value", "xx_do_not_print_me"])
      assert.ok(!problem.includes(value), problem);
  }
});

test("renamed browser variables are reported", () => {
  const { problems } = checkSettings({
    NEXT_PUBLIC_SUPABASE_URL: LOCAL_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  });
  assert.deepEqual(names(problems), [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  ]);
  assert.match(problems[0], /renamed to SUPABASE_URL/);
});

test("signup mode and port", () => {
  const approved = checkSettings({
    ...hosted,
    SIGNUP_MODE: "approved",
    PORT: "8080",
  });
  assert.deepEqual(approved.problems, []);
  assert.equal(approved.settings.signupMode, "approved");
  assert.equal(approved.settings.port, 8080);
});

test("local mode accepts an HTTP origin for proxy tests", () => {
  const { problems } = checkSettings({
    ...local,
    APP_ORIGIN: "http://localhost:8080",
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(
    names(checkSettings({ ...local, STEP_UP_SECRET: "short" }).problems),
    ["STEP_UP_SECRET"],
  );
});

function withEnv(env, run) {
  const names = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "APP_ORIGIN"];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) delete process.env[n];
  Object.assign(process.env, env);
  try {
    run();
  } finally {
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  }
}

function request(url, headers = {}) {
  const parsed = new URL(url);
  const all = new Headers({ host: parsed.host, ...headers });
  return { nextUrl: parsed, headers: all };
}

test("readers use the server-only names at call time", () => {
  withEnv(local, () => {
    assert.equal(supabaseUrl(), LOCAL_SUPABASE_URL);
    assert.equal(publishableKey(), key);
    assert.equal(isLocalSupabase(), true);
    assert.equal(appOrigin(), undefined);
  });
  withEnv(hosted, () => {
    assert.equal(isLocalSupabase(), false);
    assert.equal(appOrigin(), "https://spendguard.example");
  });
});

test("APP_ORIGIN is trusted behind a TLS-terminating proxy", () => {
  // The container sees plain HTTP. The browser sent the public HTTPS origin.
  const behindProxy = request("http://spendguard.example/auth/session", {
    origin: "https://spendguard.example",
  });
  withEnv(hosted, () => {
    assert.equal(expectedOrigin(behindProxy), "https://spendguard.example");
    assert.equal(isSameOrigin(behindProxy), true);
    assert.equal(secureCookies(behindProxy), true);
    const foreign = request("http://spendguard.example/auth/session", {
      origin: "https://evil.example",
    });
    assert.equal(isSameOrigin(foreign), false);
    const missing = request("http://spendguard.example/auth/session");
    assert.equal(isSameOrigin(missing), false);
  });
});

test("without APP_ORIGIN the request origin is used, as before", () => {
  withEnv(local, () => {
    const same = request("http://127.0.0.1:3000/auth/session", {
      origin: "http://127.0.0.1:3000",
    });
    assert.equal(isSameOrigin(same), true);
    assert.equal(secureCookies(same), false);
    const other = request("http://127.0.0.1:3000/auth/session", {
      origin: "http://localhost:3000",
    });
    assert.equal(isSameOrigin(other), false);
    const noHost = {
      nextUrl: new URL("http://127.0.0.1:3000/x"),
      headers: new Headers({ origin: "http://null" }),
    };
    assert.equal(isSameOrigin(noHost), false);
  });
});
