// 004 T012 / contracts/runtime.md#settings. Validate every setting before the
// server starts, using the same rules as the app (src/lib/env.ts, loaded with
// Node's built-in type stripping). Print the setting's name, never its value.
// `--check` validates and exits without starting the server.
import { checkSettings } from "../src/lib/env.ts";

const { problems } = checkSettings(process.env, { requireSupabase: true });
if (problems.length) {
  for (const problem of problems)
    console.error("SpendGuard setting " + problem);
  console.error("SpendGuard did not start. See docs/self-hosting.md.");
  process.exit(64);
}
if (process.argv.includes("--check")) process.exit(0);

process.env.HOSTNAME ||= "0.0.0.0";
// Next's standalone output sits next to this folder in the image.
await import(new URL("../server.js", import.meta.url).href);
