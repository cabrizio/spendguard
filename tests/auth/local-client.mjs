import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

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
  checked(
    await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: callback },
    }),
  );
  const mail = `${mailpit}/api/v1`;
  for (let i = 0; i < 40; i++) {
    const inbox = await (
      await fetch(`${mail}/search?query=to:${email}`, { redirect: "error" })
    ).json();
    const message = inbox.messages[0];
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
