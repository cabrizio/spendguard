import { readFile, readdir } from "node:fs/promises";

// 004 FR-003 / research R1. `next build` inlines process.env.NEXT_PUBLIC_*
// into every bundle, freezing it for all environments. SpendGuard reads all
// settings on the server at run time, so no source file may use the prefix.
const pattern = /process\.env(?:\.|\[\s*["'`])NEXT_PUBLIC_/;
const root = new URL("../src/", import.meta.url);
const files = (await readdir(root, { recursive: true })).filter((f) =>
  /\.(?:[cm]?[jt]sx?)$/.test(f),
);
const offenders = [];
for (const file of files) {
  const lines = (await readFile(new URL(file, root), "utf8")).split("\n");
  lines.forEach((line, index) => {
    if (pattern.test(line)) offenders.push(`src/${file}:${index + 1}`);
  });
}
if (offenders.length) {
  console.error(
    "Use server-only settings from src/lib/env.ts instead of NEXT_PUBLIC_ variables:",
  );
  for (const offender of offenders) console.error("  " + offender);
  process.exit(1);
}
