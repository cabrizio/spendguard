export async function invitationRequest(
  body: Record<string, string | number | null>,
) {
  return fetch("/invitations/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  }).catch(() => null);
}
