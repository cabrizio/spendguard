import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

const local = JSON.parse(
  execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" }),
);
assert.equal(local.API_URL, "http://127.0.0.1:54321");
assert.ok(local.PUBLISHABLE_KEY?.startsWith("sb_publishable_"));
export function localClient() {
  return createClient(local.API_URL, local.PUBLISHABLE_KEY, {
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
      options: { emailRedirectTo: "http://127.0.0.1:3000/auth/callback" },
    }),
  );
  const mail = "http://127.0.0.1:54324/api/v1";
  for (let i = 0; i < 40; i++) {
    const inbox = await (
      await fetch(`${mail}/search?query=to:${email}`)
    ).json();
    const message = inbox.messages[0];
    if (!message) {
      await delay(250);
      continue;
    }
    const { HTML } = await (
      await fetch(`${mail}/message/${message.ID}`)
    ).json();
    const link = new URL(
      HTML.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"),
    );
    assert.equal(link.origin, local.API_URL);
    const verification = await fetch(link, { redirect: "manual" });
    const code = new URL(verification.headers.get("location")).searchParams.get(
      "code",
    );
    assert.ok(code);
    checked(await client.auth.exchangeCodeForSession(code));
    return;
  }
  throw new Error("Local sign-in email did not arrive");
}
