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
  client: Pick<SupabaseClient<Database>, "rpc">;
  household: string;
  input: T;
};

function failure(code: string) {
  return { data: null, error: { code } };
}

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
  const command = importCommand.safeParse(input).data;
  if (!command) return failure("PT400");
  try {
    const { data, error } = await client.rpc("confirm_import", {
      target: household,
      command,
    });
    if (error) return failure(error.code);
    const receipt = readReceipt(data, command);
    return receipt ? { data: receipt, error: null } : failure("PT503");
  } catch {
    // An uncertain response requires an identical retry.
    return failure("PT503");
  }
}
