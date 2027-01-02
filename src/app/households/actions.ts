"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { readCurrency } from "@/lib/supabase/household-currency";
import { requireUser } from "@/lib/supabase/require-user";

export async function createHousehold(_previous: string, form: FormData) {
  // Next checks the origin against the host. Also reject requests without one.
  if (!(await headers()).get("origin")) return "Reload the page and try again.";
  const { client, user } = await requireUser();
  const name = form.get("name");
  const zone = form.get("zone");
  const id = form.get("id");
  const currency = readCurrency(form.get("currency"));
  if (
    typeof name !== "string" ||
    !name.trim() ||
    Array.from(name.trim()).length > 80
  )
    return "Enter a household name between 1 and 80 characters.";
  if (typeof zone !== "string" || !zone || zone.length > 80)
    return "Choose a valid time zone.";
  if (!currency) return "Choose USD or EUR.";
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  )
    return "Reload the form and try again.";

  // The database validates the zone and derives owner_id from auth.uid().
  const household = { id, name: name.trim(), time_zone: zone, currency };
  const { error } = await client.from("households").insert(household);
  if (error?.code === "23514")
    return "Check the name and choose a valid time zone.";
  if (error?.code === "23505") {
    // A previous attempt may have succeeded before the response was lost.
    // Matching every field, including the currency, means a retry that
    // changed the currency is never reported as success.
    const { data } = await client
      .from("households")
      .select("id")
      .match({ ...household, owner_id: user.id })
      .maybeSingle();
    if (!data) return "Reload the form and try again.";
  } else if (error) {
    return "Couldn’t confirm the save. Try again with the same details.";
  }
  revalidatePath("/households");
  redirect("/households?household=" + id);
}
