import { z } from "zod";
import { date, stamp, uuid } from "./snapshot.ts";
import { Constants } from "../supabase/database.types.ts";

const key = {
  sourceToken: z.string().regex(/^[0-9a-f]{64}$/),
  date,
  cents: z.string().regex(/^[1-9]\d{0,8}$/),
};
const candidate = z.strictObject({
  ...key,
  rowId: uuid,
  direction: z.enum(["debit", "credit"]),
});
export const matchQuery = z.strictObject({
  candidates: z
    .array(candidate)
    .max(500)
    .refine((rows) => new Set(rows.map((r) => r.rowId)).size === rows.length),
});
const result = z.strictObject({
  rowId: uuid,
  status: z.enum(["clear", "possible", "imported"]),
});
export const matchResponse = z.strictObject({
  ...stamp,
  openingDate: date.nullable(),
  results: z.array(result).max(500),
});

const entry = { ...key, id: uuid, distinct: z.boolean() };
const description = z
  .string()
  .trim()
  .refine((value) => !value.includes("\0") && [...value].length <= 80);
const selection = z.discriminatedUnion("kind", [
  z.strictObject({
    ...entry,
    kind: z.literal("expense"),
    payee: description.min(1),
    category: z.enum(Constants.public.Enums.budget_category),
  }),
  z.strictObject({
    ...entry,
    kind: z.enum(["salary", "extra"]),
    description: description.optional(),
  }),
]);
export const importCommand = z
  .strictObject({
    ...stamp,
    requestId: uuid,
    // Spec 003: the currency the browser parsed the document in. The route
    // compares it with the household's before confirm_import, which never
    // receives it.
    currency: z.enum(Constants.public.Enums.household_currency),
    candidateCount: z.int().min(1).max(500),
    rows: z.array(selection).min(1).max(500),
  })
  .refine(
    ({ rows, candidateCount, today }) =>
      rows.length <= candidateCount &&
      rows.every((r) => r.date <= today) &&
      new Set(rows.map((r) => r.sourceToken)).size === rows.length &&
      new Set(rows.map((r) => r.id)).size === rows.length,
  );
export const importReceipt = z.strictObject({
  requestId: uuid,
  saved: z.int().min(1).max(500),
  skipped: z.int().min(0).max(499),
});

export type MatchQuery = z.infer<typeof matchQuery>;
export type MatchResponse = z.infer<typeof matchResponse>;
export type ImportCommand = z.infer<typeof importCommand>;

export function readMatches(data: unknown, query: MatchQuery) {
  const match = matchResponse.safeParse(data).data;
  return match &&
    match.results.length === query.candidates.length &&
    match.results.every((r, i) => r.rowId === query.candidates[i].rowId) &&
    (!match.openingDate || match.openingDate <= match.today)
    ? match
    : null;
}

export function readReceipt(data: unknown, command: ImportCommand) {
  const result = importReceipt.safeParse(data).data;
  return result &&
    result.requestId === command.requestId &&
    result.saved === command.rows.length &&
    result.saved + result.skipped === command.candidateCount
    ? result
    : null;
}
