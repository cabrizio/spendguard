"use client";

import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Wallet } from "lucide-react";
import type { CashSnapshot } from "@/lib/cash-flow/snapshot";
import { formatMoney, type Currency } from "@/lib/money";
import { HouseholdCurrency } from "./household-currency";
import { Button } from "./ui/button";
import {
  AccountContext,
  createAccountStore,
  type AccountScope,
} from "./use-account-snapshot";

type Props = {
  scope: AccountScope;
  householdName: string;
  currency: Currency;
  initial: CashSnapshot | null;
  heading?: ReactNode;
  children?: ReactNode;
};

// Keep editors mounted through refreshes, but never carry a draft or an
// outstanding request into another signed-in user's household or selection.
export function AccountTotal(props: Props) {
  const { scope } = props;
  const key = [
    scope.pageUserId,
    scope.household,
    scope.view,
    scope.view === "statement" && scope.month,
    scope.view === "statement" && scope.page,
  ].join(":");
  // The account editors inside read the household currency from here.
  return (
    <HouseholdCurrency currency={props.currency}>
      <AccountView key={key} {...props} />
    </HouseholdCurrency>
  );
}

function AccountView({
  scope,
  householdName,
  currency,
  initial,
  heading,
  children,
}: Props) {
  const router = useRouter();
  const [store] = useState(() =>
    createAccountStore(scope, initial, () => router.refresh()),
  );
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const { status, snapshot, hidden } = state;
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timeout);
  }, [notice]);

  if (status === "denied" || status === "signed-out") {
    const signedOut = status === "signed-out";
    return (
      <p role="alert" className="rounded-2xl border bg-white p-5">
        {signedOut ? "Your session ended. " : "This household is unavailable. "}
        <Link
          className="font-semibold text-primary underline"
          href={signedOut ? "/auth" : "/households"}
          prefetch={false}
        >
          {signedOut ? "Sign in" : "Back to your households"}
        </Link>
      </p>
    );
  }

  const failed = status === "stale" || status === "unavailable";
  let message = notice;
  if (failed) {
    message =
      snapshot && !hidden
        ? "This balance is stale. Refresh before saving."
        : "Account unavailable. Check your connection and retry.";
  } else if (hidden) message = "Checking account access…";
  else if (status === "loading") message = "Loading account…";
  else if (status === "refreshing") message = "Updating balance…";
  const view = {
    scope,
    ...state,
    retry: store.retry,
    afterSave: (confirmation: string) => {
      setNotice(confirmation);
      store.afterSave();
    },
    denyAccess: store.denyAccess,
  };
  return (
    <AccountContext.Provider value={view}>
      {snapshot && !hidden && heading}
      <section
        aria-label="Account total"
        className="[&_:focus-visible]:outline-white rounded-3xl bg-[#103f32] p-5 text-white sm:p-7"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-[#d9efe4]">
          <Wallet size={18} aria-hidden="true" />
          <h2>Account total</h2>
        </div>
        {snapshot && !hidden && (
          <>
            <p
              aria-live="polite"
              aria-atomic="true"
              className="mt-2 wrap-anywhere text-3xl font-semibold tracking-tight sm:text-4xl"
            >
              {formatMoney(snapshot.cashCents, currency)}
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="min-w-0 wrap-anywhere text-sm text-[#d9efe4]">
                {householdName} · {currency} · As of{" "}
                <time dateTime={snapshot.today}>
                  {new Date(snapshot.today + "T00:00:00Z").toLocaleDateString(
                    "en-US",
                    {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      timeZone: "UTC",
                    },
                  )}
                </time>
              </p>
              {scope.view === "summary" && (
                <Link
                  href={`/account?household=${scope.household}&month=${snapshot.today.slice(0, 7)}&page=1`}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#d9efe4] px-4 text-sm font-semibold text-[#103f32] hover:bg-white focus-visible:outline-white"
                >
                  View statement <ArrowRight size={16} aria-hidden="true" />
                </Link>
              )}
            </div>
            {/* 003: only once something is saved, so households without
                vault money see the 002 total unchanged. */}
            {snapshot.savedCents !== "0" && (
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/20 pt-4 text-sm">
                <div className="min-w-0">
                  <dt className="text-[#d9efe4]">Saved in vaults</dt>
                  <dd className="wrap-anywhere text-lg font-semibold">
                    {formatMoney(snapshot.savedCents, currency)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[#d9efe4]">
                    Account and vaults together
                  </dt>
                  <dd className="wrap-anywhere text-lg font-semibold">
                    {formatMoney(snapshot.combinedCents, currency)}
                  </dd>
                </div>
              </dl>
            )}
            <Link
              href={"/vaults?household=" + scope.household}
              prefetch={false}
              className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#d9efe4] underline hover:text-white"
            >
              Goal vaults <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </>
        )}
        <p role="status" className="mt-3 text-sm empty:hidden">
          {message}
        </p>
        {failed && (
          <Button
            type="button"
            onClick={store.retry}
            variant="secondary"
            className="mt-3 h-11 focus-visible:outline-white"
          >
            Retry
          </Button>
        )}
      </section>
      {snapshot && children && (
        <div
          hidden={hidden}
          onSubmitCapture={(event) => {
            if (!store.getSnapshot().canWrite) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          {children}
        </div>
      )}
    </AccountContext.Provider>
  );
}
