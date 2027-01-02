import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HouseholdCurrency } from "@/components/household-currency";
import { isUuid } from "@/lib/budget";
import { notePageDenial } from "@/lib/security/page-denial";
import { requireUser } from "@/lib/supabase/require-user";
import { readCurrency } from "@/lib/supabase/household-currency";
import { loadVaultSnapshot } from "@/lib/supabase/vaults";
import { SignOut } from "../auth/forms";
import { VaultsView } from "./vaults-view";

export const metadata = { title: "Goal vaults" };

function Unavailable() {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert" className="rounded-2xl border bg-white p-5">
        These vaults are unavailable.{" "}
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

export default async function Vaults({ searchParams }: PageProps<"/vaults">) {
  const { client, user } = await requireUser();
  const { household, vault, page } = await searchParams;
  if (
    !isUuid(household) ||
    (vault !== undefined && !isUuid(vault)) ||
    (page !== undefined &&
      (vault === undefined ||
        typeof page !== "string" ||
        !/^[1-9]\d{0,7}$/.test(page)))
  )
    return <Unavailable />;
  // One authorized lookup: a missing and an inaccessible household look alike.
  const { data: home, error } = await client
    .from("households")
    .select("id,name,currency")
    .eq("id", household)
    .maybeSingle();
  if (error)
    return (
      <p role="alert" className="p-6">
        Couldn’t load the household. Reload to try again.
      </p>
    );
  if (!home) {
    notePageDenial(client, "page.vaults");
    return <Unavailable />;
  }
  // Spec 003: an unknown currency never falls back to USD.
  const currency = readCurrency(home.currency);
  if (!currency) return <Unavailable />;
  const input = {
    ...(vault ? { vault } : {}),
    ...(page ? { page: Number(page) } : {}),
  };
  const result = await loadVaultSnapshot({
    client,
    household: home.id,
    userId: user.id,
    input,
  });
  if ("unchanged" in result || result.error) {
    if (!("unchanged" in result) && result.error.code === "42501")
      notePageDenial(client, "page.vaults");
    return <Unavailable />;
  }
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
      <h1 className="mb-5 text-3xl font-bold tracking-tight">Goal vaults</h1>
      <HouseholdCurrency currency={currency}>
        <VaultsView
          scope={{ pageUserId: user.id, household: home.id, ...input }}
          householdName={home.name}
          initial={result.data}
        />
      </HouseholdCurrency>
    </main>
  );
}
