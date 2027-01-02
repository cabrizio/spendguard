import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types.ts";
import {
  matchQuery,
  importCommand,
  readMatches,
  readReceipt,
  type MatchQuery,
  type ImportCommand,
} from "../cash-flow/import.ts";

type Context<T> = {
  client: Pick<SupabaseClient<Database>, "rpc" | "from">;
  household: string;
  input: T;
};

function failure(code: string) {
  return { data: null, error: { code } };
}

// The guard sends { error: "conflict", code: "currency" } with a 409.
const currencyConflict = {
  data: null,
  error: { code: "PT409", body: { code: "currency" } },
};

export async function matchImport({
  client,
  household,
  input,
}: Context<MatchQuery>) {
  const query = matchQuery.safeParse(input).data;
  if (!query) return failure("PT400");
  try {
    const { data, error } = await client.rpc("import_matches", {
      target: household,
      query,
    });
    if (error) return failure(error.code);
    const matches = readMatches(data, query);
    return matches ? { data: matches, error: null } : failure("PT503");
  } catch {
    return failure("PT503");
  }
}

export async function confirmImport({
  client,
  household,
  input,
}: Context<ImportCommand>) {
  const parsed = importCommand.safeParse(input).data;
  if (!parsed) return failure("PT400");
  const { currency, ...command } = parsed;
  try {
    // A review parsed for another currency (a stale tab after a household
    // switch, or a crafted request) must never save. The currency cannot
    // change, so checking before the RPC cannot race.
    const home = await client
      .from("households")
      .select("currency")
      .eq("id", household)
      .maybeSingle();
    if (home.error) return failure(home.error.code);
    if (!home.data) return failure("42501");
    if (home.data.currency !== currency) return currencyConflict;
    const { data, error } = await client.rpc("confirm_import", {
      target: household,
      command,
    });
    if (error) return failure(error.code);
    const receipt = readReceipt(data, parsed);
    return receipt ? { data: receipt, error: null } : failure("PT503");
  } catch {
    // An uncertain response requires an identical retry.
    return failure("PT503");
  }
}
