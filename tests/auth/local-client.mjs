import { createServerClient } from "@supabase/ssr";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { localStepUpKey } from "../../scripts/local-step-up.mjs";

const api = "http://127.0.0.1:54321";
const mailpit = "http://127.0.0.1:54324";
const callback = "http://127.0.0.1:3000/auth/callback";

export function localPublishableKey(status) {
  if (
    status?.API_URL !== api ||
    status.MAILPIT_URL !== mailpit ||
    typeof status.PUBLISHABLE_KEY !== "string" ||
    !/^sb_publishable_[\w-]+$/.test(status.PUBLISHABLE_KEY)
  ) {
    throw new Error("Expected local Supabase, Mailpit and a publishable key");
  }
  return status.PUBLISHABLE_KEY;
}

function readLocalKey() {
  let status;
  try {
    status = JSON.parse(
      execFileSync("supabase", ["status", "-o", "json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch {
    // CLI output may contain credentials, even when status fails.
    throw new Error(
      "Cannot read local Supabase status. Start the local stack.",
    );
  }
  return localPublishableKey(status);
}

let key;
export function localClient() {
  key ??= readLocalKey();
  return createClient(api, key, {
    global: {
      fetch: (url, options) => fetch(url, { ...options, redirect: "error" }),
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "pkce",
    },
  });
}
export function checked({ data, error }) {
  if (error) throw new Error(`Local Supabase request failed (${error.code})`);
  return data;
}

export async function signIn(client, email) {
  const mail = `${mailpit}/api/v1`;
  const search = async () =>
    (
      await (
        await fetch(`${mail}/search?query=to:${email}`, { redirect: "error" })
      ).json()
    ).messages;
  // A repeat sign-in (another device) must not reuse an earlier, spent link.
  const seen = new Set((await search()).map((m) => m.ID));
  checked(
    await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: callback },
    }),
  );
  for (let i = 0; i < 40; i++) {
    const message = (await search()).find((m) => !seen.has(m.ID));
    if (!message) {
      await delay(250);
      continue;
    }
    const { HTML } = await (
      await fetch(`${mail}/message/${message.ID}`, { redirect: "error" })
    ).json();
    // URL.parse avoids including a malformed link or authorization code in errors.
    const href = HTML.match(/href="([^"]+)"/)?.[1];
    const link = href && URL.parse(href.replaceAll("&amp;", "&"));
    assert.ok(
      link?.origin === api && link.pathname === "/auth/v1/verify",
      "Expected a local verification link",
    );
    const verification = await fetch(link, { redirect: "manual" });
    const location = URL.parse(verification.headers.get("location"));
    assert.ok(
      location && location.origin + location.pathname === callback,
      "Expected a local sign-in callback",
    );
    const code = location.searchParams.get("code");
    assert.ok(code, "Missing local sign-in code");
    checked(await client.auth.exchangeCodeForSession(code));
    return;
  }
  throw new Error("Local sign-in email did not arrive");
}

// 003: confirm an owner action on this session, as the emailed code would.
export async function stepUp(client) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  const digest = createHash("sha256")
    .update(localStepUpKey + salt + code)
    .digest("hex");
  checked(await client.rpc("request_step_up", { salt, digest }));
  const verified = checked(await client.rpc("verify_step_up", { code }));
  if (verified?.status !== "verified") throw new Error("Local step-up failed");
}

// Encode a live session as the app's HTTP-only Supabase cookies.
export async function cookieHeader(client) {
  const {
    data: { session },
  } = await client.auth.getSession();
  const jar = new Map();
  const server = createServerClient(api, client.supabaseKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) =>
        cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  checked(
    await server.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    }),
  );
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}
