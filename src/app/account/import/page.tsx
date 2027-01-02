import Link from "next/link";
import { notePageDenial } from "@/lib/security/page-denial";
import { ArrowLeft } from "lucide-react";
import { AccountTotal } from "@/components/account-total";
import { isUuid } from "@/lib/budget";
import { requireUser } from "@/lib/supabase/require-user";
import { loadCashSnapshot } from "@/lib/supabase/cash-flow";
import { readCurrency } from "@/lib/supabase/household-currency";
import { SignOut } from "../../auth/forms";
import { Review } from "./review";

export const metadata = { title: "Import PDF" };

export default async function ImportPage({
  searchParams,
}: PageProps<"/account/import">) {
  const { client, user } = await requireUser();
  const { household } = await searchParams;
  const home = isUuid(household)
    ? (
        await client
          .from("households")
          .select("id,name,currency")
          .eq("id", household)
          .maybeSingle()
      ).data
    : null;
  const unavailable = (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert">
        This household is unavailable.{" "}
        <Link className="text-primary underline" href="/households">
          Back to households
        </Link>
      </p>
    </main>
  );
  if (!home) {
    if (isUuid(household)) notePageDenial(client, "page.account.import");
    return unavailable;
  }
  const currency = readCurrency(home.currency);
  if (!currency) return unavailable;
  const scope = {
    household: home.id,
    pageUserId: user.id,
    view: "summary" as const,
  };
  const result = await loadCashSnapshot({
    client,
    household: home.id,
    userId: user.id,
    input: { view: "summary" },
  });
  if ("unchanged" in result || result.error?.code === "42501")
    return unavailable;
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-2">
        <Link
          href={"/account?household=" + home.id}
          prefetch={false}
          className="flex items-center gap-2 font-semibold text-primary"
        >
          <ArrowLeft size={18} /> Account
        </Link>
        <SignOut />
      </header>
      <h1 className="mb-5 text-3xl font-bold tracking-tight">Import PDF</h1>
      <AccountTotal
        scope={scope}
        householdName={home.name}
        currency={currency}
        initial={result.data}
      >
        <Review householdName={home.name} />
      </AccountTotal>
    </main>
  );
}
