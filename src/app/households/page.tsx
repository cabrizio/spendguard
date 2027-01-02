import { AccountSummary } from "@/components/account-summary";
import { LeaveHousehold, OwnershipOfferBanner } from "../invitations/controls";
import { notePageDenial } from "@/lib/security/page-denial";
import Link from "next/link";
import { Check, House, Plus, CalendarDays, Globe2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/supabase/require-user";
import type { Database } from "@/lib/supabase/database.types";
import { formatMoney, type Currency } from "@/lib/money";
import { readCurrency } from "@/lib/supabase/household-currency";
import { SignOut } from "../auth/forms";
import { CreateForm } from "./create-form";

export const metadata = { title: "Your households" };

type Summary =
  Database["public"]["Functions"]["household_month"]["Returns"][number];
const householdUrl = (id: string) => "/households?household=" + id;

function MonthlyTotals({
  summary,
  owner,
  householdId,
  currency,
}: {
  summary: Summary;
  owner: boolean;
  householdId: string;
  currency: Currency;
}) {
  const month = new Date(summary.month_start + "T00:00:00Z").toLocaleDateString(
    "en-US",
    {
      year: "numeric",
      month: "long",
      timeZone: "UTC",
    },
  );
  return (
    <section
      aria-label="Monthly budget"
      className="overflow-hidden rounded-3xl border bg-white"
    >
      <div
        className="bg-[#d9efe4] bg-[url(/valley.svg)] bg-cover bg-center h-32"
        aria-hidden
      />
      <div className="p-5 sm:p-7">
        <h3 className="flex items-center gap-2 font-semibold">
          <CalendarDays size={18} />
          {month}
        </h3>
        <dl className="mt-5 flex flex-wrap gap-x-12 gap-y-4">
          {[
            ["Spent", summary.spent_cents],
            ["Budget", summary.planned_cents],
          ].map(([label, cents]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl">
                {formatMoney(cents, currency)}
              </dd>
            </div>
          ))}
        </dl>
        {!summary.has_limits && (
          <p className="mt-5 border-t pt-4 text-sm text-muted-foreground">
            {owner
              ? "Set category limits to plan this month’s budget."
              : "The owner hasn’t set category limits for this month."}
          </p>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button asChild className="h-11 rounded-xl">
            <Link
              href={`/expenses?household=${householdId}&month=${summary.month_start.slice(0, 7)}`}
              prefetch={false}
            >
              View expenses
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-11 rounded-xl">
            <Link
              href={`/budget?household=${householdId}&month=${summary.month_start.slice(0, 7)}`}
              prefetch={false}
            >
              {owner ? "Manage limits" : "View limits"}
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-11 rounded-xl">
            <Link href={`/vaults?household=${householdId}`} prefetch={false}>
              Goal vaults
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function Notice({ denied = false, href }: { denied?: boolean; href: string }) {
  return (
    <p role="alert" className="rounded-2xl border bg-white p-6">
      {denied
        ? "This household is unavailable."
        : "Couldn’t load your household information."}{" "}
      <a className="font-medium text-primary underline" href={href}>
        {denied ? "Back to your households" : "Try again"}
      </a>
    </p>
  );
}

type Params = { household?: string | string[]; create?: string };
async function Workspace({ household, create }: Params) {
  const { client, user } = await requireUser();
  const { data: homes, error } = await client
    .from("households")
    .select("id,name,owner_id,time_zone,currency")
    .order("name")
    .order("id");
  if (error) return <Notice href="/households" />;
  const active =
    household === undefined
      ? homes[0]
      : homes.find((home) => home.id === household);
  if (household !== undefined && !active) {
    notePageDenial(client, "page.households");
    return <Notice denied href="/households" />;
  }
  if (!active || create === "1") {
    const { data, error } = await client
      .from("household_time_zones")
      .select("name")
      .order("name");
    if (error || !data.length)
      return (
        <Notice
          href={active ? householdUrl(active.id) + "&create=1" : "/households"}
        />
      );
    return (
      <section className="mx-auto w-full max-w-lg overflow-hidden rounded-3xl border bg-white">
        <div
          className="h-28 bg-[url(/valley.svg)] bg-cover bg-center"
          aria-hidden
        />
        <div className="p-5 sm:p-8">
          <h2 className="text-xl font-bold tracking-tight">
            {active ? "New household" : "No households yet"}
          </h2>
          <p className="mt-2 mb-6 text-sm text-muted-foreground">
            Create a private household budget. You’ll be the owner.
          </p>
          <CreateForm
            id={crypto.randomUUID()}
            zones={data.flatMap((row) => (row.name ? [row.name] : []))}
            cancel={active && householdUrl(active.id)}
          />
        </div>
      </section>
    );
  }
  const { data: summary, error: loadError } = await client
    .rpc("household_month", { target: active.id })
    .maybeSingle();
  if (loadError) return <Notice href={householdUrl(active.id)} />;
  if (!summary) {
    notePageDenial(client, "page.households");
    return <Notice denied href="/households" />;
  }
  const owner = active.owner_id === user.id;
  const currency = readCurrency(active.currency);
  if (!currency) return <Notice href={householdUrl(active.id)} />;
  // 003 US4: an ownership offer waiting for this member, if any.
  const { data: offers } = await client.rpc("my_ownership_offers");
  const offer = offers?.find((o) => o.household_id === active.id);
  return (
    <AccountSummary
      home={{ ...active, currency }}
      heading={
        <div className="min-w-0">
          <h2 className="wrap-anywhere text-2xl font-bold tracking-tight">
            {active.name}
          </h2>
          <p className="mt-1 mb-5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="rounded-full bg-secondary px-3 py-1 font-semibold text-secondary-foreground">
              {owner ? "Owner" : "Member"}
            </span>
            <Globe2 size={16} />
            <span className="wrap-anywhere">{active.time_zone}</span>
            <span>Currency · {currency} (fixed)</span>
          </p>
        </div>
      }
    >
      {offer && (
        <OwnershipOfferBanner household={active.id} name={active.name} />
      )}
      <div className="mt-5 grid items-start gap-6 md:grid-cols-[1fr_18rem]">
        <div className="min-w-0">
          <MonthlyTotals
            summary={summary}
            owner={owner}
            householdId={active.id}
            currency={currency}
          />
        </div>
        <nav
          aria-label="Switch household"
          className="grid min-w-0 gap-2 rounded-3xl border bg-white p-4"
        >
          <h3 className="px-2 py-1 font-semibold">Households</h3>
          {homes.map((home) => (
            <Link
              key={home.id}
              href={householdUrl(home.id)}
              prefetch={false}
              aria-current={home.id === active.id ? "page" : undefined}
              className="flex items-center gap-2 rounded-xl p-3 text-sm hover:bg-accent aria-[current=page]:bg-secondary aria-[current=page]:font-semibold"
            >
              <House size={17} className="shrink-0" />
              <span className="wrap-anywhere">
                {home.name}
                {/* The code is part of the link name: "Olive · EUR". */}
                <span className="text-muted-foreground">
                  {" "}
                  · {home.currency}
                </span>
              </span>
              {home.id === active.id && (
                <Check size={17} className="ml-auto shrink-0" />
              )}
            </Link>
          ))}
          {owner ? (
            <Button asChild variant="outline" className="mt-2 h-11 rounded-xl">
              <Link
                href={"/invitations?household=" + active.id}
                prefetch={false}
              >
                <Users />
                Household access
              </Link>
            </Button>
          ) : (
            <LeaveHousehold household={active.id} name={active.name} />
          )}
          <Button className="mt-2 h-11 rounded-xl" asChild>
            <Link href={householdUrl(active.id) + "&create=1"}>
              <Plus />
              New household
            </Link>
          </Button>
        </nav>
      </div>
    </AccountSummary>
  );
}

export default async function Households({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const { user } = await requireUser();
  const { household, create } = await searchParams;
  return (
    <main className="mx-auto grid max-w-5xl gap-7 p-4 sm:px-8 sm:py-12">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-b pb-5">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Your households</h1>
          <p className="wrap-anywhere text-sm text-muted-foreground">
            {user.email}
          </p>
        </div>
        <SignOut />
      </header>
      <Workspace household={household} create={create} />
      <Link className="w-fit text-sm text-primary underline" href="/">
        Explore the demo
      </Link>
    </main>
  );
}
