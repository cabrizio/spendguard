import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/budget";
import { isConfigured } from "@/lib/supabase/config";
import { readCurrency } from "@/lib/supabase/household-currency";
import { routeClient } from "@/lib/supabase/server";
import { invitationCookie, confirmationId } from "../cookie";
import { invitationMailer } from "./delivery";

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
  "42501": 403,
};
function failure(code: string) {
  return reply(statusByCode[code] ?? 503);
}

export async function POST(request: NextRequest) {
  if (
    request.headers.get("origin") !==
    request.nextUrl.protocol + "//" + request.headers.get("host")
  )
    return reply(403);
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
      secure: request.nextUrl.protocol === "https:",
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
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return reply(409);
    if (body.confirmation !== confirmationId(token, user.id)) return reply(409);
    if (action === "dismiss") {
      response.cookies.delete(invitationCookie);
      return response;
    }
    const { data, error } = await client.rpc("redeem_invitation", { token });
    if (error && error.code !== "PT409") return failure(error.code);
    const result = error ? reply(409) : response;
    result.cookies.delete(invitationCookie);
    if (!error) result.headers.set("Location", "/households?household=" + data);
    return result;
  }

  const target = body?.household;
  if (!isUuid(target)) return reply(400);
  if (action === "invite") {
    const recipient =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (
      recipient.length > 254 ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)
    )
      return reply(400);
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
    if (!home) return failure("42501");
    const currency = readCurrency(home.currency);
    if (!currency) return reply(503);
    const token = randomBytes(32).toString("hex");
    const { data, error } = await client.rpc("issue_invitation", {
      target,
      recipient,
      token_digest: createHash("sha256").update(token).digest("hex"),
    });
    if (error) return failure(error.code);
    if (!(await send(recipient, token, currency).catch(() => false))) {
      // Revoke only this issuance. A replacement may already exist.
      await client.rpc("revoke_invitation", { target, invitation_id: data });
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
  return error ? failure(error.code) : response;
}
