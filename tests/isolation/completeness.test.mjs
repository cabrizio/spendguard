import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { testDatabase } from "../database.mjs";
import * as manifest from "./entry-points.mjs";

// 003 T007: the manifest must match the code and the database exactly, so a
// new entry point cannot ship without its denial checks.
const root = new URL("../../", import.meta.url);

async function files(dir, match) {
  const out = [];
  for (const entry of await readdir(new URL(dir, root), {
    withFileTypes: true,
    recursive: true,
  })) {
    if (!entry.isFile() || !match(entry.name)) continue;
    const full = `${entry.parentPath.replace(/\/$/, "")}/${entry.name}`;
    out.push(full.slice(new URL(root).pathname.length));
  }
  return out.sort();
}

const differences = (actual, listed) => ({
  missingFromManifest: actual.filter((x) => !listed.includes(x)),
  noLongerExists: listed.filter((x) => !actual.includes(x)),
});
const none = { missingFromManifest: [], noLongerExists: [] };

test("every route handler and method is in the manifest", async () => {
  const found = [];
  for (const file of await files("src/app/", (n) => n === "route.ts")) {
    const source = await readFile(new URL(file, root), "utf8");
    const methods = new Set();
    const verbs = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS";
    for (const [, m] of source.matchAll(
      new RegExp(
        `export\\s+(?:async\\s+)?(?:function|const|let)\\s+(${verbs})\\b`,
        "g",
      ),
    ))
      methods.add(m);
    for (const [, list] of source.matchAll(/export\s*\{([^}]*)\}/g))
      for (const [, m] of list.matchAll(
        new RegExp(`\\b(?:\\w+\\s+as\\s+)?(${verbs})\\b`, "g"),
      ))
        methods.add(m);
    for (const m of methods) found.push(`${file} ${m}`);
  }
  const listed = Object.entries(manifest.routes).flatMap(([file, r]) =>
    r.methods.map((m) => `${file} ${m}`),
  );
  assert.deepEqual(differences(found.sort(), listed.sort()), none);
  for (const [file, route] of Object.entries(manifest.routes))
    assert.ok(route.public || typeof route.body === "function", file);
});

test("every server action is in the manifest", async () => {
  const found = [];
  for (const file of await files("src/", (n) => /\.tsx?$/.test(n))) {
    const source = await readFile(new URL(file, root), "utf8");
    if (!/^\s*["']use server["']/.test(source)) continue;
    for (const [, name] of source.matchAll(
      /export\s+async\s+function\s+(\w+)/g,
    ))
      found.push(`${file} ${name}`);
  }
  const listed = Object.entries(manifest.serverActions).flatMap(([file, a]) =>
    a.exports.map((name) => `${file} ${name}`),
  );
  assert.deepEqual(differences(found.sort(), listed.sort()), none);
});

test("every page is either a protected entry or declared public", async () => {
  const found = await files("src/app/", (n) => n === "page.tsx");
  const listed = [
    ...Object.keys(manifest.pages),
    ...Object.keys(manifest.publicPages),
  ].sort();
  assert.deepEqual(differences(found, listed), none);
});

test("request kinds match the guard and every entry uses a known kind", async () => {
  const guard = await readFile(
    new URL("src/lib/security/request-kinds.ts", root),
    "utf8",
  );
  const declared = [...guard.matchAll(/"([a-z][a-z0-9./_-]*)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(declared.sort(), [...manifest.requestKinds].sort());
  const used = [
    ...Object.values(manifest.routes).map((r) => r.kind),
    ...Object.values(manifest.serverActions).map((a) => a.kind),
    ...Object.values(manifest.pages),
  ].filter(Boolean);
  for (const kind of used) assert.ok(declared.includes(kind), kind);
});

test("every function and table granted to authenticated is in the manifest", async (t) => {
  const db = await testDatabase(t);
  const functions = (
    await db.query(`
      select n.nspname || '.' || p.proname || '(' ||
             pg_get_function_identity_arguments(p.oid) || ')' as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname not in ('pg_catalog', 'information_schema', 'auth')
        and has_function_privilege('authenticated', p.oid, 'execute')`)
  ).rows.map((r) => r.sig);
  assert.deepEqual(
    differences(functions.sort(), Object.keys(manifest.functions).sort()),
    none,
  );

  const grants = (
    await db.query(`
      select n.nspname || '.' || c.relname as rel,
        array_remove(array[
          case when has_table_privilege('authenticated', c.oid, 'select') then 'select' end,
          case when has_table_privilege('authenticated', c.oid, 'insert')
                 or has_any_column_privilege('authenticated', c.oid, 'insert') then 'insert' end,
          case when has_table_privilege('authenticated', c.oid, 'update')
                 or has_any_column_privilege('authenticated', c.oid, 'update') then 'update' end,
          case when has_table_privilege('authenticated', c.oid, 'delete') then 'delete' end
        ], null) as privileges
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'v', 'm', 'p')
        and n.nspname not in ('pg_catalog', 'information_schema', 'auth')
        and (has_table_privilege('authenticated', c.oid, 'select,insert,update,delete')
          or has_any_column_privilege('authenticated', c.oid, 'select,insert,update'))`)
  ).rows;
  assert.deepEqual(
    differences(
      grants.map((g) => g.rel).sort(),
      Object.keys(manifest.tables).sort(),
    ),
    none,
  );
  for (const { rel, privileges } of grants) {
    const entry = manifest.tables[rel];
    if (entry.exempt) continue;
    for (const privilege of privileges)
      assert.equal(typeof entry[privilege], "function", `${rel} ${privilege}`);
  }
  for (const [sig, entry] of Object.entries(manifest.functions))
    assert.ok(entry.exempt || typeof entry.args === "function", sig);
});
