"use client";

import Link from "next/link";
import { useMoney } from "@/components/household-currency";
import type { Vault } from "@/lib/cash-flow/vault-snapshot";
import { categoryLabel } from "./vault-form";

function Progress({ vault }: { vault: Vault }) {
  // The bar caps at 100%; the text always says the exact figure.
  return (
    <div
      className="mt-3 h-2 overflow-hidden rounded-full bg-secondary"
      role="presentation"
    >
      <div
        className="h-full rounded-full bg-primary"
        style={{ width: Math.min(vault.percent, 100) + "%" }}
      />
    </div>
  );
}

function Card({ vault, href }: { vault: Vault; href: string }) {
  const money = useMoney().format;
  const status = vault.reached
    ? "Goal reached"
    : vault.targetPassed
      ? "Target date passed"
      : null;
  return (
    <li className="rounded-2xl border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="min-w-0 wrap-anywhere text-lg font-bold">
          <Link className="underline-offset-4 hover:underline" href={href}>
            {vault.name}
          </Link>
        </h3>
        <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
          {categoryLabel(vault.category)}
        </span>
      </div>
      <p className="mt-2 wrap-anywhere">
        <strong>{money(vault.holdingCents)}</strong> of{" "}
        {money(vault.targetCents)} ({vault.percent}%)
        {status && (
          <span className="ml-2 font-semibold text-primary">· {status}</span>
        )}
      </p>
      {vault.status === "open" && <Progress vault={vault} />}
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Still to save</dt>
          <dd className="font-semibold">{money(vault.stillToSaveCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Target date</dt>
          <dd className="font-semibold">{vault.targetOn ?? "None"}</dd>
        </div>
        {vault.suggestedMonthlyCents !== null && (
          <div>
            <dt className="text-muted-foreground">Suggested each month</dt>
            <dd className="font-semibold">
              {money(vault.suggestedMonthlyCents)}
            </dd>
          </div>
        )}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        Created by {vault.createdBy}
      </p>
    </li>
  );
}

export function VaultList({ vaults, base }: { vaults: Vault[]; base: string }) {
  const open = vaults.filter((v) => v.status === "open");
  const closed = vaults.filter((v) => v.status === "closed");
  return (
    <section aria-label="Goal vaults" className="mt-6">
      <h2 className="text-xl font-bold tracking-tight">Open goals</h2>
      {!open.length && (
        <p className="mt-3 text-sm text-muted-foreground">
          No open vaults yet. Create one to start saving towards a goal.
        </p>
      )}
      <ul className="mt-3 grid gap-3">
        {open.map((v) => (
          <Card key={v.id} vault={v} href={base + "&vault=" + v.id} />
        ))}
      </ul>
      {closed.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer font-semibold">
            Closed goals ({closed.length})
          </summary>
          <ul className="mt-3 grid gap-3">
            {closed.map((v) => (
              <Card key={v.id} vault={v} href={base + "&vault=" + v.id} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
