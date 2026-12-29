import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

export async function testDatabase(t) {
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
  const root = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(root))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    await db.exec(await readFile(new URL(file, root), "utf8"));
  }

  return db;
}
