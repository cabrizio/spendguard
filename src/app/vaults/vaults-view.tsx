"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { PiggyBank, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  VaultContext,
  createVaultStore,
  type VaultScope,
} from "@/components/use-vault-snapshot";
import { useMoney } from "@/components/household-currency";
import type { VaultSnapshot } from "@/lib/supabase/vaults";
import { VaultDetail } from "./vault-detail";
import { VaultForm } from "./vault-form";
import { VaultList } from "./vault-list";

type Props = {
  scope: VaultScope;
  householdName: string;
  initial: VaultSnapshot;
};

// A new user, household or vault selection mounts a fresh store, so no draft,
// pending command or figure carries across scopes (003 T035).
export function VaultsView(props: Props) {
  const { scope } = props;
  const key = [scope.pageUserId, scope.household, scope.vault, scope.page].join(
    ":",
  );
  return <View key={key} {...props} />;
}

function View({ scope, householdName, initial }: Props) {
  const money = useMoney().format;
  const router = useRouter();
  const [store] = useState(() =>
    createVaultStore(scope, initial, () => router.refresh()),
  );
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const { status, snapshot, hidden } = state;
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timeout);
  }, [notice]);

  if (status === "denied" || status === "signed-out") {
    const signedOut = status === "signed-out";
    return (
      <p role="alert" className="rounded-2xl border bg-white p-5">
        {signedOut ? "Your session ended. " : "These vaults are unavailable. "}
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
  if (failed)
    message =
      snapshot && !hidden
        ? "These figures are stale. Refresh before saving."
        : "Vaults unavailable. Check your connection and retry.";
  else if (hidden) message = "Checking access…";
  else if (status === "refreshing") message = "Updating…";

  const base = "/vaults?household=" + scope.household;
  const selected = snapshot?.vaults.find(
    (v) => v.id === snapshot.detail?.vault,
  );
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
    <VaultContext.Provider value={view}>
      <section
        aria-label="Savings"
        className="rounded-3xl bg-[#103f32] p-5 text-white sm:p-7"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-[#d9efe4]">
          <PiggyBank size={18} aria-hidden="true" />
          <h2>{householdName} savings</h2>
        </div>
        {snapshot && !hidden && (
          <dl aria-live="polite" className="mt-3 grid gap-3 sm:grid-cols-3">
            {[
              ["Account total", snapshot.accountCents],
              ["Saved in vaults", snapshot.savedCents],
              ["Account and vaults together", snapshot.combinedCents],
            ].map(([label, cents]) => (
              <div key={label} className="min-w-0">
                <dt className="text-sm text-[#d9efe4]">{label}</dt>
                <dd className="wrap-anywhere text-2xl font-semibold tracking-tight">
                  {money(cents)}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <p role="status" className="mt-3 text-sm empty:hidden">
          {message}
        </p>
        {failed && (
          <Button
            type="button"
            onClick={store.retry}
            variant="secondary"
            className="mt-3 h-11"
          >
            Retry
          </Button>
        )}
      </section>
      {snapshot && (
        <div hidden={hidden}>
          {!selected && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {snapshot.openCount} of {snapshot.openLimit} open vaults
              </p>
              <Button
                className="h-11 rounded-xl"
                disabled={snapshot.openCount >= snapshot.openLimit}
                onClick={() => setCreating(true)}
              >
                <Plus /> New vault
              </Button>
            </div>
          )}
          {selected ? (
            <VaultDetail vault={selected} snapshot={snapshot} base={base} />
          ) : (
            <VaultList vaults={snapshot.vaults} base={base} />
          )}
          {creating && (
            <VaultForm
              today={snapshot.today}
              onClose={() => setCreating(false)}
            />
          )}
        </div>
      )}
    </VaultContext.Provider>
  );
}
