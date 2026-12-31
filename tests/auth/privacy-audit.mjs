import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

// 003 T052: after a full `npm run test:live`, scan everything 003 writes for
// financial details or secrets. Local stack only. Prints counts, never values.
const psql = (sql) =>
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_spendguard",
      "psql",
      "-XqAt",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-c",
      sql,
    ],
    { encoding: "utf8" },
  );
const forbidden = [
  [/\$\s?\d/, "dollar amount"],
  [/\b\d+\s?cents?\b|amount_?cents|"cents"/i, "cent amount"],
  [/https?:\/\//i, "link"],
  [/\/invitations\/join#|[0-9a-f]{64}/i, "invitation token"],
  [/\bcode\b[^\n]{0,20}\b\d{6}\b/i, "step-up code"],
  [/payee|Market|Flights/i, "payee"],
];
function scan(label, text) {
  for (const [pattern, kind] of forbidden)
    assert.ok(!pattern.test(text), `${label} contains a ${kind}`);
  console.log(
    `${label}: ${text.split("\n").filter(Boolean).length} rows checked`,
  );
}

scan(
  "access activity",
  psql("select row_to_json(e) from private.access_events e"),
);
scan("mail outbox params", psql("select params from private.mail_outbox"));
scan(
  "security denials",
  psql("select row_to_json(d) from private.security_denials d"),
);
scan(
  "invitation failures",
  psql("select row_to_json(f) from private.invitation_failures f"),
);

// Every security email except the step-up code and invitation, which carry
// exactly one code or one link by design (contracts/access.md "Emails"), and
// Supabase Auth's own sign-in and confirmation emails.
const messages = JSON.parse(
  execFileSync(
    "curl",
    ["-s", "http://127.0.0.1:54324/api/v1/messages?limit=500"],
    { encoding: "utf8" },
  ),
).messages.filter(
  (m) =>
    !/confirmation code|household invitation|sign[- ]in|Confirm/i.test(
      m.Subject,
    ),
);
for (const m of messages) {
  const full = JSON.parse(
    execFileSync(
      "curl",
      ["-s", `http://127.0.0.1:54324/api/v1/message/${m.ID}`],
      { encoding: "utf8" },
    ),
  );
  scan(`email "${m.Subject.slice(0, 40)}"`, full.Text);
}

// Server logs captured by `npm run dev:local > .next/dev.log` when present,
// or at the path in PRIVACY_LOG.
const log = await readFile(
  process.env.PRIVACY_LOG ?? ".next/dev.log",
  "utf8",
).catch(() => null);
// Next's startup banner prints the app's own local address. Nothing else may
// contain a link.
if (log)
  scan(
    "server log",
    log.replace(/^\s*- (Local|Network):\s+https?:\/\/\S+$/gm, ""),
  );
else
  console.log(
    "server log: not captured, skipped (redirect dev:local output to .next/dev.log)",
  );
