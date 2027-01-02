import "server-only";
import { appOrigin, isLocalSupabase as local } from "./env.ts";
import type { Currency } from "./money";

// Never build email links from a request's Host header or log provider payloads.
// Every message is plain text from a fixed template. Parameters must never hold
// amounts, payees or access links. Only the invitation template carries a link
// and only the step-up template carries a code.
type Templates = {
  invitation: { token: string; currency: Currency };
  step_up_code: { code: string };
};

// Spec 003: invitees learn the currency before joining. The household name is
// still never sent.
const currencyNames: Record<Currency, string> = {
  USD: "US dollars (USD)",
  EUR: "euros (EUR)",
};

// APP_ORIGIN wins when set (004 R11). The local stack defaults to next dev.
export function mailOrigin() {
  return appOrigin() ?? (local() ? "http://127.0.0.1:3000" : undefined);
}

function render<K extends keyof Templates>(
  template: K,
  params: Templates[K],
  origin: string,
) {
  switch (template) {
    case "invitation": {
      const { token, currency } = params as Templates["invitation"];
      return {
        subject: "Your SpendGuard household invitation",
        text: [
          `You’ve been invited to join a shared household budget in ${currencyNames[currency]} on SpendGuard.`,
          "Open this link within 48 hours and sign in with this email address.",
          origin + "/invitations/join#" + token,
          "If you weren’t expecting an invitation, you can ignore this message.",
        ].join("\n\n"),
      };
    }
    case "step_up_code":
      return {
        subject: "Your SpendGuard confirmation code",
        text: [
          "Use this code to confirm a change to who can access your household:",
          (params as Templates["step_up_code"]).code,
          "It expires in 10 minutes and works once. If you didn’t ask for it, someone may be using your account. Sign out of other devices from the account menu.",
        ].join("\n\n"),
      };
  }
  throw new Error("Unknown template");
}

// Returns null when hosted delivery is not configured.
export function mailer() {
  const origin = mailOrigin();
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM ?? process.env.INVITATION_FROM;
  const isLocal = local();
  if (
    !origin ||
    (!isLocal &&
      (!key || !from || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)))
  )
    return null;

  return async function send<K extends keyof Templates>(
    template: K,
    recipient: string,
    params: Templates[K],
  ) {
    const { subject, text } = render(template, params, origin);
    const headers = new Headers({ "Content-Type": "application/json" });
    if (!isLocal) headers.set("Authorization", "Bearer " + key);
    const response = await fetch(
      isLocal
        ? "http://127.0.0.1:54324/api/v1/send"
        : "https://api.resend.com/emails",
      {
        method: "POST",
        headers,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(
          isLocal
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
