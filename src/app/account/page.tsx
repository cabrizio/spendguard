import { ExpenseDialogs } from "../expenses/expense-editor";
import { notePageDenial } from "@/lib/security/page-denial";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AccountTotal } from "@/components/account-total";
import { isMonth, isUuid } from "@/lib/budget";
import { requireUser } from "@/lib/supabase/require-user";
import { loadCashSnapshot } from "@/lib/supabase/cash-flow";
import { readCurrency } from "@/lib/supabase/household-currency";
import { SignOut } from "../auth/forms";
import { Forecast } from "./forecast";
import { Statement } from "./statement";

export const metadata = { title: "Account" };

function Unavailable() {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert" className="rounded-2xl border bg-white p-5">
        This statement is unavailable.{" "}
        <Link
          className="font-semibold text-primary underline"
          href="/households"
        >
          Back to your households
        </Link>
      </p>
    </main>
  );
}

export default async function Account({ searchParams }: PageProps<"/account">) {
  const { client, user } = await requireUser();
  const { household, month, page } = await searchParams;
  if (
    !isUuid(household) ||
    (month !== undefined && !isMonth(month)) ||
    (page !== undefined &&
      (typeof page !== "string" || !/^[1-9]\d{0,7}$/.test(page)))
  ) {
    return <Unavailable />;
  }
  const { data: home, error } = await client
    .from("households")
    .select("id,name,owner_id,currency")
    .eq("id", household)
    .maybeSingle();
  if (error)
    return (
      <p role="alert" className="p-6">
        Couldn’t load the household. Reload to try again.
      </p>
    );
  if (!home) {
    notePageDenial(client, "page.account");
    return <Unavailable />;
  }
  const currency = readCurrency(home.currency);
  if (!currency) return <Unavailable />;
  const input = {
    view: "statement" as const,
    month,
    page: page === undefined ? undefined : Number(page),
  };
  const result = await loadCashSnapshot({
    client,
    household: home.id,
    userId: user.id,
    input,
  });
  if (
    "unchanged" in result ||
    (result.error && ["42501", "PT400"].includes(result.error.code))
  )
    return <Unavailable />;
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-2">
        <Link
          href={"/households?household=" + home.id}
          prefetch={false}
          className="flex items-center gap-2 font-semibold text-primary"
        >
          <ArrowLeft size={18} /> Households
        </Link>
        <SignOut />
      </header>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">Account</h1>
        <Link
          prefetch={false}
          href={"/account/import?household=" + home.id}
          className="inline-flex min-h-11 items-center rounded-xl bg-secondary px-4 font-semibold text-primary"
        >
          Import PDF
        </Link>
      </div>
      <AccountTotal
        scope={{ ...input, household: home.id, pageUserId: user.id }}
        householdName={home.name}
        currency={currency}
        initial={result.data}
      >
        <ExpenseDialogs>
          <Statement owner={home.owner_id === user.id} />
        </ExpenseDialogs>
        <Forecast owner={home.owner_id === user.id} />
      </AccountTotal>
    </main>
  );
}
