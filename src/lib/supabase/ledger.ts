import "server-only";
import { notePageDenial } from "@/lib/security/page-denial";
import { adjacentMonth, householdToday, isMonth, isUuid } from "@/lib/budget";
import { Constants } from "./database.types";
import { readCurrency } from "./household-currency";
import { requireUser } from "./require-user";

export type LedgerParams = {
  household?: string | string[];
  month?: string | string[];
  category?: string | string[];
  page?: string | string[];
};

const categories = Constants.public.Enums.budget_category;
const pageSize = 25;

export async function loadLedger(
  params: LedgerParams,
  kind: "page.budget" | "page.expenses",
) {
  const { client, user } = await requireUser();
  const { household, month: requested, page = "1" } = params;
  const category = categories.find((value) => value === params.category);
  const unavailable = { status: "unavailable" } as const;
  if (
    !isUuid(household) ||
    (requested !== undefined && !isMonth(requested)) ||
    (params.category !== undefined && !category) ||
    typeof page !== "string" ||
    !/^[1-9]\d{0,7}$/.test(page)
  )
    return unavailable;

  const filter = category ? "&category=" + category : "";
  const base = "?household=" + household;
  const error = {
    status: "error",
    query:
      base +
      (requested ? "&month=" + requested : "") +
      filter +
      "&page=" +
      page,
  } as const;
  const { data: home, error: homeError } = await client
    .from("households")
    .select("id,name,owner_id,time_zone,currency")
    .eq("id", household)
    .maybeSingle();
  if (homeError) return error;
  if (!home) {
    notePageDenial(client, kind);
    return unavailable;
  }
  const currency = readCurrency(home.currency);
  if (!currency) return unavailable;

  const today = householdToday(home.time_zone);
  const month = requested ?? today.slice(0, 7);
  const start = month + "-01";
  const next = adjacentMonth(month, 1);
  const offset = (Number(page) - 1) * pageSize;
  const query = client
    .from("expenses")
    .select(
      "id,payee,amount_cents,category,spent_on,version,created_by,goal_vault_id",
    )
    .eq("household_id", home.id)
    .gte("spent_on", start);
  if (next) query.lt("spent_on", next + "-01");
  if (category) query.eq("category", category);

  // The aggregate always covers every purchase, even on an empty detail page.
  const [totals, details] = await Promise.all([
    client.rpc("monthly_category_totals", {
      target: home.id,
      period_start: start,
    }),
    query
      .order("spent_on", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize),
  ]);
  if (totals.error || details.error) return error;
  if (!totals.data.length) return unavailable;
  if (totals.data.length !== categories.length) return error;
  let planned = 0n,
    spent = 0n;
  for (const row of totals.data) {
    planned += BigInt(row.planned_cents);
    spent += BigInt(row.spent_cents);
  }
  return {
    status: "ready" as const,
    home: { ...home, currency },
    currency,
    owner: home.owner_id === user.id,
    userId: user.id,
    month,
    today,
    category,
    page: Number(page),
    monthQuery: base + "&month=" + month,
    filter,
    planned,
    spent,
    totals: totals.data,
    rows: details.data.slice(0, pageSize),
    hasMore: details.data.length > pageSize,
  };
}

export type Ledger = Extract<
  Awaited<ReturnType<typeof loadLedger>>,
  { status: "ready" }
>;
