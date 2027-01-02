import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

export async function seedUser(db, { verified = true } = {}) {
  const id = crypto.randomUUID();
  await db.query(
    `insert into auth.users (id, email, email_confirmed_at)
     values ($1, $2, case when $3 then now() end)`,
    [id, `${id}@example.test`, verified],
  );
  return id;
}

// Local-only key shared by the test double and step-up helpers.
export const stepUpKey = "test-step-up-key";

// Give a user's session a fresh 10-minute step-up grant, as if they had
// entered the emailed code (003 FR-017).
export async function grantStepUp(db, user, session = user) {
  await db.query(
    "insert into private.step_up_grants(session_id,user_id,expires_at) values ($1,$2,now()+interval '10 minutes') on conflict (session_id) do update set expires_at = excluded.expires_at",
    [session, user],
  );
}

// Every seeded user starts with a session whose ID equals the user ID.
// Add further devices for the same user with this helper.
export async function seedSession(db, user) {
  const id = crypto.randomUUID();
  await db.query("insert into auth.sessions(id, user_id) values ($1, $2)", [
    id,
    user,
  ]);
  return id;
}

// Act as a user on a specific session. Omit the session for the default one.
export async function actAs(db, user, session = user, role = "authenticated") {
  await db.exec("set role " + role);
  await db.query(
    "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.session_id', $2, false)",
    [user, session],
  );
}

export async function testDatabase(t) {
  return (await stagedDatabase(t)).db;
}

// The cutoff is an inclusive migration filename. Omit it for a fresh install.
export async function stagedDatabase(t, through) {
  const root = new URL("../supabase/migrations/", import.meta.url);
  const files = (await readdir(root)).filter((f) => f.endsWith(".sql")).sort();
  const cutoff =
    through === undefined ? files.length : files.indexOf(through) + 1;
  if (!cutoff) throw new Error("Unknown migration cutoff");

  const db = new PGlite();
  t.after(() => db.close());
  // Minimal Supabase auth contract for a fresh PostgreSQL instance.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz,
      banned_until timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select current_setting('request.jwt.claim.sub', true)::uuid
    $$;
    -- Like Supabase, prefer explicit claims. Legacy tests set only the
    -- subject, so default the session to the user's seeded session.
    create table auth.sessions(id uuid primary key,
      user_id uuid not null references auth.users on delete cascade, not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb,
        jsonb_build_object('sub', current_setting('request.jwt.claim.sub', true),
          'session_id', coalesce(nullif(current_setting('request.jwt.claim.session_id', true), ''),
                                 current_setting('request.jwt.claim.sub', true))))
    $$;
    create function auth.seed_session() returns trigger language plpgsql as $$
    begin
      insert into auth.sessions(id, user_id) values (new.id, new.id);
      return null;
    end;
    $$;
    create trigger seed_session after insert on auth.users
      for each row execute function auth.seed_session();
    grant usage on schema auth to authenticated;
    -- Supabase Vault (the database secret store) holds the step-up key.
    create schema vault;
    create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
    insert into vault.decrypted_secrets values ('step_up_key', '${stepUpKey}');
  `);
  let next = 0;
  async function applyUntil(end) {
    while (next < end) {
      await db.exec(await readFile(new URL(files[next], root), "utf8"));
      next++;
    }
  }

  await applyUntil(cutoff);
  // Pass an inclusive filename to stop at a later feature's last migration.
  const applyRemaining = (until) => {
    const end = until === undefined ? files.length : files.indexOf(until) + 1;
    if (!end) throw new Error("Unknown migration cutoff");
    return applyUntil(end);
  };
  return { db, applyRemaining };
}
