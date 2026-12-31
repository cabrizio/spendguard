import "server-only";
import { mailer } from "@/lib/mail";

// Kept for the invitation route. The message text lives in src/lib/mail.ts.
export function invitationMailer() {
  const send = mailer();
  if (!send) return null;
  return (recipient: string, token: string) =>
    send("invitation", recipient, { token });
}
