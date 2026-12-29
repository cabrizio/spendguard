import "server-only";
import { createHash } from "node:crypto";

export const invitationCookie = "spendguard-invitation";

// Bind the confirmation to the account and link that rendered this tab.
// A second invitation or account switch must not silently change its target.
export function confirmationId(token: string, userId: string) {
  return createHash("sha256")
    .update(userId + ":" + token)
    .digest("hex");
}
