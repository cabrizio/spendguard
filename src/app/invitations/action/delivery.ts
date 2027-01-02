import "server-only";
import type { Currency } from "@/lib/money";
import { mailer } from "@/lib/mail";

// Kept for the invitation route. The message text lives in src/lib/mail.ts.
export function invitationMailer() {
  const send = mailer();
  if (!send) return null;
  return (recipient: string, token: string, currency: Currency) =>
    send("invitation", recipient, { token, currency });
}
