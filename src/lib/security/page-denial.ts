import "server-only";
import { after } from "next/server";
import { recordDenial } from "./guard";
import type { RequestKind } from "./request-kinds";

// Pages render the same "unavailable" notice for missing and inaccessible
// households. Record the denial after the response, so logging can never
// delay or change what the viewer sees (best effort, research §8).
export function notePageDenial(client: unknown, kind: RequestKind) {
  after(() => recordDenial(client, kind));
}
