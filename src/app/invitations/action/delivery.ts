import "server-only";
import type { Currency } from "@/lib/money";

// Spec 003: invitees learn the currency before joining. The household name is
// still never sent.
const currencyNames: Record<Currency, string> = {
  USD: "US dollars (USD)",
  EUR: "euros (EUR)",
};

// Never build email links from a request's Host header or log provider payloads.
export function invitationMailer() {
  const local =
    process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:54321";
  const origin = local ? "http://127.0.0.1:3000" : process.env.APP_ORIGIN;
  const key = process.env.RESEND_API_KEY;
  const from = process.env.INVITATION_FROM;
  if (
    !origin ||
    (!local &&
      (!key || !from || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)))
  )
    return null;

  return async (recipient: string, token: string, currency: Currency) => {
    const subject = "Your SpendGuard household invitation";
    const text = [
      `You’ve been invited to join a shared household budget in ${currencyNames[currency]} on SpendGuard.`,
      "Open this link within 48 hours and sign in with this email address.",
      origin + "/invitations/join#" + token,
      "If you weren’t expecting an invitation, you can ignore this message.",
    ].join("\n\n");
    const headers = new Headers({ "Content-Type": "application/json" });
    if (!local) headers.set("Authorization", "Bearer " + key);
    const response = await fetch(
      local
        ? "http://127.0.0.1:54324/api/v1/send"
        : "https://api.resend.com/emails",
      {
        method: "POST",
        headers,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(
          local
            ? {
                From: { Name: "SpendGuard", Email: "noreply@example.test" },
                To: [{ Email: recipient }],
                Subject: subject,
                Text: text,
              }
            : { from, to: [recipient], subject, text },
        ),
      },
    );
    return response.ok;
  };
}
