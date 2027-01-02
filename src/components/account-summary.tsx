import type { ReactNode } from "react";
import type { Currency } from "@/lib/money";
import { requireUser } from "@/lib/supabase/require-user";
import { loadCashSnapshot } from "@/lib/supabase/cash-flow";
import { AccountTotal } from "./account-total";

// Keep the initial summary and the private server-rendered sections inside
// the same access boundary. A denied read must not leave the ledger visible.
export async function AccountSummary({
  home,
  heading,
  children,
}: {
  home: { id: string; name: string; currency: Currency };
  heading: ReactNode;
  children: ReactNode;
}) {
  const { client, user } = await requireUser();
  const result = await loadCashSnapshot({
    client,
    household: home.id,
    userId: user.id,
    input: { view: "summary" },
  });
  if ("unchanged" in result || result.error?.code === "42501") {
    return (
      <p role="alert">
        This household is unavailable.{" "}
        <a className="text-primary underline" href="/households">
          Back to your households
        </a>
      </p>
    );
  }
  return (
    <AccountTotal
      scope={{ household: home.id, pageUserId: user.id, view: "summary" }}
      householdName={home.name}
      currency={home.currency}
      initial={result.data}
      heading={heading}
    >
      {children}
    </AccountTotal>
  );
}
