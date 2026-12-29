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
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select current_setting('request.jwt.claim.sub', true)::uuid
    $$;
    grant usage on schema auth to authenticated;
  `);
  let next = 0;
  async function applyUntil(end) {
    while (next < end) {
      await db.exec(await readFile(new URL(files[next], root), "utf8"));
      next++;
    }
  }

  await applyUntil(cutoff);
  return { db, applyRemaining: () => applyUntil(files.length) };
}
