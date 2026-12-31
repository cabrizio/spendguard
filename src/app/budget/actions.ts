"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { isMonth, parseLimit } from "@/lib/budget";
import { Constants } from "@/lib/supabase/database.types";
import { recordDenial } from "@/lib/security/guard";
import { requireUser } from "@/lib/supabase/require-user";

export async function saveLimit(
  household: string,
  month: string,
  category: string,
  amount: string,
) {
  if (!(await headers()).get("origin")) return "Reload the page and try again.";
  const { client, user } = await requireUser();
  const selected = Constants.public.Enums.budget_category.find(
    (value) => value === category,
  );
  if (!isMonth(month) || !selected || typeof household !== "string")
    return "Invalid budget selection.";
  const cents = typeof amount === "string" ? parseLimit(amount.trim()) : null;
  if (cents === null)
    return "Enter $0 to $9,999,999.99 with at most two decimal places. Use digits and a decimal point only.";

  const { data: home, error: readError } = await client
    .from("households")
    .select("id,owner_id")
    .eq("id", household)
    .maybeSingle();
  if (readError) return "Couldn’t verify access. Try again.";
  if (home?.owner_id !== user.id) {
    // Members see the owner rule. Others see the same text, revealing nothing.
    await recordDenial(client, "budget.save");
    return "Only the household owner can change limits.";
  }

  const { error } = await client.from("budgets").upsert(
    {
      household_id: home.id,
      month: month + "-01",
      category: selected,
      limit_cents: cents,
    },
    { onConflict: "household_id,month,category" },
  );
  if (error)
    return "Couldn’t confirm the save. Try again with the same amount.";
  revalidatePath("/households");
  revalidatePath("/budget");
  revalidatePath("/expenses");
  return null;
}
