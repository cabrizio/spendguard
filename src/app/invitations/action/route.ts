import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/budget";
import { isConfigured } from "@/lib/supabase/config";
import { isSameOrigin, secureCookies } from "@/lib/origin";
import { approvedAddressesOnly } from "@/lib/env";
import { readCurrency } from "@/lib/supabase/household-currency";
import { recordDenial } from "@/lib/security/guard";
import { routeClient } from "@/lib/supabase/server";
import { invitationCookie, confirmationId } from "../cookie";
import { invitationMailer } from "./delivery";
import { mailer } from "@/lib/mail";
import { stepUpChallenge } from "@/lib/security/step-up";

function reply(status: number) {
  return new NextResponse(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
const statusByCode: Record<string, number> = {
  PT400: 400,
  PT409: 409,
  PT429: 429,
  PT428: 428,
  "42501": 403,
};
const json = (status: number, body: object) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
// Denied owner actions are recorded after the response is fixed (003 T012).
async function failure(code: string, client?: unknown) {
  // 003: owner access changes need a fresh emailed code on this device.
  if (code === "PT428") return json(428, { error: "step_up_required" });
  const response = reply(statusByCode[code] ?? 503);
  if (response.status === 403) await recordDenial(client, "invitations.action");
  return response;
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return reply(403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return reply(415);
  if (!isConfigured()) return reply(503);
  const body = await request.json().catch(() => null);
  const action = body?.action;
  const response = reply(204);
  // Only stage the fragment for sign-in. Membership requires explicit acceptance.
  if (action === "prepare") {
    if (typeof body.token !== "string" || !/^[0-9a-f]{64}$/.test(body.token))
      return reply(400);
    response.cookies.set(invitationCookie, body.token, {
      httpOnly: true,
      secure: secureCookies(request),
      sameSite: "lax",
      path: "/",
      maxAge: 1800,
    });
    return response;
  }
  const client = routeClient(request, response);
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user?.email_confirmed_at) return reply(401);

  if (action === "accept" || action === "dismiss") {
    const token = request.cookies.get(invitationCookie)?.value;
    if (!token || !/^[0-9a-f]{64}$/.test(token)) {
      if (token) await client.rpc("record_invitation_failure");
      return reply(409);
    }
    if (body.confirmation !== confirmationId(token, user.id)) return reply(409);
    if (action === "dismiss") {
      // Logged as "refused" for the household only if this is the right,
      // verified recipient. Nothing is revealed either way.
      await client.rpc("refuse_invitation", { token });
      response.cookies.delete(invitationCookie);
      return response;
    }
    // 003: failures persist for throttling, so redemption returns a status.
    // Every failure reason gives the same 409. Only the caller's own block
    // (five failures in 15 minutes) differs, with the time to retry.
    const { data, error } = await client.rpc("redeem_invitation_v2", {
      token,
    });
    if (error) return failure(error.code, client);
    const outcome = data as {
      status?: string;
      household?: string;
      retryAt?: string;
    } | null;
    if (outcome?.status === "blocked" && outcome.retryAt)
      return NextResponse.json(
        { error: "too_many_attempts", retryAt: outcome.retryAt },
        { status: 429, headers: { "Cache-Control": "private, no-store" } },
      );
    const joined = outcome?.status === "joined" && isUuid(outcome.household);
    const result = joined ? response : reply(409);
    result.cookies.delete(invitationCookie);
    if (joined)
      result.headers.set(
        "Location",
        "/households?household=" + outcome!.household,
      );
    return result;
  }

  // 003 step-up: a 6-digit code to the verified address, 10-minute grant.
  if (action === "requestCode") {
    const challenge = stepUpChallenge();
    const send = mailer();
    if (!challenge || !send || !user.email) return reply(503);
    const { data, error } = await client.rpc("request_step_up", {
      salt: challenge.salt,
      digest: challenge.digest,
    });
    if (error) return failure(error.code, client);
    const outcome = data as { status?: string; retryAt?: string } | null;
    if (outcome?.status === "limited")
      return json(429, { error: "too_many_codes", retryAt: outcome.retryAt });
    if (outcome?.status !== "sent") return reply(503);
    const sent = await send("step_up_code", user.email, {
      code: challenge.code,
    }).catch(() => false);
    return sent ? response : reply(503);
  }
  if (action === "verifyCode") {
    if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code))
      return reply(400);
    const { data, error } = await client.rpc("verify_step_up", {
      code: body.code,
    });
    if (error) return failure(error.code, client);
    const outcome = data as { status?: string; attemptsLeft?: number } | null;
    if (outcome?.status === "verified") return response;
    if (outcome?.status === "wrong")
      return json(409, {
        error: "wrong_code",
        attemptsLeft: outcome.attemptsLeft,
      });
    return json(410, { error: "expired" });
  }
  // Members and offered owners act on their own membership.
  if (
    ["leave", "acceptOwnership", "declineOwnership"].includes(action) &&
    isUuid(body?.household)
  ) {
    const fn =
      action === "leave"
        ? "leave_household"
        : action === "acceptOwnership"
          ? "accept_ownership"
          : "decline_ownership";
    const { error } = await client.rpc(fn, { target: body.household });
    if (error?.code === "PT409" && error.message === "owner_must_transfer")
      return json(409, { error: "owner_must_transfer" });
    return error ? failure(error.code, client) : response;
  }

  const target = body?.household;
  if (!isUuid(target)) return reply(400);
  if (action === "activity") {
    const before =
      body.before === undefined || body.before === null
        ? null
        : Number.isSafeInteger(body.before) && body.before > 0
          ? body.before
          : NaN;
    if (Number.isNaN(before)) return reply(400);
    const { data, error } = await client.rpc("household_activity", {
      target,
      before,
    });
    return error ? failure(error.code, client) : json(200, data as object);
  }
  if (action === "offerOwnership" || action === "cancelOwnership") {
    if (action === "offerOwnership" && !isUuid(body.member)) return reply(400);
    const { error } =
      action === "offerOwnership"
        ? await client.rpc("offer_ownership", { target, member: body.member })
        : await client.rpc("cancel_ownership", { target });
    return error ? failure(error.code, client) : response;
  }
  if (action === "invite") {
    const recipient =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (
      recipient.length > 254 ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)
    )
      return reply(400);
    // 004 FR-010: only the operator approves addresses. Say so before sending
    // an invitation the recipient could never accept.
    if (approvedAddressesOnly()) {
      const { data: approved, error } = await client.rpc(
        "invitee_is_approved",
        { target, recipient },
      );
      if (error) return failure(error.code, client);
      if (!approved) return json(422, { error: "not_approved" });
    }
    const send = invitationMailer();
    if (!send) return reply(503);
    // The email states the household currency. Read it before issuing so a
    // failed read never leaves an unsent invitation behind.
    const { data: home, error: homeError } = await client
      .from("households")
      .select("currency")
      .eq("id", target)
      .maybeSingle();
    if (homeError) return reply(503);
    if (!home) return failure("42501", client);
    const currency = readCurrency(home.currency);
    if (!currency) return reply(503);
    const token = randomBytes(32).toString("hex");
    const { data, error } = await client.rpc("issue_invitation", {
      target,
      recipient,
      token_digest: createHash("sha256").update(token).digest("hex"),
    });
    if (error) return failure(error.code, client);
    if (!(await send(recipient, token, currency).catch(() => false))) {
      // Undo only this issuance. A replacement may already exist.
      await client.rpc("cancel_undelivered_invitation", {
        target,
        invitation_id: data,
      });
      return reply(503);
    }
    return response;
  }
  if (!isUuid(body.id) || !["remove", "revoke"].includes(action))
    return reply(400);
  const { error } =
    action === "remove"
      ? await client.rpc("remove_member", { target, member_id: body.id })
      : await client.rpc("revoke_invitation", {
          target,
          invitation_id: body.id,
        });
  return error ? failure(error.code, client) : response;
}
