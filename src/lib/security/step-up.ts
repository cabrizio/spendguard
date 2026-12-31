import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";

// 003 FR-017 / research §6. The app generates the code and keeps only a keyed
// digest in the database. The key is server-only (STEP_UP_SECRET) and the
// database holds the same key in Supabase Vault, so a client calling the
// database directly cannot mint a digest for a code it chose.
export function stepUpChallenge() {
  const secret = process.env.STEP_UP_SECRET;
  if (!secret || secret.length < 16) return null;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  const digest = createHash("sha256")
    .update(secret + salt + code)
    .digest("hex");
  return { code, salt, digest };
}
