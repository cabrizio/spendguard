// 004 contracts/runtime.md#endpoints: container liveness. Never touches the
// database, so a provider outage can't make the container look dead.
export function GET() {
  return Response.json(
    { status: "up" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
