import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { CategoryBadge } from "@/components/category-badge";
import { Button } from "@/components/ui/button";
import { adjacentMonth, isMonth } from "@/lib/budget";
import { Constants } from "@/lib/supabase/database.types";
import { requireUser } from "@/lib/supabase/require-user";
import { SignOut } from "../auth/forms";
import { LimitEditor } from "./limit-editor";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const categories = Constants.public.Enums.budget_category;
type Params = { household?: string | string[]; month?: string | string[] };

function Notice({ retry }: { retry?: string }) {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert" className="rounded-2xl border bg-white p-5">
        {retry ? "Couldn’t load your budget." : "This budget is unavailable."}{" "}
        <a className="text-primary underline" href={retry ?? "/households"}>
          {retry ? "Try again" : "Back to your households"}
        </a>
      </p>
    </main>
  );
}

export default async function Budget({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const { client, user } = await requireUser();
  const { household, month: requested } = await searchParams;
  if (
    typeof household !== "string" ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(household) ||
    (requested !== undefined && !isMonth(requested))
  )
    return <Notice />;

  const href = "/budget?household=" + household;
  const retry = requested ? href + "&month=" + requested : href;
  const { data: home, error: homeError } = await client
    .from("households")
    .select("id,name,owner_id,time_zone")
    .eq("id", household)
    .maybeSingle();
  if (homeError) return <Notice retry={retry} />;
  if (!home) return <Notice />;

  let month = requested;
  if (!month) {
    const { data, error } = await client
      .rpc("household_month", { target: home.id })
      .maybeSingle();
    if (error) return <Notice retry={retry} />;
    if (!data) return <Notice />;
    month = data.month_start.slice(0, 7);
  }
  const { data: rows, error } = await client
    .from("budgets")
    .select("category,limit_cents")
    .eq("household_id", home.id)
    .eq("month", month + "-01");
  if (error) return <Notice retry={retry} />;

  const owner = home.owner_id === user.id;
  const total = rows.reduce((sum, row) => sum + row.limit_cents, 0);
  const title = new Date(month + "-01T00:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const previous = adjacentMonth(month, -1);
  const next = adjacentMonth(month, 1);

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-2">
        <Link
          href={"/households?household=" + home.id}
          prefetch={false}
          className="flex items-center gap-2 font-semibold text-primary"
        >
          <ArrowLeft size={18} />
          Households
        </Link>
        <SignOut />
      </header>
      <h1 className="wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl">
        {home.name}
      </h1>
      <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">
        {owner ? "Owner" : "Member"} · {home.time_zone}
      </p>
      <section className="mt-5 rounded-3xl bg-[#d9efe4] p-5 sm:p-7">
        <nav
          aria-label="Budget month"
          className="flex items-center justify-between gap-1"
        >
          {previous ? (
            <Button asChild size="icon" variant="outline">
              <Link
                aria-label="Previous month"
                href={href + "&month=" + previous}
                prefetch={false}
              >
                <ChevronLeft />
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <h2 className="text-center font-semibold sm:text-xl">{title}</h2>
          {next ? (
            <Button asChild size="icon" variant="outline">
              <Link
                aria-label="Next month"
                href={href + "&month=" + next}
                prefetch={false}
              >
                <ChevronRight />
              </Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
        <div className="mt-5 text-center" aria-live="polite">
          <p className="text-sm font-medium">Monthly budget</p>
          <p className="mt-1 wrap-anywhere text-3xl font-semibold tracking-tight text-[#103f32] sm:text-4xl">
            {usd.format(total / 100)}
          </p>
        </div>
      </section>
      <section className="mt-5 rounded-3xl border bg-white p-4 sm:p-7">
        <h2 className="text-xl font-bold tracking-tight">Category limits</h2>
        <p className="mt-1 mb-3 text-sm text-muted-foreground">
          {owner
            ? "Limits apply to this month only. Unset categories add $0 to the total."
            : "Only the household owner can change these limits."}
        </p>
        <ul className="divide-y">
          {categories.map((category) => {
            const cents = rows.find(
              (row) => row.category === category,
            )?.limit_cents;
            return (
              <li
                key={home.id + month + category}
                className="flex flex-wrap items-center gap-2 py-4 last:pb-0 sm:gap-4"
              >
                <CategoryBadge category={category} />
                <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <span className="text-sm font-medium sm:text-base">
                    {category}
                  </span>
                  <span
                    className={
                      cents === undefined
                        ? "text-sm text-muted-foreground"
                        : "wrap-anywhere font-semibold"
                    }
                  >
                    {cents === undefined ? "Not set" : usd.format(cents / 100)}
                  </span>
                </div>
                {owner && (
                  <LimitEditor
                    household={home.id}
                    month={month}
                    category={category}
                    cents={cents}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
