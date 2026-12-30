import type { DocumentKind } from "./pdf-layouts.ts";

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// Stable even when the reviewer edits a field, skips a row or changes the sort.
export async function sourceToken(
  household: string,
  digest: ArrayBuffer,
  kind: DocumentKind,
  { page, ordinal }: { page: number; ordinal: number },
) {
  const marker =
    kind === "receipt" ? ["receipt"] : ["statement", page, ordinal];
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      "spendguard:pdf:v1",
      household.toLowerCase(),
      hex(digest),
      ...marker,
    ]),
  );
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}
